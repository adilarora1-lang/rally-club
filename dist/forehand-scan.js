"use strict";

// Foreground singles, filmed from behind. A peak is a request to inspect
// a window, never a player label or a result.
function forehandWindows(peaks, duration) {
  if (!peaks.length) return [];
  const levels=peaks.map(p=>p.power).sort((a,b)=>a-b);
  const loud=levels[Math.floor(levels.length*.95)];
  const hits=[];
  for(const p of peaks){
    if(p.at<.85 || p.at>duration-.92 || p.power<Math.max(.003,loud*.25) ||
       p.rise<2.65 || p.top/p.base<.105 || p.top/p.base>.9) continue;
    if(hits.length && p.at-hits.at(-1).at<.58){
      if(p.power<=hits.at(-1).power)continue;
      hits.pop();
    }
    hits.push(p);
  }
  return hits.map(p=>({at:+(p.at-.03).toFixed(3),power:p.power/loud}));
}

// Small moving yellow-green peaks. Ignore static court paint and parked balls.
function forehandSpots(image,previous) {
  if(!previous)return [];
  const {width:w,height:h,data:p}=image, old=previous.data, candidates=[];
  for(let y=Math.floor(h*.09); y<h*.91;y++){
    for(let x=3,i=(w*y+3)*4;x<w-3;x++,i+=4){
      const g=p[i+1], r=p[i], b=p[i+2];
      if(g<138 || r<100 || g-b<49 || r-b<34 || g<r-22 || g-old[i+1]<18)continue;
      const strength=g-b+.3*r+.32*g+.22*(g-old[i+1]);
      if(candidates.length>=300)continue;
      candidates.push({x:x/w,y:y/h,strength});
    }
  }
  const result=[];
  for(const q of candidates.sort((a,b)=>b.strength-a.strength)){
    if(result.every(m=>Math.abs(q.x-m.x)>.012 || Math.abs(q.y-m.y)>.02))result.push(q);
    if(result.length===8)break;
  }
  return result;
}

// Find a long, thin, bright band in the central court. Track its movement
// only where contrast survives, so walking across it is not a net impact.
function forehandTape({data,width:w,height:h},tape) {
  const step=Math.max(3,Math.round(h*.012)), first=Math.floor(h*.24), last=Math.floor(h*.68);
  const columns=[];
  for(let j=0;j<60;j++){
    const x=Math.floor(w*(.2+j*.01));
    const prev=tape?.line[j];
    const range=prev?.y ?? tape?.y;
    const start=range==null?first:Math.round(range*h)-step;
    const end=range==null?last:Math.round(range*h)+step;
    let best=0,point=null;
    for(let y=start;y<end;y++){
      const i=(y*w+x)*4+1;
      if(data[i]<139)continue;
      const score=(2*data[i]+data[i-w*4]+data[i+w*4])/4-Math.max(data[i-step*w*4],data[i+step*w*4]);
      if(score>Math.max(43,best)){
        best=score;point={x:x/w,y:y/h};
      }
    }
    columns.push(point);
  }
  if(!tape){
    const list=columns.filter(Boolean);
    const band=list.map(q=>list.filter(b=>Math.abs(b.y-q.y)<.019)).sort((a,b)=>b.length-a.length)[0];
    if(!band || band.length<18 || band.at(-1).x-band[0].x<.25)return null;
    const y=band.map(q=>q.y).sort((a,b)=>a-b)[Math.floor(band.length/2)];
    return {y,line:columns.map(q=>q&&Math.abs(q.y-y)<.025?q:null)};
  }
  let shift=0;
  for(let i=0;i<=columns.length-9;i++){
    let up=0,down=0;
    for(let j=i;j<i+9;j++){
      const delta=(columns[j]?.y-tape.line[j]?.y)*h;
      if(delta<=-2)up++;
      if(delta>=2)down++;
    }
    shift=Math.max(shift,up,down);
  }
  return shift;
}

async function readForehands(file,duration,signal,report,onWindow) {
  const {decodeCourt,decodeImpacts}=await import("./court-decoder.js");
  const meter=impactMeter();
  let last=-10;
  const decoded=await decodeImpacts(file,signal,(pcm,rate,t)=>{
    meter.push(pcm,rate,t);
    if(t-last>8){last=t;report("sound",t,duration)}
  });
  const windows=decoded ? forehandWindows(meter.peaks,duration) : [];
  if(signal.aborted || !windows.length)throw Error("no impacts");
  const model=await getPoseModel();
  if(signal.aborted)throw Error("paused");
  if(!model)throw Error("model");
  // Merge overlapping windows into the same forward decoder pass.
  const tasks=[];
  for(const [idx,hit] of windows.entries()){
    const end=Math.min(54,Math.floor((duration-hit.at-.03)*30));
    for(let offset=-24;offset<=end;offset++){
      if(offset< -4 && offset%2)continue;
      tasks.push({t:hit.at+offset/30,offset,idx,end});
    }
  }
  tasks.sort((a,b)=>a.t-b.t);
  const live=new Map();
  await decodeCourt(file,signal,(width,height)=>{
    if(width<height || width>3*height)throw Error("view");
    const canvas=document.createElement("canvas");
    const w=canvas.width=Math.min(960,width),h=canvas.height=Math.round(w*height/width);
    const ctx=canvas.getContext("2d",{willReadFrequently:true});
    let n=0;
    return {times:tasks.map(q=>q.t),async receive(draw){
      if(signal.aborted)throw Error("paused");
      const {idx,offset,end}=tasks[n++];
      const hit=windows[idx];
      if(!live.has(idx))live.set(idx,{...hit,aspect:w/h,frames:{},balls:{}});
      const row=live.get(idx);
      draw(ctx,w,h);
      if(offset%2===0 && offset<=6){
        const people=model.detect(canvas).landmarks;
        row.frames[offset/2]=people.map(p=>p.map(({x,y,visibility})=>({x,y,visibility})));
      }
      if(offset>=-4){
        const image=ctx.getImageData(0,0,w,h);
        if(offset===-4)row.tape=forehandTape(image);
        if(row.tape && offset>=6 && offset<=25){
          (row.shifts??=[]).push(forehandTape(image,row.tape));
        }
        row.balls[offset]=forehandSpots(image,row.previous);
        row.previous=image;
      }
      if(offset===end){
        delete row.previous;
        row.netY=row.tape?.y;
        delete row.tape;
        live.delete(idx);
        await onWindow(row,idx,windows.length);
        report("motion",idx+1,windows.length);
      }
    }};
  });
  return {windows:windows.length,peaks:meter.peaks};
}

// Follow one moving spot, tolerating brief occlusions but rejecting jumps.
function forehandFlight(balls) {
  let paths=[], best=[];
  for(let t=0;t<=25;t++){
    const next=[];
    for(const point of balls[t]||[]){
      if(point.strength<(t>=17 ? 255 : 270))continue;
      const q={...point,t};
      let run=t<=5 && q.strength>=282 ? [q] : [];
      for(const trail of paths){
        const p=trail.at(-1),a=trail.at(-2),dt=t-p.t;
        const vx=(q.x-p.x)/dt,vy=(q.y-p.y)/dt;
        if(Math.abs(vx)>.067 || Math.abs(vy)>.09 ||
           (a && (Math.abs(vx-(p.x-a.x)/(p.t-a.t))>.021 ||
                  Math.abs(vy-(p.y-a.y)/(p.t-a.t))>.031)))continue;
        if(trail.length+1>run.length)run=[...trail,q];
      }
      if(!run.length)continue;
      next.push(run);
      if(run.length>best.length && run.filter(m=>m.strength>295).length>=4 &&
         run.some(m=>m.t<=10 && m.strength>=302))best=run;
    }
    paths=paths.filter(p=>t-p.at(-1).t<3).concat(next);
  }
  if(best.length<8 || best[0].t>5)return null;
  const start=best[0],mid=best.filter(q=>q.t>=7 && q.t<=14);
  if(mid.length<4 || Math.max(...mid.map(q=>Math.hypot(q.x-start.x,q.y-start.y)))<.045)return null;
  const peak=Math.min(...mid.map(p=>p.y));
  return {start,peak,mid,late:best.filter(q=>q.t>=12)};
}

// Follow the descending ball beyond the initial flight. A first bounce
// requires motion on BOTH sides of a turning point. Never extrapolate
// across the tape, a player or a large gap to manufacture a landing.
function strokeBounce(path,balls,netY){
  if(!path || !Number.isFinite(netY))return null;
  const trail=path.late.slice(0,2);
  if(trail.length<2)return null;
  for(let t=trail[1].t+1;t<=54;t++){
    const p=trail.at(-1),prev=trail.at(-2),dt=t-p.t;
    if(dt>2)break;
    const vx=(p.x-prev.x)/(p.t-prev.t),vy=(p.y-prev.y)/(p.t-prev.t);
    let choice,score=Infinity;
    for(const q of balls[t]||[]){
      if(q.strength<200)continue;
      const dx=(q.x-p.x)/dt,dy=(q.y-p.y)/dt;
      if(Math.abs(dx-vx)>.007 || Math.abs(dy)>.045 || dy-vy>.013 || vy-dy>.052)continue;
      const cost=2*Math.abs(dx-vx)+Math.abs(dy-vy);
      if(cost<score){score=cost;choice=q}
    }
    if(!choice)continue;
    trail.push({...choice,t});
    if(trail.length<10)continue;
    const [a,b,c,d,e,f,g]=trail.slice(-7);
    if(d.t<18 || d.y<netY-.065 || d.y>netY+.17 ||
       c.t!==d.t-1 || e.t!==d.t+1 || g.t-a.t!==6)continue;
    if(!(a.y<b.y && b.y<c.y && c.y<d.y && d.y>e.y && e.y>f.y && f.y>g.y))continue;
    if(Math.abs(d.x-2*a.x+trail.at(-10).x)>.012 || d.y-a.y<.022 || d.y-g.y<.014 || Math.abs((d.x-a.x)/(d.t-a.t)-(g.x-d.x)/(g.t-d.t))>.005)continue;
    return {x:d.x,y:d.y,t:d.t};
  }
  return null;
}

// User marks the far singles baseline and the two singles sideline
// intersections at the foot of the net. Keep a dead zone around the lines.
function strokeLanding(point,court){
  if(!point || !court)return null;
  const {near,far}=court;
  const level=line=>line.y+(point.x-line.x)*line.dy/line.w;
  const depth=level(near)-level(far);
  if(depth<.04)return null;
  const t=(point.y-level(far))/depth;
  const width=far.w+t*(near.w-far.w);
  const lane=(point.x-far.x-t*(near.x-far.x))/width;
  const pad=Math.max(.05,.014/width);
  if(!(t>-.42 && t<.92 && lane>-.45 && lane<1.45))return null;
  if(t*depth<-.017 && lane>pad && lane<1-pad)return "long";
  if(t*depth>.017 && (lane< -pad || lane>1+pad))return "wide";
  if(t*depth>.017 && lane>pad && lane<1-pad)return "in";
  return null;
}

// A flight alone cannot establish who struck the ball. Compare the
// projected racket wrist with the first observed ball in torso units.
function strokeContact(frames,path,aspect){
  const p=frames[0]?.pose || frames[-1]?.pose;
  if(!p)return false;
  const arm=[];
  for(let t=-4;t<=3;t++){
    const q=frames[t]?.pose;
    if(!q?.wrist || Math.abs(q.size/p.size-1)>.38 ||
       Math.hypot((q.hip.x-p.hip.x)*aspect,q.hip.y-p.hip.y)>1.35*p.size)continue;
    arm.push({t,x:(q.wrist.x-q.hip.x)*aspect/p.size,y:(q.wrist.y-q.hip.y)/p.size,wrist:q.wrist});
  }
  const close=arm.filter(a=>Math.abs(a.t)<=1);
  if(!close.length || arm.length<3)return false;
  const travel=arm.slice(1).filter((a,i)=>{
    const d=Math.hypot(a.x-arm[i].x,a.y-arm[i].y);
    return a.t-arm[i].t<=2 && d>.10 && d<2.2;
  });
  if(travel.length<2 || !close.some(a=>arm.some(b=>Math.hypot(a.x-b.x,a.y-b.y)>.35)))return false;
  if(!path)return true;
  const ball=path.start;
  return Math.abs(ball.x-p.hip.x)*aspect<3.6*p.size &&
    ball.y>p.shoulder.y-.45*p.size && ball.y<p.hip.y+1.45*p.size &&
    close.some(a=>Math.hypot((ball.x-a.wrist.x)*aspect,ball.y-a.wrist.y)<2.35*p.size);
}

function forehandWindow(row,hand) {
  const {at,aspect}=row;
  const frames=Object.fromEntries(Object.entries(row.frames).map(([i,people])=>
    [i,{pose:forehandPose(people,aspect,hand)}]));
  const player=frames[0]?.pose || frames[-1]?.pose;
  const path=forehandFlight(row.balls);
  const result={at,power:row.power,shot:false,candidate:false};
  if(!strokeContact(frames,path,aspect))return result;
  if(!player || !["right","left"].includes(hand))return result;
  const side=hand==="right"?1:-1;
  const arm=[-3,-2,-1,0].flatMap(t=>{
    const p=frames[t]?.pose;
    if(!p?.wrist)return [];
    return [{x:(p.wrist.x-p.hip.x)*aspect*side/p.size,y:(p.hip.y-p.wrist.y)/p.size,t}];
  });
  const swing=arm.filter(q=>q.x>.55 && q.y<1.25 && q.y> -1.2);
  const overhead=arm.some(q=>q.t>=-1 && q.y>1.6);
  const strong=swing.length>=2 && swing.some(q=>q.t>=-1 && q.x>.75);
  const weak=swing.some(q=>q.t>=-2 && q.x>.84);
  const ball=path?.start;
  const reach=ball && (ball.x-player.hip.x)*aspect*side/player.size;
  const onSide=reach>.5 && reach<3.6 && Math.abs(ball.y-player.hip.y)<1.45*player.size;
  result.shot=!!path && !overhead && Math.abs(reach)<4 && ball.y>player.shoulder.y-.45*player.size;
  if(overhead)return {...result,outgoing:false};
  if(!path || (reach<-.2 && ball.t<4)){
    const lift=swing.some(q=>q.t===0 && q.y-swing[0].y>.35);
    const extended=swing.length>=2 && swing.some(q=>q.x>1.1);
    const flashes=Object.entries(row.balls).filter(([k,spots])=>
      k>=-2 && k<=10 && spots.some(q=>q.strength>285 && q.y<player.hip.y+player.size*.8)).length;
    if((strong && lift && row.power>.4) || (extended && flashes>=3 && row.power>.45))
      return {...result,candidate:true,metrics:forehandSummary(frames,aspect),margin:null};
    return result;
  }
  if(!(strong || (weak && onSide) || (swing.length>=2 && row.power>.5 &&
      swing.some(q=>q.x>.95) && reach>0)))return result;
  return {...result,candidate:true,shot:true,metrics:forehandSummary(frames,aspect),...flightEvidence(row,path)};
}

function flightEvidence(row,path){
  const {netY}=row;
  const low=netY && path.peak>netY-.07;
  const falling=path.late.some(q=>q.y>netY+.009 && q.y>path.peak+.028);
  const ripple=row.shifts?.some((n,i,a)=>i>=3 && n>=4 && a[i-1]>=3);
  // A ball can get caught below the tape without moving the white band.
  // Look for an abrupt loss of sideways speed followed by a vertical drop.
  const tail=path.late.filter(q=>q.t>=18);
  const stopped=tail.length>=3 && tail.at(-1).t-tail[0].t>=4 &&
    Math.abs(tail[0].x-path.start.x)>.02 &&
    Math.max(...tail.map(q=>q.x))-Math.min(...tail.map(q=>q.x))<.009 &&
    tail[0].y>=netY-.012 && tail.at(-1).y-tail[0].y>.02;
  return {bounce:strokeBounce(path,row.balls,netY),net:!!(low && falling && (ripple || stopped)),margin:netY && path.peak<netY+.01?Math.round(100*(netY-path.peak)):null};
}


// Both strokes use the same dominant wrist. In a rear view the arm can
// disappear behind the torso on a backhand. Require visible ball evidence
// on that side instead of guessing from the missing joint.
function backhandWindow(row,hand,fore=forehandWindow(row,hand)) {
  const base={...fore,candidate:false};
  if(fore.candidate || row.power<.43 || !["left","right"].includes(hand))return base;
  const {aspect}=row,side=hand==="right"?-1:1;
  const frames=Object.fromEntries(Object.entries(row.frames).map(([i,people])=>
    [i,{pose:forehandPose(people,aspect,hand)}]));
  const p=frames[0]?.pose || frames[-1]?.pose;
  if(!p)return base;
  const reach=(point,pose=p)=>(point.x-pose.hip.x)*aspect*side/pose.size;
  const arm=[-3,-2,-1,0].map(k=>frames[k]?.pose).filter(q=>q?.wrist);
  if(arm.some(q=>q.wrist.y<q.shoulder.y-.55*q.size || reach(q.wrist,q)<-.65))return base;
  const cross=arm.some(q=>reach(q.wrist,q)>.46);
  const hit=b=>b && reach(b)>.63 && reach(b)<3.4 &&
    b.y>p.shoulder.y-.26*p.size && b.y<p.hip.y+1.1*p.size;
  const path=forehandFlight(row.balls);
  if(!strokeContact(frames,path,aspect))return base;
  const contacts=[-2,-1,0,1].filter(k=>row.balls[k]?.some(b=>hit(b) && b.strength>295));
  const release=[2,3].map(t=>frames[t]?.pose).some(q=>q?.wrist && reach(q.wrist,q)<-.22);
  const rotated=[-2,-1,0].some(t=>frames[t]?.pose?.width<.4);
  if(!(cross || release || rotated))return base;
  if(!cross && !release && (!path || path.start.y-path.peak<.08))return base;
  const follows=path && hit(path.start);
  const sweep=cross && arm.filter(q=>reach(q.wrist,q)>.75).length>=2;
  const delayed=path && path.start.t>=2 && path.start.y-path.peak>.07 && sweep &&
    (release || arm.some(q=>reach(q.wrist,q)>1.35));
  if(!(follows && (cross || release || contacts.length>=2)) &&
     !(contacts.length>=3 && (!path || reach(path.start)>0)) && !delayed)return base;
  return {...base,candidate:true,metrics:forehandSummary(frames,aspect),
    ...(follows?flightEvidence(row,path):{margin:null})};
}

function strokeWindows(row,hand) {
  const forehand=forehandWindow(row,hand);
  return {forehand,backhand:backhandWindow(row,hand,forehand)};
}

function forehandResults(rows,court=null) {
  // A loud bounce can occur immediately before contact. Pick one of
  // overlapping triggers on the near side before looking for exchanges.
  const shots=[];
  for(const r of rows){
    if(!r.shot && !r.candidate)continue;
    const prev=shots.at(-1);
    if(prev && r.at-prev.at<1.15){
      if((!r.candidate && prev.candidate) ||
         (r.candidate===prev.candidate && r.power<prev.power))continue;
      shots.pop();
    }
    shots.push(r);
  }
  return shots.flatMap((r,i)=>{
    if(!r.candidate)return [];
    const next=shots[i+1];
    // A quiet intervening bounce or partial body occlusion must not mask
    // another near-side swing. Require a second audio + motion observation.
    const later=rows.find(q=>q.at-r.at>2.35 && q.at-r.at<4.8 &&
      q.power>.4 && q.shot);
    const gap=later?.at-r.at;
    const continued=r.shot && later && r.power>.4 && !r.net &&
      ((r.margin>=4) ||
       (r.margin==null && gap<4.5 && r.power>.55 &&
         (later.shot || later.candidate) && later.power>.5));
    const landing=strokeLanding(r.bounce,court);
    let guess="unknown",reason="unclear";
    if(r.net && !later && (!next || next.at-r.at>=4.8)){
      guess="net";reason="drop";
    }else if(!r.net && (landing==="wide" || landing==="long")){
      if(later)reason="conflict";
      else {guess="out";reason=landing}
    }else if(continued){
      guess="inside";reason="reply";
    }else if(!r.net && landing==="in"){
      guess="inside";reason="bounce";
    }
    return [{at:r.at,metrics:r.metrics,guess,reason,margin:r.margin,
      bounce:landing?r.bounce:null,follow:later?.at}];
  });
}

function forehandGroups(rows,miss="net",checked=false){
  const result=r=>r.review || (checked?"unknown":r.guess);
  const active=rows.filter(r=>(!checked || r.review) && result(r)!=="exclude");
  const inside=active.filter(r=>result(r)==="inside"),errors=active.filter(r=>result(r)===miss);
  const median=values=>{
    const v=values.sort((a,b)=>a-b);
    return v.length?Math.round((v[(v.length-1)>>1]+v[v.length>>1])/2):null;
  };
  const scale=median(active.filter(r=>r.metrics).map(r=>r.metrics.scale*1000))/1000;
  const usable=r=>r.metrics && Math.abs(Math.log(r.metrics.scale/scale))<Math.log(1.2);
  const measure=(a,b)=>["drop","feet","narrow","head","knee"].map(key=>{
    const get=group=>group.filter(usable).map(r=>r.metrics[key]).filter(Number.isFinite);
    const x=get(a),y=get(b);
    const first=median(x),second=median(y);
    const enough=Math.min(x.length,y.length)>=5;
    // Require a direction across individual shots as well as a median gap.
    const threshold={drop:18,feet:24,narrow:190,head:18,knee:25}[key];
    const sign=key==="drop" || key==="narrow"?-1:1;
    const repeats=enough && sign*(second-first)>=threshold &&
      y.filter(v=>sign*(v-first)>0).length>=.75*y.length;
    return {key,first,second,n:x.length,m:y.length,enough,repeats};
  });
  const flight=active.filter(r=>usable(r)&&Number.isFinite(r.margin)).sort((a,b)=>a.margin-b.margin);
  const count=Math.floor(flight.length/3);
  const high=count?flight.slice(-count):[],low=flight.slice(0,count);
  const split=count>=5 && high[0].margin-low.at(-1).margin>=3;
  const stats=measure(inside,errors);
  const cue=checked ? stats.find(r=>r.repeats && (r.key!=="drop" || miss==="net"))?.key : undefined;
  return {inside,errors,active,stats,cue,flight:split?measure(high,low):[],count};
}

// Calibrate the receiving half only. The near baseline is often off screen.
function strokeCourtPicker(box,player,apply) {
  const canvas=box.querySelector("canvas"), ctx=canvas.getContext("2d");
  const label=box.querySelector("p"),save=box.querySelector("[data-line=save]");
  const steps=[
    txt("奥のベースラインの左端","Left end of the far singles baseline"),
    txt("奥のベースラインの右端","Right end of the far singles baseline"),
    txt("左シングルスラインとネット下の交点","Left singles sideline at the foot of the net"),
    txt("右シングルスラインとネット下の交点","Right singles sideline at the foot of the net")
  ];
  let marks=[],still=null;
  function draw(){
    if(!still)return;
    ctx.putImageData(still,0,0);
    const court=marks.length===4 && rallyCourt(marks);
    const valid=court && marks[0].x<marks[1].x && marks[2].x<marks[3].x &&
      court.near.y-court.far.y>=.04 && court.near.w>court.far.w;
    save.disabled=!valid;
    label.textContent=marks.length<4?(marks.length+1)+"/4 · "+steps[marks.length]:
      valid?txt("線を確認してください","Check the lines before applying"):txt("選び直してください","Check the order and corners");
    ctx.strokeStyle="#d9ff45";ctx.lineWidth=3;
    for(const [a,b] of [[0,1],[0,2],[1,3],[2,3]])if(marks[b]){
      ctx.beginPath();
      ctx.moveTo(marks[a].x*canvas.width,marks[a].y*canvas.height);
      ctx.lineTo(marks[b].x*canvas.width,marks[b].y*canvas.height);
      ctx.stroke();
    }
  }
  box.addEventListener("click",e=>{
    const k=e.target.dataset.line;
    if(k==="start"){
      if(player.readyState<2 || player.seeking){label.textContent=txt("映像を一時停止してください","Pause on a clear frame");return}
      player.pause();
      canvas.width=960;canvas.height=Math.round(960*player.videoHeight/player.videoWidth);
      ctx.drawImage(player,0,0,canvas.width,canvas.height);
      still=ctx.getImageData(0,0,canvas.width,canvas.height);
      marks=[];canvas.hidden=false;draw();
    }else if(k==="undo"){marks.pop();draw()}
    else if(k==="clear" || (k==="save" && !save.disabled)){
      apply(k==="save"?rallyCourt(marks):null);
      marks=[];still=null;save.disabled=true;canvas.hidden=true;
      label.textContent=k==="save"?txt("着地点を再計算しました","Landing estimates updated"):txt("ライン設定を解除しました","Lines cleared");
    }
  });
  canvas.onclick=e=>{
    if(marks.length>=4 || !still)return;
    const rect=canvas.getBoundingClientRect();
    marks.push({x:(e.clientX-rect.left)/rect.width,y:(e.clientY-rect.top)/rect.height});
    draw();
  };
}

function strokeReply(rows,t){
  const scale=rows.find(r=>Math.abs(r.at-t)<.14)?.metrics?.scale;
  const similar=r=>scale && r.metrics?.scale && Math.abs(Math.log(r.metrics.scale/scale))<Math.log(1.2);
  return rows.filter(r=>Math.abs(r.at-t)>1.8 && (r.review||r.guess)==="inside")
    .sort((a,b)=>Number(!!b.review)-Number(!!a.review) ||
      Number(!!similar(b))-Number(!!similar(a)) || Math.abs(a.at-t)-Math.abs(b.at-t))[0];
}

function mountForehandScan(s,host,hand,jump,begin,initial="forehand",notify=()=>{}) {
  const q=selector=>host.querySelector(selector);
  const label={inside:txt("成功","In play"),net:txt("ネット","Net"),out:txt("アウト","Out"),
    unknown:txt("不明","Unclear"),exclude:txt("対象外","Exclude")};
  const names={drop:txt("直前の手首","Wrist depth"),feet:txt("準備中の足首","Ankle travel"),
    narrow:txt("肩の向き","Turn proxy"),head:txt("頭の横移動","Head travel"),knee:txt("膝の角度","Knee angle")};
  let rows=[],index=0,task=null,total=0,miss="net",checked=false;
  const fmt=(key,v)=>v+(key==="knee"?"°":key==="narrow"?" ms":"%");
  const table=(stats,a,b)=>`<table><thead><tr><th>${txt("中央値","Median")}</th><th>${a}</th><th>${b}</th></tr></thead><tbody>${stats.filter(r=>r.enough).map(r=>
    `<tr><th>${names[r.key]}</th><td>${fmt(r.key,r.first)} (${r.n})</td><td>${fmt(r.key,r.second)} (${r.m})</td></tr>`).join("")}</tbody></table>`;
  const btn=(k,text)=>`<button type="button" class="btn small" data-batch="${k}">${text}</button>`;
  host.className="fh-scan";
  host.innerHTML=`<strong>${txt("フォアとバックを一括分析 · 試験版","Scan forehands and backhands · Beta")}</strong>
    ${meta(txt("背後からの固定カメラ・音声付き・黄色のボール。端末内で数分間分析します。初回は姿勢モデルを取得します。結果と修正はこの画面を閉じるまで。","Fixed rear camera, sound and yellow balls. Keep this page open for several minutes. The pose model downloads on first use. Results and corrections stay here until you close the recording."))}
    <label><input class="fh-near" type="checkbox"> ${txt("シングルスでずっと私が手前です","Singles, I stay on the near end")}</label>
    <div class="actions">${btn("scan",txt("全体を分析","Scan recording"))}${btn("stop",txt("中止","Cancel"))}</div>
    <details class="fh-lines"><summary>${txt("着地の推定 · 任意","Estimate landings · Optional")}</summary>
    ${meta(txt("奥のシングルスコートが見えるコマで四隅を指定。跳ね返りが明瞭な場合のみ推定します。線の近くや隠れた球は判定できません。","Pause with the far singles court visible and mark all four corners. Requires a clear bounce. Hidden balls and close calls stay unresolved."))}
    <button class="btn small" type="button" data-line="start">${txt("このコマで設定","Mark on this frame")}</button><p role="status"></p>
    <canvas hidden style="width:100%;cursor:crosshair"></canvas>
    <div class="actions">${["undo","save","clear"].map((key,i)=>`<button type="button" class="btn small" data-line="${key}" ${i===1?"disabled":""}>${[txt("戻す","Undo"),txt("適用","Apply"),txt("解除","Clear")][i]}</button>`).join("")}</div></details>
    <div class="fh-state" role="status"></div><div class="fh-list"></div>`;
  let observations=[],court=null,stroke=initial;
  const groups={forehand:[],backhand:[]},indices={forehand:0,backhand:0};
  const hasReviews=()=>Object.values(groups).some(group=>group.some(r=>r.review));
  function select(which){
    indices[stroke]=index;
    stroke=which;
    rows=groups[stroke];index=indices[stroke];
    render();
  }
  function refresh(reset){
    for(const key of Object.keys(groups)){
      const revised=forehandResults(observations.map(o=>o[key]),court);
      if(reset)indices[key]=0;
      groups[key]=revised.map((r,i)=>({...r,review:reset?"":groups[key][i]?.review}));
    }
    rows=groups[stroke];index=indices[stroke];
  }
  const publish=()=>notify(Object.entries(groups).flatMap(([stroke,items])=>
    items.filter(r=>r.guess==="net").map(r=>({...r,stroke}))));
  const reasons={
    unclear:txt("着地や返球が不明です","Landing or reply unclear"),
    reply:txt("次の打球の候補","Possible follow-up hit"),
    drop:txt("ネット付近で失速・落下","Drop or deflection near the tape"),
    bounce:txt("コート内に弾んだ可能性","Possible bounce inside"),
    long:txt("ベースラインを越えた可能性","Possibly long"),
    wide:txt("横に外れた可能性","Possibly wide"),
    conflict:txt("着地と次の打球が矛盾。要確認","Bounce and follow-up disagree. Check replay.")
  };
  strokeCourtPicker(q(".fh-lines"),s.player,value=>{
    court=value;
    indices[stroke]=index;
    refresh(false);
    publish();render();
  });
  const state=t=>q(".fh-state").textContent=t;
  function buttons(){
    q("[data-batch=stop]").hidden=!task;
    q("[data-batch=scan]").disabled=!!task || !q(".fh-near").checked;
    q(".fh-near").disabled=!!task;
  }
  q(".fh-near").onchange=buttons;
  buttons();
  const cancel=()=>task?.abort();
  s.abort.signal.addEventListener("abort",cancel,{once:true});
  function render(){
    s.refreshCoach?.();
    const list=q(".fh-list");
    const counts=observations.length?meta(txt("フォア","Forehands")+" "+groups.forehand.length+" · "+txt("バック","Backhands")+" "+groups.backhand.length):"";
    if(!rows.length){
      list.innerHTML=observations.length?counts+meta(txt("この種類の候補は不明です。手動で選択できます。","No clear matches for this stroke. You can mark shots below.")):"";return;
    }
    const g=forehandGroups(rows,miss,checked);
    const reviewed=forehandGroups(rows,miss,true);
    const tally=k=>rows.filter(r=>!checked || r.review).filter(r=>(r.review || (checked?"unknown":r.guess))===k).length;
    const r=rows[index];
    const prompt={
      drop:txt("ネットした球で手首が高めです。同じ高さの球を10球、下から上へ振り抜いてネット上の余裕を比べましょう。","Your wrist tended to stay higher on net misses. Try ten similar feeds, swinging up and through. Count how many clear the net with room and land in."),
      feet:txt("ミスで準備中の横移動が大きめです。早めに動き、小さな調整歩を試しましょう。","More ankle travel on misses. Compare similar feeds and try starting earlier with small adjustment steps."),
      narrow:txt("ミスで肩が横を向く目安が遅めです。バウンド時の準備を比べましょう。","Shoulders appeared to turn later on misses. Check preparation at the bounce."),
      head:txt("ミスで頭の横移動が大きめです。打点前後のバランスを比べましょう。","More sideways head movement on misses. Compare balance through contact."),
      knee:txt("ミスで膝が伸びて見えます。同じ高さの球で立ち上がるタイミングを確認しましょう。","Knees looked straighter on misses. Check when you rise on similar feeds.")
    };
    const status=row=>(row.review?"✓ ":"~ ")+label[row.review||row.guess];
    list.innerHTML=counts+`<p><b>${rows.length} ${txt("件の候補","candidates")}</b> · ${rows.filter(r=>r.review).length} ${txt("件確認済み","reviewed")}</p>
      ${meta(txt("~ は推定。次の打球がある場合は継続、ネット付近で落下ならネット候補。球出しや別の球が混じる場合があります。着地の推定は要確認です。","~ means estimated. Another hit suggests play continued. A drop near the tape suggests a net ball. Feeds and unrelated balls can slip in. Check any estimated landing."))}
      <select class="fh-index" aria-label="${txt("候補","Candidate")}">${options(rows.map((a,i)=>[String(i),pointClock(a.at)+" · "+status(a)]),String(index))}</select>
      ${meta(reasons[r.reason]+(r.follow?" · "+pointClock(r.follow):""))}
      <div class="actions">${r.bounce?btn("bounce",txt("推定着地点","See bounce")):""}${r.follow?btn("follow",txt("次の打球","Check reply")):""}${btn("watch",txt("再生","Replay"))}${btn("jump",txt("打点へ","Contact"))}${btn("next",txt("次へ","Next"))}</div>
      <label>${txt("この球を確認","Review this shot")}<select class="fh-check">${options([["",txt("推定に戻す","Use estimate")],["inside",txt("入った","In play")],["net",label.net],["out",label.out],["unknown",label.unknown],["exclude",txt("球出し・別の打球","Feed or other shot")]],r.review||"")}</select></label>
      ${r.metrics?meta(Object.keys(names).filter(k=>Number.isFinite(r.metrics[k])).map(k=>names[k]+" "+fmt(k,r.metrics[k])).join(" · ")):meta(txt("姿勢を測定できません","Body measurements unclear"))}
      <label><input type="checkbox" class="fh-checked" ${checked?"checked":""}> ${txt("確認済みだけを集計","Summarize reviewed only")}</label>
      <p>${Object.keys(label).map(k=>label[k]+" "+tally(k)).join(" · ")}</p>
      <label>${txt("成功と比較","Compare in-play shots with")}<select class="fh-miss">${options([["net",label.net],["out",label.out]],miss)}</select></label>
      ${g.stats.some(r=>r.enough)?table(g.stats,txt("成功","In play"),label[miss]):meta(txt("同じ距離で測定できた球が各5球以上必要です。結果不明の球を確認してください。","Too few comparable shots. Review unclear outcomes. Each check needs at least five measured shots per group."))}
      ${reviewed.cue?`<p class="fh-suggestion">${txt("確認済みの球のみ","Reviewed shots only")} · ${prompt[reviewed.cue]}</p>`:""}
      ${g.flight.some(r=>r.enough)?`<details><summary>${txt("球の高さで比較","Compare higher and lower flights")}</summary>
        ${meta(txt("打点から0.23～0.47秒後の画面上のネットとの高低差で上位と下位の3分の1を比較。実際の通過高や成否ではありません。","Top and bottom thirds by peak height above the tape in the image 0.23–0.47 s after contact. Actual clearance and outcome are unknown."))}
        ${table(g.flight,txt("高め","High"),txt("低め","Low"))}</details>`:""}
      ${meta(txt("括弧内は球数。％は胴の長さに対する割合。腰より低い手首が＋、頭は腰に対する動き、肩は横向きの目安を打点何ミリ秒前かで表示。球の高さや動きでも変わります。原因は断定できません。","Counts in brackets. % of torso length. Positive wrist depth is below hips. Head movement is relative to hips. Turn is apparent shoulder narrowing before contact. Feed and movement vary, so these differences cannot prove a cause."))}
      ${meta(txt("「打点へ」で移動して下のボタンで2球を選び、並べて確認できます。","Use Contact and the buttons below to mark two shots for side-by-side review."))}`;
    q(".fh-index").onchange=e=>{index=+e.target.value;render();jump(rows[index].at)};
    q(".fh-miss").onchange=e=>{miss=e.target.value;render()};
    q(".fh-checked").onchange=e=>{checked=e.target.checked;render()};
    q(".fh-check").onchange=e=>{r.review=e.target.value;if(r.guess==='net')publish();render()};
  }
  host.onclick=async e=>{
    const action=e.target.closest("[data-batch]")?.dataset.batch;
    if(!action)return;
    if(action==="stop")return cancel();
    if(action==="scan"){
      if(task || !q(".fh-near").checked)return;
      if(hasReviews() && !confirm(txt("再分析すると今回の修正は消えます。続けますか？","Rescan and clear this review?")))return;
      if(!["left","right"].includes(hand))return state(txt("利き手を選択してください。","Choose your hitting hand first."));
      if(s.record.rallyFormat==="doubles" || !s.file || !s.duration)return state(txt("音声付きシングルス動画を選んでください。","Choose a singles recording with audio."));
      if(s.matchTask || s.forehandTask)return state(txt("先に試合分析を一時停止してください。","Pause the match scan first."));
      begin();
      s.player.pause();
      task=new AbortController();s.forehandTask=task;
      const {signal}=task;
      buttons();
      const pending=[];
      state(txt("音声を確認中…","Listening for impacts…"));
      try{
        const result=await readForehands(s.file,s.duration,signal,(stage,n,max)=>{
          if(signal.aborted)return;
          state(stage==="motion"?txt("映像を確認中","Checking video")+" · "+n+"/"+max:
            txt("音声を確認中","Checking sound")+" · "+Math.min(100,Math.round(n*100/max))+"%");
        },row=>pending.push(strokeWindows(row,hand)));
        if(signal.aborted)return;
        if(!pending.length)throw Error("empty");
        total=result.windows;
        observations=pending;
        refresh(true);publish();
        index=0;checked=false;
        state(txt("確認した音","Impacts checked")+" · "+pending.length+"/"+total);
        render();
      }catch{
        if(!signal.aborted)state(txt("分析できません。音声・通信・動画形式を確認するか、手動で選択してください。","Scan unavailable. Check audio, connectivity and video support, or mark shots below."));
      }finally{
        if(signal.aborted)state(txt("中止しました","Scan cancelled"));
        if(s.forehandTask===task)s.forehandTask=null;
        task=null;buttons();
      }
      return;
    }
    if(action==="next"){index=(index+1)%rows.length;render()}
    const at=rows[index].at;
    if(action==="bounce")return jump(at+rows[index].bounce.t/30);
    if(action==="follow")return jump(rows[index].follow);
    jump(action==="watch"?at-1:at);
    if(action==="watch"){
      s.stopMatchClip=Math.min(s.duration,Math.max(at+2.2,(rows[index].follow||0)+.6));
      try{await s.player.play()}catch{jump(at)}
    }
  };
  return {groups:()=>groups,cancel,hasReviews,select,flight(key,inside,net,rows){
    const find=at=>groups[key].find(r=>Math.abs(r.at-at)<.14 && Number.isFinite(r.margin));
    return [netFlightComparison(find(inside),find(net)),netTrend(rows,key,find)].filter(Boolean).join(" ");
  },reply(key,t){
    return strokeReply(groups[key],t);
  },dispose(){cancel();s.abort.signal.removeEventListener("abort",cancel)}};
}
