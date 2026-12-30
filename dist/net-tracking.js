"use strict";

// For a guided singles scan, reacquire a moving kit at each baseline.
// Search in court space so a distant return and a close one use different
// scales. No assumption about the last end or the duration of a rotation.
function trackGrid(court){
  const {near,far}=court;
  const groups=[[],[]];
  const level=(l,x)=>720*(l.y+(x/1280-l.x)*l.dy/l.w);
  for(let i=-6;i<=29;i++){
    const t=i/20,w=1280*(far.w+t*(near.w-far.w));
    const h=w*.18,l=1280*(far.x+t*(near.x-far.x));
    if(!Number.isFinite(h) || h<38 || h>400)continue;
    for(let x=Math.max(0,l-w*.12);x<Math.min(1280,l+w*1.12);x+=Math.max(2,h*.046)){
      const y=level(far,x)*(1-t)+level(near,x)*t;
      if(y>=h && y<720)groups[+(t<far.w/(near.w+far.w))].push({x:Math.round(x),y:Math.round(y),h:Math.round(h)});
    }
  }
  return groups;
}

// Keep a second set of sampling sites fixed to the video pixels. Court
// taps select which sites and height bands to search, not their phase.
// Overlap adjacent scales so a few pixels at the baseline do not change
// every sample on the player. Restrict both passes to the marked court.
function trackAnchorGrid({near,far}){
  const groups=[[],[]], split=far.w/(near.w+far.w);
  const level=(l,x)=>720*(l.y+(x/1280-l.x)*l.dy/l.w);
  for(let h=40;h<=400;h+=8){
    const first=1280*.18*far.w,delta=1280*.18*(near.w-far.w);
    if(h<first-.3*delta-6 || h>first+1.45*delta+6)continue;
    const step=Math.max(2,Math.round(h*.045)),rise=Math.max(3,Math.round(.075*h));
    for(let x=0;x<1280;x+=step){
      const base=level(far,x),gap=level(near,x)-base;
      if(gap<18)continue;
      const lo=delta?Math.max(-.3,(h-6-first)/delta):-.3;
      const hi=delta?Math.min(1.45,(h+6-first)/delta):1.45;
      for(let y=Math.ceil(Math.max(h,base+lo*gap)/rise)*rise;y<720 && y<=base+hi*gap;y+=rise){
        const t=(y-base)/gap;
        const lane=(x/1280-far.x-t*(near.x-far.x))/(far.w+t*(near.w-far.w));
        if(lane>=-.12 && lane<=1.12)groups[+(t<split)].push({x,y,h});
      }
    }
  }
  return groups;
}

function trackRead(data,old,grid,kit){
  const shirt=new Uint8Array(1280*720),pants=new Uint8Array(1280*720);
  const balls=[],glints=[];
  for(let k=0,j=0;k<shirt.length;k++,j+=4){
    const r=data[j],g=data[j+1],b=data[j+2],d=g-old[j+1];
    if(g>118 && g-b>34 && r-b>19 && d>12){
      const v=g-b+.42*d;
      if(v>80 && balls.length<4096)balls.push({x:k%1280,y:k/1280|0,v});
    }
    if(d>46 && g>133 && b<g+12 && r>g-42 && r<g+35 && k>6400 && k<shirt.length-6400){
      const green=j+1,row=1280*4;
      const edge=g-Math.max(data[green-20],data[green+20],data[green-5*row],data[green+5*row]);
      if(edge>22 && glints.length<4096)glints.push({x:k%1280,y:k/1280|0,v:Math.round(edge*.7+d*.5+(g-b)*.5)});
    }
    const move=Math.abs(d)>12?3:0;
    if(Math.abs(g-kit[1])<37 && Math.abs((g-r)-(kit[1]-kit[0]))<19 &&
       Math.abs(b-kit[2])<39)shirt[k]=2+move;
    if(Math.abs(g-kit[4])<39 && Math.abs(b-kit[5])<43 &&
       Math.abs((g-r)-(kit[4]-kit[3]))<20)pants[k]=2+move;
  }
  balls.sort((a,b)=>b.v-a.v);
  const sparks=[];
  for(const b of glints.sort((a,b)=>b.v-a.v)){
    if(!sparks.some(a=>Math.abs(a.x-b.x)<6 && Math.abs(a.y-b.y)<6))sparks.push(b);
    if(sparks.length>=15)break;
  }
  const spots=[];
  for(const b of balls){
    if(!spots.some(a=>Math.abs(a.x-b.x)<8 && Math.abs(a.y-b.y)<8))spots.push(b);
    if(spots.length>=15)break;
  }
  const ends=grid.map(group=>{
    let best=null,max=0;
    for(const p of group){
      const {x,y,h}=p;
      if(x<h*.26 || x>1279-h*.26)continue;
      let s=0,activity=0;
      for(const dy of [.69,.61,.51,.44]){
        const k=x+(y-Math.round(dy*h))*1280,q=dy>.55?shirt:pants;
        const a=Math.round(.056*h),b=Math.round(.24*h);
        s+=Math.min(2,q[k])+Math.min(2,q[k-a])+Math.min(2,q[k+a])-.5*(Math.min(2,q[k-b])+Math.min(2,q[k+b]));
        for(let i=-4;i<=4;i++)if(q[k+i*a]>2)activity++;
      }
      if(s<12 || activity<1)continue;
      s+=Math.min(activity,10);
      let legs=0;
      for(const f of [.27,.14]){
        const k=x+(y-Math.round(h*f))*1280;
        let n=0;
        for(let a=-6;a<=6;a++)if(pants[k+Math.round(a*h*.051)])n++;
        legs+=Math.min(n,4);
      }
      s+=legs;
      if(s>max){max=s;best=p}
    }
    if(!best)return null;
    const {x,y,h}=best;
    let moving=0,count=0,contrast=0,hue=0;

    for(let b=Math.max(1,y-h|0);b<Math.min(719,y+h*.12);b+=2){
      for(let a=Math.max(1,x-h*.45|0);a<Math.min(1279,x+h*.45);a+=2){
        const j=4*(b*1280+a),d=data[j+1]-old[j+1];
        if(b<y-h*.25 && Math.abs(d)>26)moving++;
        if(Math.abs(a-x)<h*.16 && b<y-h*.35 && b>y-h*.85 && data[j+1]<kit[1]+55){
          count++;
          const rg=data[j]-data[j+1],bg=data[j+2]-data[j+1];
          hue+=rg;
          if(Math.abs(rg-kit[0]+kit[1])>18 || Math.abs(bg-kit[2]+kit[1])>18)contrast++;
        }
      }
    }
    let shoes=0,light=0;
    for(let b=y-Math.round(h*.13);b<Math.min(720,y+h*.7);b++){
      for(let a=Math.max(0,x-Math.round(h*.55));a<Math.min(1280,x+h*.55);a++){
        const j=4*(b*1280+a);
        if(Math.min(data[j],data[j+1],data[j+2])>174)shoes++;
        // Check for a light shoe upper with clear ground below it.
        // A bright sock above a dark shoe should be much weaker evidence.
        if(Math.min(data[j],data[j+1],data[j+2])<143 || Math.abs(data[j]-data[j+2])>35)continue;
        const below=j+Math.round(h*.045)*5120;
        if(data[below+1]>100 && data[below-7]>100 && data[below+9]>100)light++;
      }
    }
    return {x,y,h,s:Math.round(max),move:Math.round(4000*moving/h/h),
      hue:hue/(count||1),contrast:contrast/(count||1),
      shoes:Math.round(10000*shoes/h/h),light:Math.round(10000*light/h/h)};
  });
  return {ends,spots,sparks};
}

async function trackSamples(file,events,court,kit,signal,progress){
  const {decodeCourt}=await import("./court-decoder.js");
  const grid=trackGrid(court).concat(trackAnchorGrid(court)),canvas=document.createElement("canvas");
  canvas.width=1280;canvas.height=720;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  const jobs=[],frames=events.map(()=>[]);
  events.forEach(({netAt,impact},i)=>{
    // For sound triggers we already have an approximate contact time.
    for(let k=impact?-35:-40;k<=(impact?-6:2);k++){
      const at=netAt+k/30;
      if(at>=0)jobs.push({at,i,k});
    }
  });
  if(!jobs.length)return frames;
  jobs.sort((a,b)=>a.at-b.at);
  const previous=new Map();
  let n=0;
  await decodeCourt(file,signal,()=>({times:jobs.map(j=>j.at),receive(draw){
    const {k,i}=jobs[n++];
    draw(ctx,1280,720);
    const data=ctx.getImageData(0,0,1280,720).data;
    if(previous.has(i))frames[i].push({k,...trackRead(data,previous.get(i),grid,kit)});
    if(k===(events[i].impact?-6:2))previous.delete(i);
    else previous.set(i,data);
    if(n%43===0 || n===jobs.length)progress(n,jobs.length);
  }}));
  return frames;
}

// Fit short inbound and outbound paths around a possible contact. The
// turn must happen within reach and head back towards the net. Suppress
// stationary marks and moving highlights on shoes and clothing.
function trackMedian(a){
  return a.sort((x,y)=>x-y)[a.length>>1];
}

function trackSide(frames,far,pick,hand,net,paired=false){
  const group=frames.filter(f=>f.k>=-32 && f.k<=-10).map(f=>f.ends[+far]).filter(Boolean);
  const mid=trackMedian(group.map(p=>p.x));
  const body=group.filter(p=>Math.abs(p.x-mid)<p.h*.76);
  const med=key=>trackMedian(body.map(p=>p[key]));
  const minScore=far?(paired?19:21):31,minMotion=far?(paired?4:5):45;
  if(body.length<14 || med("s")<minScore || med("move")<minMotion)return null;
  const x=med("x"),y=med("y"),h=med("h");
  const shoes=frames.map(f=>f.ends[+far]).filter(p=>p && Math.abs(p.x-mid)<p.h).map(p=>p.shoes).sort((a,b)=>a-b);
  const bright=shoes[Math.floor(shoes.length*.8)];
  // Shoe area is normalized by h². A partial height band can change
  // that ratio even when exactly the same number of pixels are light.
  const area=paired?Math.pow(1+Math.min(.08,8/h),2):1;
  if(pick.shoe!=null && pick.shoe<.15 && !far && (bright>=43*area || med("light")>=60*area))return null;
  if(med("contrast")>(far ? .35 : .2) || Math.abs(med("hue")-(pick.kit[0]-pick.kit[1]))>(far?14:6))return null;
  if(far && frames.filter(f=>f.ends[0] && Math.abs(f.ends[0].x-x)<h && f.ends[0].s>=30).length>7)return null;
  return trackBall(frames,far,hand,net,x,y,h);
}

function trackBall(frames,far,hand,net,x,y,h){
  const view=frames.map(f=>{
    const dots=[];
    for(const p of [...f.sparks,...f.spots]){
      if(p.y<y-h*1.4 || p.y>y+h*.1 || Math.abs(p.x-x)>h*3.4 || p.v<(far?75:99))continue;
      if(!dots.some(a=>Math.hypot(a.x-p.x,a.y-p.y)<5))dots.push(p);
    }
    return dots;
  });
  function leg(i,p,d){
    let best=0,dx,dy;
    for(let k=2;k<=6;k++){
      for(const b of view[i+k*d]||[]){
        const vx=(b.x-p.x)/k,vy=(b.y-p.y)/k;
        if(Math.abs(vx)<h*(far ? .021 : .034) || Math.hypot(vx,vy)>h*.66 || Math.abs(vy)>h*.19)continue;
        if(!far && vx*(net.left+net.width/2-x)<0)continue;
        if(far && (b.x<net.left-h || b.x>net.left+net.width+h))continue;
        let score=0;
        for(let t=1;t<=9;t++){
          const scale=t*(1+(k-t)*(far?-.015:.038));
          const px=p.x+vx*scale,py=p.y+vy*scale+.38*t*(t-k);
          const q=view[i+d*t]?.find(a=>a.v>=(far?85:117) && Math.hypot(a.x-px,a.y-py)<2.2+h*.012+.21*t);
          if(q)score+=Math.min(1.4,(q.v/160)**1.65);
        }
        if(score>best){best=score;dx=vx;dy=vy}
      }
    }
    return {score:best,dx,dy};
  }
  let best=null;
  for(const [i,f] of frames.entries()){
    if(f.k< -30 || f.k> -13)continue;
    const local=frames.slice(Math.max(0,i-3),i+4).map(a=>a.ends[+far])
      .filter(p=>p && Math.abs(p.x-x)<h*.75);
    if(local.length<(far?3:4))continue;
    const cx=trackMedian(local.map(a=>a.x));
    for(const p of view[i]){
      const dx=(p.x-cx)/h,dy=(y-p.y)/h;
      if(Math.abs(dx)<.055 || Math.abs(dx)>1.22 || dy<.12 || dy>1.12)continue;
      const left=leg(i,p,-1),right=leg(i,p,1);
      const a=left.score,b=right.score;
      if(!far && Math.abs(right.dx)<h*.06)continue;
      if(far && left.dx*right.dx<=0){
        const change=Math.hypot(left.dx+right.dx,left.dy+right.dy);
        const turning=left.dy<=0 && right.dy<0 && Math.abs(left.dx)<h*.05 &&
          Math.abs(dx)>.25 && b>8 && a>=2.5;
        if(change<h*(turning ? .027 : .06))continue;
      }
      if(a<2 || b<3)continue;
      if(far && (x<net.left || x>net.left+net.width || y>net.top+32+h*.8))continue;
      const strength=a+b+Math.min(1.7,p.v/144);
      if(strength<8 || (!far && b<5))continue;
      if(far && (strength<9 || Math.abs(dx)<.14))continue;
      // On an oblique rear view, contact in front of the body shifts
      // towards the net centre. Bound this correction in body lengths.
      const angle=Math.max(-1,Math.min(1,(cx-net.left-net.width/2)/(h*2)));
      const side=dx+(far?0:.3*angle);
      if(Math.abs(side)<.025)continue;
      const stroke=side*(far?-1:1)*(hand==="left"?-1:1)>0?"forehand":"backhand";
      if(!best || strength>best.strength)best={far,stroke,strength,k:f.k,x:cx,y,h,dx,a,b};
    }
  }
  return best;
}

function netGuide(record){
  const court=record.rallyCourt,pick=record.rallyPicks?.at(-1);
  if(record.rallyFormat==="doubles" || !court || !Array.isArray(pick?.kit) ||
     pick.kit.length!==6 || !pick.kit.every(v=>Number.isFinite(v) && v>=0 && v<=255))return null;
  for(const line of [court.near,court.far]){
    if(!line || ![line.x,line.w,line.y,line.dy].every(Number.isFinite) ||
       line.w<.08 || line.x<0 || line.x+line.w>1.001)return null;
  }
  if(court.far.w>court.near.w || court.near.y<=court.far.y)return null;
  return {court,pick,key:JSON.stringify([court,pick])};
}

// Require a single plausible hitter. Do not blend positions from two
// different sampling grids into one trajectory.
function trackContact(frames,pick,hand,net,withPose=false){
  function pass(rows,paired=false){
    return [false,true].map(f=>trackSide(rows,f,pick,hand,net,paired)).filter(Boolean);
  }
  const first=pass(frames);
  if(first.length>1)return null;
  if(first.length)return {hit:first[0],frames};
  if(!frames.some(f=>f.ends.length>=4))return null;
  const anchored=frames.map(f=>({...f,ends:f.ends.slice(2,4)}));
  const second=pass(anchored);
  if(second.length===1)return {hit:second[0],frames:anchored};
  // A marginal detection may request a pose/footwear check only if two
  // full tracks independently agree. Never relax direct net attribution.
  if(second.length || !withPose)return null;
  const a=pass(frames,true),b=pass(anchored,true);
  if(a.length!==1 || b.length!==1)return null;
  const [p]=a,[q]=b,h=Math.min(p.h,q.h);
  if(p.far!==q.far || p.stroke!==q.stroke || Math.abs(p.k-q.k)>1 ||
     Math.abs(p.x-q.x)>.25*h || Math.abs(p.y-q.y)>.24*h ||
     Math.abs(p.h-q.h)>.18*h)return null;
  return p.strength>=q.strength?{hit:p,frames}:{hit:q,frames:anchored};
}

function trackDecisions(events,samples,guide,hand,net){
  const choices=events.map((e,i)=>{
    const contact=trackContact(samples[i],guide.pick,hand,net);
    if(!contact)return null;
    const {stroke,far,strength,k}=contact.hit;
    return {at:e.netAt+k/30,stroke,far,strength,likelyMine:true};
  });
  // A player cannot switch baselines between two closely spaced shots.
  // Withhold both identities if the estimates disagree.
  for(const [i,p] of choices.entries()){
    if(!p || choices.some(q=>q && p.far!==q.far && Math.abs(q.at-p.at)<7))continue;
    Object.assign(events[i],p);
  }
}

async function trackNetPlayer(file,events,net,hand,guide,signal,progress){
  if(!guide || !["left","right"].includes(hand) || !events.length)return;
  const samples=await trackSamples(file,events,guide.court,guide.pick.kit,signal,progress);
  if(!signal.aborted)trackDecisions(events,samples,guide,hand,net);
}
