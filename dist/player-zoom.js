"use strict";

function zoomTrack(samples,hit){
  // Smooth the selected end only. Use a constant scale through the swing,
  // reject jumps and hold the nearest supported centre at the boundaries.
  const {x,y,h,k,far}=hit;
  const points=samples.map(f=>({k:f.k,p:f.ends[+far]}))
    .filter(({p})=>p && Math.abs(p.x-x)<h*.9 && Math.abs(p.y-y)<h*.35 &&
      Math.abs(p.h-h)<h*.28);
  const path=[];
  for(let i=-24;i<=6;i+=3){
    const local=points.filter(r=>Math.abs(r.k-k-i)<=4);
    if(local.length<3)continue;
    path.push({i,x:trackMedian(local.map(r=>r.p.x)),y:trackMedian(local.map(r=>r.p.y))});
  }
  if(path.length<4 || !path.some(p=>p.i===0))return null;
  return {x,y,h,far,path};
}

function zoomBox(track,offset){
  const {path,h}=track;
  const t=offset*30;
  const a=path.findLast(p=>p.i<=t)||path[0],b=path.find(p=>p.i>=t)||path.at(-1);
  const alpha=a===b?0:(t-a.i)/(b.i-a.i);
  const w=Math.round((track.far?1.65:2.04)*h);
  const x=a.x+(b.x-a.x)*alpha,y=a.y+(b.y-a.y)*alpha;
  return {x:Math.round(x-w*.5),y:Math.round(y-h*(track.far ? .45 : .34)-w*.5),w};
}

function zoomHits(events,samples,guide,hand,net,index,extras){
  const hits=[];
  for(let i=0;i<events.length;i++){
    const e=events[i],match=trackContact(samples[i],guide.pick,hand,net,true);
    if(!match){
      if(index && extras){
        const recovery=followContact(index,e,samples[i],guide.pick,hand,net);
        if(recovery)extras.push(recovery);
      }
      continue;
    }
    const {hit:c,frames}=match,track=zoomTrack(frames,c);
    if(!track)continue;
    const at=e.netAt+c.k/30;
    if(e.impact && Math.abs(at-e.at)>.27)continue;
    hits.push({at,far:c.far,stroke:c.stroke,strength:c.strength,track,source:e.impact?"sound":"tape"});
  }
  return hits;
}

function zoomMerge(hits){
  const sorted=hits.slice().sort((a,b)=>a.at-b.at),kept=[];
  for(const shot of sorted){
    if(sorted.some(b=>b!==shot && (b.far!==shot.far || b.stroke!==shot.stroke) &&
      Math.abs(b.at-shot.at)<.56))continue;
    const last=kept.at(-1);
    if(last && shot.at-last.at<.56){
      if(shot.strength>last.strength)kept[kept.length-1]=shot;
    }else kept.push(shot);
  }
  return kept;
}

function zoomPose(landmarks,hand,box,track){
  const pose=forehandPose(landmarks,1,hand);
  // A second player entering the crop must not supply the landmarks.
  if(!pose || pose.size<.105 || pose.size>.29 ||
     Math.abs(pose.hip.x-.5)>.21 || Math.abs(pose.hip.y-.5)>.215)return null;
  // Remove camera pan before computing travel across frames.
  const dx=(box.x-track.x)/box.w+.5,dy=(box.y-track.y+track.h*(track.far ? .45 : .34))/box.w+.5;
  const shift=p=>p?{...p,x:p.x+dx,y:p.y+dy}:null;
  for(const key of ["hip","shoulder","head","wrist"])pose[key]=shift(pose[key]);
  for(const key of ["hips","shoulders","feet","knees"])pose[key]=pose[key].map(shift);
  return pose;
}

function zoomDraw(ctx,source,box){
  const {x,y,w}=box;
  ctx.fillStyle="#1c2625";
  ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height);
  ctx.drawImage(source,x,y,w,w,0,0,ctx.canvas.width,ctx.canvas.height);
}

// Try a closer view when the far torso is barely visible. Reproject
// every landmark into the original square before any pose/kit checks.
function zoomReproject(people,small,box){
  return people.map(person=>person.map(p=>({...p,
    x:(small.x-box.x+p.x*small.w)/box.w,
    y:(small.y-box.y+p.y*small.w)/box.w
  })));
}

function zoomRecover(ctx,frame,box,model,hand,track,enhance,original){
  const w=Math.round(box.w*.74),pad=Math.round((box.w-w)/2);
  const small={x:box.x+pad,y:box.y+pad,w};
  const attempts=enhance?[[small,true],[small,false]]:[[small,false],[small,true]];
  // For a tracked retry, a wider view can restore the feet or shoulders.
  // Sample the very same frame. Never manufacture joints between frames.
  if(original){
    const wide={x:box.x-box.w*.17,y:box.y-box.w*.2,w:box.w*1.34};
    attempts.push([original,enhance],[original,!enhance],[wide,enhance?2:false],[original,enhance?2:true]);
  }
  for(const [view,lift] of attempts){
    zoomDraw(ctx,frame,view);
    if(lift){
      const data=ctx.getImageData(0,0,256,256);
      for(let i=0;i<data.data.length;i+=4)for(let k=i;k<i+3;k++)data.data[k]=lift===2?(data.data[k]-32)*4+10:(data.data[k]-16)*2.8;
      ctx.putImageData(data,0,0);
    }
    const landmarks=zoomReproject(model.detect(ctx.canvas).landmarks,view,box);
    const pose=zoomPose(landmarks,hand,box,track);
    if(pose){
      zoomDraw(ctx,frame,box);
      return {landmarks,pose};
    }
  }
  return null;
}

function zoomAppearance(crop,landmarks,pose,box,track){
  const dx=(box.x-track.x)/box.w+.5,dy=(box.y-track.y+track.h*(track.far ? .45 : .34))/box.w+.5;
  const {hip,shoulder,size}=pose;
  const shirt=kitSample(crop,(hip.x+shoulder.x)*.5-dx,(hip.y+shoulder.y)*.5-dy,size);
  let pants=kitSample(crop,hip.x-dx,hip.y-dy+size*.14,size);
  const person=landmarks.find(p=>p[23] && p[24] &&
    Math.hypot((p[23].x+p[24].x)/2+dx-hip.x,(p[23].y+p[24].y)/2+dy-hip.y)<.01);
  // In a rear view the tape often cuts straight across the far hips.
  // Check visible thighs on both legs rather than sampling the tape.
  const thighs=[[],[]];
  if(track.far && person){
    const legs=[];
    for(const i of [23,24]){
      const hip=person[i],knee=person[i+2];
      if(!hip || !knee || Math.min(hip.visibility,knee.visibility)<.6)continue;
      for(const t of [.25,.5,.75]){
        const pixel=kitSample(crop,hip.x*(1-t)+knee.x*t,hip.y*(1-t)+knee.y*t,size*.65);
        if(pixel){legs.push(pixel);thighs[i-23].push(pixel)}
      }
    }
    if(legs.length>=4)pants=[0,1,2].map(i=>trackMedian(legs.map(rgb=>rgb[i])));
  }
  const soles=[];
  if(person)for(const i of [31,32]){
    const a=person[i],b=person[i-2];
    if(!a||!b||a.visibility<.55||b.visibility<.55)continue;
    const x=Math.round((a.x+b.x)*128),y=Math.round((a.y+b.y)*128);
    const w=Math.round(size*256*.22),h=Math.round(size*256*.11);
    if(x<w||x+w>=256||y<h||y+h>=256)continue;
    const data=crop.getImageData(x-w,y-h,2*w,2*h).data;
    let whites=0;
    for(let p=0;p<data.length;p+=4){
      if(Math.min(data[p],data[p+1],data[p+2])>145 && Math.abs(data[p]-data[p+2])<34)whites++;
    }
    soles.push(whites/(4*w*h));
  }
  return {shirt,pants,thighs,sole:soles.length?Math.max(...soles):null,shoe:person?shoeLight(crop,person,size):null};
}

function zoomEvidence(frames,pick){
  const usable=Object.values(frames).filter(f=>f.pose);
  const median=key=>trackMedian(usable.map(f=>f.look[key]).filter(Number.isFinite));
  const distance=(key,offset)=>{
    const colors=usable.map(f=>f.look[key]).filter(Boolean);
    if(colors.length<5)return Infinity;
    return Math.max(...[0,1,2].map(i=>Math.abs(trackMedian(colors.map(c=>c[i]))-pick.kit[offset+i])));
  };
  const wrists=usable.map(f=>f.pose.wrist && [f.pose.wrist.x-f.pose.hip.x,f.pose.wrist.y-f.pose.hip.y]).filter(Boolean);
  const reach=wrists.length<4?0:Math.max(...wrists.flatMap(a=>wrists.map(b=>Math.hypot(a[0]-b[0],a[1]-b[1]))));
  // The tape can replace a stripe through both legs. Require repeated
  // colour agreement on both independently visible thighs below the hip.
  const paired=usable.filter(({look})=>look.thighs?.length===2 &&
    look.thighs.every(leg=>leg.some(rgb=>rgb.every((v,i)=>Math.abs(v-pick.kit[3+i])<=32)))).length;
  return {paired,shirt:distance("shirt",0),pants:distance("pants",3),shoe:median("shoe"),sole:median("sole"),
    visibility:usable.length,scale:trackMedian(usable.map(f=>f.pose.size)),reach};
}

async function zoomMeasure(file,shots,hand,signal,progress,pick){
  if(!shots.length)return [];
  const {decodeCourt}=await import("./court-decoder.js");
  const model=await getPoseModel();
  if(signal.aborted)throw Error("paused");
  const canvas=size=>{
    const c=document.createElement("canvas");c.width=size;c.height=size;
    return c.getContext("2d",{willReadFrequently:true});
  };
  const full=canvas(1280),crop=canvas(256);
  full.canvas.height=720;
  const frames=shots.map(()=>({})),jobs=[];
  shots.forEach((shot,i)=>{
    for(let k=-12;k<=3;k++)if(shot.at+k/15>=0)jobs.push({i,k,at:shot.at+k/15});
  });
  jobs.sort((a,b)=>a.at-b.at);
  let j=0;
  await decodeCourt(file,signal,()=>({times:jobs.map(t=>t.at),receive(draw){
    const {i,k}=jobs[j++],track=shots[i].track;
    draw(full,1280,720);
    const box=zoomBox(track,k/15);
    zoomDraw(crop,full.canvas,box);
    const enhance=track.far && Math.max(...pick.kit.slice(0,3))<90;
    if(enhance){
      // Lift shadows on a small, backlit player. Measure kit on the original.
      const data=crop.getImageData(0,0,256,256);
      for(let j=0;j<data.data.length;j+=4)for(let i=0;i<3;i++)data.data[j+i]=(data.data[j+i]-32)*4+10;
      crop.putImageData(data,0,0);
    }
    let landmarks=model.detect(crop.canvas).landmarks;
    if(enhance)zoomDraw(crop,full.canvas,box);
    let pose=zoomPose(landmarks,hand,box,track);
    if(enhance && !pose){
      // A second exposure can recover limbs lost against the fence.
      // No frame is imputed. Both readings use the same original crop.
      const data=crop.getImageData(0,0,256,256);
      for(let j=0;j<data.data.length;j+=4)for(let i=0;i<3;i++)
        data.data[j+i]=Math.min(255,data.data[j+i]*2);
      crop.putImageData(data,0,0);
      landmarks=model.detect(crop.canvas).landmarks;
      zoomDraw(crop,full.canvas,box);
      pose=zoomPose(landmarks,hand,box,track);
    }
    if(track.far && !pose){
      const original=shots[i].original;
      const found=zoomRecover(crop,full.canvas,box,model,hand,track,enhance,
        original && zoomBox(original,k/15));
      if(found)({landmarks,pose}=found);
    }
    frames[i][k]={pose,look:pose && zoomAppearance(crop,landmarks,pose,box,track)};
    if(j%16===0||j===jobs.length)progress(j,jobs.length);
  }}));
  return shots.map((shot,i)=>{
    const readings=forehandSummary(frames[i],1);
    const measured=readings && ["narrow","feet","head","knee","drop"].some(k=>Number.isFinite(readings[k]));
    const evidence=zoomEvidence(frames[i],pick);
    return {...shot,evidence,metrics:measured?readings:null};
  });
}

function zoomUsable(r,pick){
  const e=r.evidence;
  if(!r.metrics || !e || !Number.isFinite(e.shirt+e.pants+e.reach) ||
     !Number.isFinite(e.visibility) || e.shirt>35 || (e.pants>35 && !(r.far && e.paired>=8 && e.shirt<=28)) ||
     e.reach<.055 || e.visibility<12)return false;
  if(pick.shoe!=null && pick.shoe<.15 && (e.shoe>.20 || e.sole>Math.max(.10,pick.shoe+.055)))return false;
  // A large foreground torso over the net is inconsistent with the
  // projected height for a far-baseline hitter.
  if(r.far && (!Number.isFinite(e.scale) || e.scale*1.65>.32))return false;
  return true;
}

function zoomResolve(rows,pick){
  // An unmeasurable shape on the opposite end should not veto a tracked
  // swing. Two credible hitters at opposite ends must stay unassigned.
  const supported=rows.filter(r=>!r.followed && zoomUsable(r,pick));
  // A compact movement in similar clothing is weak evidence on its own.
  // Only a stronger independent swing at the same end may corroborate it.
  const clear=supported.filter(shot=>!supported.some(other=>
    other.far!==shot.far && Math.abs(other.at-shot.at)<7));
  const strong=clear.filter(r=>r.evidence.reach>=.6*r.evidence.scale);
  for(const shot of rows)shot.usable=clear.includes(shot) &&
    strong.some(other=>other.far===shot.far && Math.abs(other.at-shot.at)<=90);
  // Require independent same-end evidence near a recovered shot. A
  // recovery cannot license another or displace a confident original.
  const trusted=rows.filter(r=>r.usable);
  for(const r of rows)if(r.followed){
    // At the far end, split steps and compression jitter can look like
    // strikes. Require independent arm travel, even with a nearby hit.
    r.usable=zoomUsable(r,pick) && (!r.far || r.evidence.reach>=.6*r.evidence.scale) &&
      followSupported(r,trusted) &&
      !rows.some(t=>t.followed && t.far!==r.far && Math.abs(t.at-r.at)<7 && zoomUsable(t,pick));
  }
  return rows;
}

function zoomImpacts(peaks,duration){
  return forehandWindows(peaks,duration).map(({at})=>({at,netAt:at+.62,impact:true}));
}

// Scan the entire file in bounded batches. Only compact player paths
// survive between batches. Neither audio peaks nor tape motion are labels.
async function zoomScan(file,duration,guide,hand,net,signal,report){
  const {decodeImpacts}=await import("./court-decoder.js");
  const meter=impactMeter();
  let last=-10,sound=false;
  try{
    sound=await decodeImpacts(file,signal,(pcm,rate,t)=>{
      meter.push(pcm,rate,t);
      if(t-last>5){report("audio",t,duration);last=t}
    });
  }catch{if(signal.aborted)throw Error("paused")}
  const audio=sound?zoomImpacts(meter.peaks,duration):[];
  const follow=followReader(guide.court,guide.pick.kit);
  const tape=(await scanNetTape(file,duration,net,signal,(i,n)=>report("tape",i,n),follow))
    .filter(e=>e.netAt>1.05 && e.netAt+.65<duration);
  const index=followIndex(follow.frames),extras=[];
  follow.frames.length=0;
  const candidates=[],total=audio.length+tape.length;
  let done=0;
  for(const events of [audio,tape]){
    for(let i=0;i<events.length;i+=36){
      if(signal.aborted)throw Error("paused");
      const batch=events.slice(i,i+36);
      const samples=await trackSamples(file,batch,guide.court,guide.pick.kit,signal,
        (n,max)=>report("track",done+batch.length*n/max,total));
      candidates.push(...zoomHits(batch,samples,guide,hand,net,index,extras));
      done+=batch.length;
    }
  }
  const shots=zoomMerge(candidates),rows=[];
  let model=true;
  for(let i=0;i<shots.length;i+=36){
    if(signal.aborted)throw Error("paused");
    const chunk=shots.slice(i,i+36);
    try{
      rows.push(...await zoomMeasure(file,chunk,hand,signal,
        (n,max)=>report("pose",i+chunk.length*n/max,shots.length),guide.pick));
    }catch{
      if(signal.aborted)throw Error("paused");
      model=false;
      rows.push(...shots.slice(i));
      break;
    }
  }
  const jobs=followPlan(index,rows,extras,guide.pick),recovered=[];
  for(let i=0;model && i<jobs.length;i+=36){
    if(signal.aborted)throw Error("paused");
    const chunk=jobs.slice(i,i+36);
    try{
      recovered.push(...await zoomMeasure(file,chunk,hand,signal,
        (n,max)=>report("follow",i+chunk.length*n/max,jobs.length),guide.pick));
    }catch{
      if(signal.aborted)throw Error("paused");
      model=false;
    }
  }
  return {rows:followCombine(rows,recovered,guide.pick),model,sound:audio.length,tape:tape.length};
}

function mountZoomReview(s,host,jump){
  let selected=null,filter="body",result,raf=0,following=false;
  const endTime=()=>selected.at+(following ? selected.run.path.at(-1).i/30 : .55);
  const q=sel=>host.querySelector(sel);
  const button=(action,label)=>`<button type="button" class="btn small" data-zoom="${action}">${label}</button>`;
  const near=txt("手前","Near"),far=txt("奥","Far");
  function paint(){
    const canvas=q("canvas"),v=s.player;
    if(!selected || !canvas || !v.videoWidth || v.readyState<2)return;
    const ctx=canvas.getContext("2d");
    ctx.clearRect(0,0,canvas.width,canvas.height);
    const offset=v.currentTime-selected.at;
    const track=following?selected.run:selected.track;
    if(offset<(following?track.path[0].i/30-.1:-.91) || offset>(following?track.path.at(-1).i/30+.1:.74))return;
    const b=following?followBox(track,offset):zoomBox(track,offset);
    const x=v.videoWidth/1280,y=v.videoHeight/720;
    ctx.drawImage(v,b.x*x,b.y*y,b.w*x,b.w*y,0,0,canvas.width,canvas.height);
    q(".zoom-clock").textContent=pointClock(v.currentTime);
  }
  function stop(){
    cancelAnimationFrame(raf);raf=0;
  }
  function tick(){
    paint();
    if(!selected || s.player.paused || !host.isConnected || s.player.currentTime>=endTime()){
      if(selected && s.player.currentTime>=endTime())s.player.pause();
      stop();return;
    }
    raf=requestAnimationFrame(tick);
  }
  function clear(){
    stop();following=false;selected=null;result=null;host.onclick=null;host.replaceChildren();
  }
  const labels={narrow:txt("肩の向きが変わった目安","Shoulders turned before contact"),
    head:txt("頭の横移動","Lateral head travel"),feet:txt("足首の横移動","Ankle travel"),
    knee:txt("膝の角度","Knee angle"),drop:txt("手首の位置（腰より下が＋）","Wrist position (+ below hip)")};
  function render(){
    stop();
    following=false;
    const {rows,sound,tape,model}=result;
    const measured=rows.filter(r=>r.usable);
    const shown=rows.filter(r=>filter==="all" || (filter==="body"?r.usable:
      filter==="follow"?r.usable && r.followed:filter==="open"?!r.usable:filter==="far"?r.far:!r.far));
    if(!shown.includes(selected))selected=shown[0];
    const r=selected;
    const label=r=>pointClock(r.at)+" · "+(r.far?far:near)+" · "+strokeNames()[r.stroke]+"? · "+
      (r.usable?txt("計測","Measured"):txt("未確認","Check"));
    host.innerHTML=`<h3>${txt("自動ズーム · 試験版","Auto zoom · Beta")}</h3>
      ${meta((sound?txt("打球音","Sound cues")+" "+sound:txt("音声候補なし。ネットのみ","No sound cues. Tape only."))+" · "+txt("ネットの揺れ","Tape cues")+" "+tape)}
      <strong>${txt("計測できた候補","Measurable candidates")} ${measured.length} / ${rows.length} · ${near} ${measured.filter(r=>!r.far).length} · ${far} ${measured.filter(r=>r.far).length}</strong>
      ${meta(txt("自分の打球か確認してください。服装が似た人や隣のコートを誤認することがあります。未確認の候補は集計に入りません。","Check the hitter. Similar clothing and nearby courts can fool tracking. Suggestions never count toward Stats."))}
      ${model?"":meta(txt("一部の姿勢計測ができません。映像でご確認ください。","Some pose measurements were unavailable. Check the replays."))}
      ${!rows.length?meta(txt("追跡できません。選手とコートの範囲を確認してください。","No clear tracks. Check the court and player selection.")):`
      <select class="zoom-filter" aria-label="${txt("表示する候補","Filter tracked clips")}">${options([
        ["body",txt("計測できた候補","With measurements")],
        ...(measured.some(r=>r.followed)?[["follow",txt("追跡で追加","Recovered by tracking")]]:[]),["near",near],["far",far],
        ["open",txt("未確認・映像のみ","Unassigned · video only")],["all",txt("すべて","All clips")]],filter)}</select>
      ${!r?meta(txt("該当なし","No clips in this filter")):`
      <select class="zoom-pick" aria-label="${txt("拡大する打点","Zoomed contact")}">${options(shown.map((item,i)=>[String(i),label(item)]),String(shown.indexOf(r)))}</select>
      <canvas width="384" height="384" aria-label="${txt("選手を拡大","Player close-up")}"></canvas>
      <div class="actions">${button("prev","−1")}${button("play",txt("再生","Replay"))}${button("hit",txt("打点の目安","Hit ≈"))}${button("after","+1")}${button("next",txt("次へ","Next"))}<span class="zoom-clock"></span></div>
      ${r.run && r.usable?`<div class="actions">${button("follow",txt("選手を追って再生","Follow player")+" · "+((r.run.path.at(-1).i-r.run.path[0].i)/30).toFixed(1)+"s")}</div>
        ${meta(txt("前後の動きを追跡します。見失うと停止します。","Follows the player around the shot and stops when the track ends."))}`:""}
      ${!r.usable?meta(txt("未判定。選手・動き・画質のいずれかを確認できません。映像で判断してください。","Unassigned. Identity, motion or pose is unclear. Review the original.")):
        `<dl>${Object.entries(labels).filter(([k])=>Number.isFinite(r.metrics[k])).map(([k,label])=>
        `<div><dt>${label}</dt><dd>${r.metrics[k]}${k==="narrow"?" ms":k==="knee"?"°":"%"}</dd></div>`).join("")}</dl>
        ${meta(txt("推定打点前後の映像上の目安。％は胴の長さに対する割合。体重移動や原因は判定できません。","Estimates around the suggested hit. Percentages use projected torso length. Foot pressure and causes are unknown."))}`}
      ${button("check",txt("元の映像で確認","Check original"))}`}`}`;
    if(q(".zoom-filter"))q(".zoom-filter").onchange=e=>{filter=e.target.value;render()};
    if(!r)return;
    q(".zoom-pick").onchange=e=>{selected=shown[+e.target.value];render()};
    const seek=t=>{stop();following=false;jump(Math.max(r.at-.8,Math.min(r.at+.55,t)));paint()};
    host.onclick=e=>{
      const action=e.target.closest("[data-zoom]")?.dataset.zoom;
      if(action==="next"){selected=shown[(shown.indexOf(r)+1)%shown.length];render()}
      if(action==="prev"||action==="after")seek(s.player.currentTime+(action==="prev"?-1:1)/30);
      if(action==="hit")seek(r.at);
      if(action==="play" || (action==="follow" && r.run && r.usable)){
        if(action==="follow"){
          stop();following=true;
          jump(r.at+r.run.path[0].i/30);
        }else seek(r.at-.8);
        s.stopMatchClip=endTime();
        s.player.play().then(()=>{if(selected===r){stop();tick()}}).catch(()=>{});
      }
      if(action==="check"){seek(r.at);s.player.scrollIntoView({block:"nearest"})}
    };
    seek(r.at);
  }
  s.player.addEventListener("seeked",paint,{signal:s.abort.signal});
  s.abort.signal.addEventListener("abort",clear,{once:true});
  return {clear,stop,dispose(){clear();s.player.removeEventListener("seeked",paint);s.abort.signal.removeEventListener("abort",clear)},
    show(data,pick){
      result=data;
      zoomResolve(data.rows,pick);
      filter=data.rows.some(r=>r.usable)?"body":"all";
      render();
    }};
}
