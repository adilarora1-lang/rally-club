"use strict";

// Observe both halves at 6 Hz throughout the tape pass, including the
// time between hits. Keep a few competing kit matches, never the video.
function followReader(court,kit){
  const canvas=document.createElement("canvas");
  canvas.width=640;canvas.height=360;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  const n=640*360,bg=new Float32Array(n),prev=new Uint8Array(n);
  const tops=new Uint8Array(n),legs=new Uint8Array(n);
  const grids=trackAnchorGrid(court).map((group,side)=>group.flatMap(p=>{
    const {x,y,h}=p;
    if(x<.32*h || x>1277-.32*h)return [];
    const height=h*(side ? .8 : 1);
    const offsets=[];
    for(const d of [.77,.65,.53,.42,.30]){
      const mid=Math.round((y-height*d)/2)*640+Math.round(x/2);
      const a=Math.round(height*.034),b=Math.round(height*.145);
      offsets.push(mid,mid-a,mid+a,mid-b,mid+b);
    }
    return [{p,offsets}];
  }));
  const frames=[];
  function read(draw){
    draw(ctx,640,360);
    const data=ctx.getImageData(0,0,640,360).data;
    for(let j=0,i=0;i<n;i++,j+=4){
      const r=data[j],g=data[j+1],b=data[j+2];
      if(!frames.length)bg[i]=g;
      const delta=g-bg[i],move=Math.abs(g-prev[i])>12;
      prev[i]=g;
      bg[i]+=Math.max(-2,Math.min(2,delta*.08));
      const weight=2+(Math.abs(delta)>20?3:0)+(move?2:0);
      tops[i]=Math.abs(g-kit[1])<40 && Math.abs(b-kit[2])<45 &&
        Math.abs(g-r-kit[1]+kit[0])<21 ? weight:0;
      legs[i]=Math.abs(g-kit[4])<43 && Math.abs(b-kit[5])<46 &&
        Math.abs(g-r-kit[4]+kit[3])<22 ? weight:0;
    }
    frames.push(grids.map(grid=>{
      const best=[];
      for(const {p,offsets:o} of grid){
        let score=0,shirt=0,pants=0,motion=0;
        for(let j=0;j<25;j+=5){
          const q=j<10?tops:legs;
          const a=q[o[j]],b=q[o[j+1]],c=q[o[j+2]];
          if(a+b+c>=4){if(j<10)shirt++;else pants++}
          motion+=(a>2)+(b>2)+(c>2);
          score+=a+b+c-.6*(q[o[j+3]]+q[o[j+4]]);
        }
        if(!shirt || !pants || motion<3 || score<25)continue;
        const s=Math.round(score);
        if(best.length===3 && best[2].s>=s)continue;
        const k=best.findIndex(b=>Math.abs(p.x-b.x)<.35*p.h && Math.abs(p.y-b.y)<.45*p.h);
        if(k>=0){
          if(best[k].s>=s)continue;
          best.splice(k,1);
        }
        best.push({...p,s});
        best.sort((a,b)=>b.s-a.s);
        if(best.length>3)best.pop();
      }
      return best;
    }));
  }
  return {frames,read};
}

// Link kit detections at each end independently. Coast over at most two
// missing samples. A change of end always starts a fresh visual track.
function followIndex(frames){
  const index=frames.map(()=>[[],[]]);
  for(let side=0;side<2;side++){
    let live=[];
    for(let i=0;i<frames.length;i++){
      live=live.filter(t=>i-t.last.i<=3);
      const edges=[],observed=frames[i][side];
      for(const t of live){
        const a=t.last,gap=i-a.i;
        for(const b of observed){
          const h=(a.h+b.h)/2;
          if(Math.abs(a.h-b.h)>.25*h || Math.abs(a.y-b.y)>(.33+.055*gap)*h ||
             Math.abs(a.x-b.x)>(.24+.34*gap)*h)continue;
          const dx=(b.x-a.x-t.vx*gap)/h;
          const cost=Math.abs(dx)+1.3*Math.abs(a.y-b.y)/h+
            Math.abs(a.h-b.h)/h+.16*(gap-1)-Math.min(85,b.s)*.003;
          if(cost<.86)edges.push({t,b,cost});
        }
      }
      const used=new Set();
      for(const {t,b} of edges.sort((a,b)=>a.cost-b.cost)){
        if(t.last.i===i || used.has(b))continue;
        const v=(b.x-t.last.x)/(i-t.last.i);
        t.vx=.45*t.vx+.55*v;
        t.last={...b,i};t.points.push(t.last);
        index[i][side].push(t);
        used.add(b);
      }
      for(const b of observed)if(!used.has(b)){
        const first={...b,i},t={last:first,vx:0,points:[first]};
        live.push(t);index[i][side].push(t);
      }
    }
  }
  return index;
}

// Look either side of the hit. Short gaps may be bridged only inside a
// supported track. Never join detections from different ends or clips.
function followAt(index,far,at,anchor){
  const i=Math.round(at*6),links=new Set();
  for(let j=i-1;j<=i+1;j++)for(const t of index[j]?.[+far]||[])links.add(t);
  const choices=[];
  for(const {points} of links){
    if(points.length<8 || points[0].i>i || points.at(-1).i<i)continue;
    const local=points.filter(p=>Math.abs(p.i-i)<=6);
    if(local.length<7)continue;
    const middle=local.filter(p=>Math.abs(p.i-i)<=2);
    if(middle.length<2)continue;
    const h=trackMedian(local.map(p=>p.h)),y=trackMedian(middle.map(p=>p.y));
    const x=trackMedian(middle.map(p=>p.x)),score=trackMedian(local.map(p=>p.s));
    if(score<35)continue;
    const d=anchor ? Math.hypot(x-anchor.x,y-anchor.y)/h : 0;
    if(d>.66 || (anchor && Math.abs(anchor.h-h)>.32*h))continue;
    choices.push({x,y,h,points,rank:score+local.length*2-d*55});
  }
  choices.sort((a,b)=>b.rank-a.rank);
  if(!choices.length || (choices[1] && choices[0].rank-choices[1].rank<9))return null;
  return choices[0];
}

function followPath(link,at,far){
  const local=link.points.filter(p=>Math.abs(p.i/6-at)<=6);
  const path=local.map((p,i)=>{
    const a=local[i-1]||p,b=local[i+1]||p;
    return {i:p.i*5-at*30,x:(a.x+p.x*2+b.x)/4,y:trackMedian([a.y,p.y,b.y])};
  });
  return {x:link.x,y:link.y,h:link.h,far,path};
}

// When a single frame was ambiguous, require corroboration from the full
// track, the short high-rate window and the incoming/outgoing ball path.
function followContact(index,event,frames,pick,hand,net){
  const matches=[];
  for(const far of [false,true]){
    const link=followAt(index,far,event.at);
    if(!link)continue;
    const {x,y,h}=link;
    const crop=followPath(link,event.at,far);
    const samples=frames.map(f=>{
      const b=zoomBox(crop,event.netAt+f.k/30-event.at);
      const cx=b.x+b.w/2,cy=b.y+b.w/2+h*(far ? .45:.34);
      const best=[f.ends[+far],f.ends[+far+2]].filter(p=>p &&
        Math.abs(p.x-cx)<h*.44 && Math.abs(p.y-cy)<h*.36 && Math.abs(p.h-h)<.24*h)
        .sort((a,b)=>b.s-a.s)[0];
      return {...f,ends:far?[f.ends[0],best]:[best,f.ends[1]]};
    });
    const group=samples.map(f=>f.ends[+far]).filter(Boolean);
    if(group.length<10)continue;
    const med=k=>trackMedian(group.map(p=>p[k]));
    if(med("contrast")>(far ? .35:.2) || Math.abs(med("hue")-pick.kit[0]+pick.kit[1])>(far?14:6) ||
       med("move")<(far?4:40) || med("s")<(far?19:30))continue;
    if(!far && pick.shoe!=null && pick.shoe<.15 && (med("shoes")>43 || med("light")>65))continue;
    if(far && samples.filter(f=>f.ends[0]?.s>=30 && Math.abs(f.ends[0].x-x)<h).length>7)continue;
    const hit=trackBall(samples,far,hand,net,x,y,h);
    if(!hit)continue;
    const at=event.netAt+hit.k/30;
    if(event.impact && Math.abs(at-event.at)>.27)continue;
    if(link.points[0].i>at*6-2 || link.points.at(-1).i<at*6+1)continue;
    matches.push({at,far,stroke:hit.stroke,strength:hit.strength,
      track:followPath(link,at,far),source:event.impact?"sound":"tape",followed:true});
  }
  return matches.length===1 ? matches[0] : null;
}

// Keep the normal clipping pass intact. A second search may recover a
// close-up or propose a distinct contact, never count one swing twice.
function followPlan(index,rows,extras,pick){
  const jobs=[];
  const trusted=zoomResolve(rows,pick).filter(r=>r.usable);
  for(const row of rows){
    const link=followAt(index,row.far,row.at,row.track);
    if(!link)continue;
    row.run=followPath(link,row.at,row.far);
    if(zoomUsable(row,pick))continue;
    if(link.points[0].i>row.at*6-3 || link.points.at(-1).i<row.at*6+1)continue;
    const {at,far,stroke,strength,source}=row;
    jobs.push({at,far,stroke,strength,source,run:row.run,track:row.run,followed:true,
      ...(far?{original:row.track}:{})});
  }
  for(const s of zoomMerge(extras)){
    if(rows.some(r=>Math.abs(r.at-s.at)<.56))continue;
    jobs.push({...s,run:s.track});
  }
  // No evidence to assign these independently? Skip the extra model pass.
  return jobs.filter(r=>followSupported(r,trusted)).sort((a,b)=>a.at-b.at).map(r=>{
    // A smaller distant crop gives the pose model more usable pixels.
    const h=Math.round(r.track.h*(r.far ? .84 : 1.07));
    return {...r,track:{...r.track,h}};
  });
}

function followCombine(rows,recovered,pick){
  const output=rows.slice();
  for(const r of recovered){
    const i=output.findIndex(p=>Math.abs(p.at-r.at)<.56);
    if(i<0)output.push(r);
    else if(output[i].at===r.at && output[i].stroke===r.stroke &&
       output[i].far===r.far && !zoomUsable(output[i],pick) && zoomUsable(r,pick))output[i]=r;
  }
  return output.sort((a,b)=>a.at-b.at);
}

function followSupported(r,trusted){
  if(trusted.some(t=>t.far!==r.far && Math.abs(t.at-r.at)<12))return false;
  if(trusted.some(t=>t.far===r.far && Math.abs(t.at-r.at)<60))return true;
  // During sparse rallies, require the same end on both sides, a long
  // observed track and an independent high-rate contact at this time.
  // Neither new guesses nor interpolated positions qualify as anchors.
  if(!r.original || !r.run || r.run.path.length<36)return false;
  const side=direction=>trusted.filter(t=>(t.at-r.at)*direction>0 &&
    Math.abs(t.at-r.at)<240).sort((a,b)=>Math.abs(a.at-r.at)-Math.abs(b.at-r.at))[0];
  return side(-1)?.far===r.far && side(1)?.far===r.far;
}

// Leave extra space above the near player's head for playback. Pose
// measurements continue to use the exact crop on which they were made.
function followBox(track,offset){
  const box=zoomBox(track,offset);
  const pad=Math.round(track.h*(track.far ? .08 : .17));
  return {x:box.x-pad,y:box.y-2*pad,w:box.w+2*pad};
}
