"use strict";

// A fixed white tape is a local motion reference. Sample a narrow band only.
// Keep a short time block so memory does not grow with the recording length.
function netGeometry(a,b){
  if(!a || !b || ![a.x,a.y,b.x,b.y].every(Number.isFinite))return null;
  const left=Math.round(a.x*1280),width=54*Math.round((b.x-a.x)*1280/54);
  const top=Math.round((a.y+b.y)*360)-32;
  if(width<270 || left<0 || left+width>1280 || top<0 || top+64>720 ||
     Math.abs(b.y-a.y)*720>38)return null;
  return {left,top,width};
}

function netProfile(pixels,width){
  const line=new Uint8Array(54*64),step=width/54;
  let j=0;
  for(let i=0;i<line.length;i++){
    let value=0;
    for(let x=0;x<step;x++,j+=4)
      value+=pixels[j]*.299+pixels[j+1]*.587+pixels[j+2]*.114;
    line[i]=Math.round(value/step);
  }
  return line;
}

function netSignals(block){
  if(block.length<9)return [];
  const ref=new Uint8Array(54*64),sample=new Uint8Array(9);
  for(let j=0;j<ref.length;j++){
    for(let k=0;k<9;k++)sample[k]=block[Math.floor((k+.5)*block.length/9)].line[j];
    ref[j]=sample.sort()[4];
  }
  // Project a small vertical shift onto the local brightness gradient.
  const spans=[];
  for(let x=0;x<54;x++){
    let centre=32*54+x;
    let best=25;
    for(let y=10;y<54;y++){
      const i=y*54+x;
      const contrast=ref[i]-Math.max(ref[i-324],ref[i+324]);
      if(contrast>best){best=contrast;centre=i}
    }
    const weights=[];
    let energy=0;
    for(let dy=-3;dy<=3;dy++){
      const j=centre+dy*54;
      const g=(ref[j+54]-ref[j-54])/2;
      weights.push({j,g});
      energy+=g*g;
    }
    if(best>25 && ref[centre]>128 && energy>1300)spans.push({x,weights,energy});
  }
  if(spans.length<28)return [];
  return block.map(({at,line})=>{
    let l=0,r=0;
    for(const {x,weights,energy} of spans){
      let value=0,error=0;
      for(const {j,g} of weights){
        value+=(ref[j]-line[j])*g;
        error+=Math.abs(ref[j]-line[j]);
      }
      if(error>540)continue;
      const shift=Math.max(-.8,Math.min(.8,value/energy));
      if(x<27)l+=shift;
      else r+=shift;
    }
    // Reject a camera bump moving both halves in the same direction.
    const score=Math.max(Math.abs(l),Math.abs(r));
    return {at,score:l*r>0 && Math.abs(l-r)<score*.42 ? 0:score};
  });
}

function netEvents(signals){
  const results=[];
  let group;
  for(const row of signals){
    if(row.score<2.7)continue;
    if(!group || row.at-group.end>.47){
      group={first:row.at,end:row.at,peak:row,n:0};
      results.push(group);
    }
    group.n++;
    group.end=row.at;
    if(row.score>group.peak.score)group.peak=row;
  }
  return results.filter(g=>g.end-g.first<(g.peak.score>7?1.6:.85) && (g.n>=2 || g.peak.score>4.2))
    .map(g=>({netAt:g.peak.at,score:g.peak.score,at:Math.max(0,g.peak.at-.6)}));
}

async function scanNetTape(file,duration,geometry,signal,progress,follow){
  const {decodeCourt}=await import("./court-decoder.js");
  const {left,top,width}=geometry;
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=64;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  ctx.translate(-left,-top);
  const signals=[];
  let block=[],i=0,visible=false;
  function collect(){
    const scores=netSignals(block);
    visible ||= scores.length>0;
    for(const r of scores)if(r.score>=2.7)signals.push(r);
    block=[];
  }
  const frames=Math.floor((duration-.05)*30);
  function* times(){for(let j=0;j<frames;j++)yield j/30}
  await decodeCourt(file,signal,(w,h)=>{
    if(w<h || w>h*2.5)throw Error("view");
    return {times:times(),receive(draw){
      if(follow && i%5===0)follow.read(draw);
      draw(ctx,1280,720);
      block.push({at:i/30,line:netProfile(ctx.getImageData(0,0,width,64).data,width)});
      if(++i%150===0){collect();progress(i,frames)}
    }};
  });
  collect();
  if(!visible)throw Error("tape");
  return netEvents(signals);
}

// Wrist movement suggests a stroke to review, never a player identity.
// Keep the original screen coordinates for the near end. Reverse only
// the horizontal direction of play for someone facing the camera.
function netPose(people,view,net,hand){
  const poses=[];
  for(const p of people){
    const wrist=hand==="left"?15:16;
    if(![11,12,23,24,wrist].every(j=>p[j]?.visibility>=.55))continue;
    const x=(p[23].x+p[24].x)/2,y=(p[23].y+p[24].y)/2;
    const size=y-(p[11].y+p[12].y)/2;
    if(size<.055 || size>.53)continue;
    const px=view.x+x*view.w,py=view.y+y*view.h,h=size*view.h;
    const far=view.far;
    if(far ? py>net.top+38 || py<net.top-65 : py<net.top+42)continue;
    const side=(hand==="left"?-1:1)*(far?-1:1);
    const dx=(p[wrist].x-x)*view.w/h*side,dy=(y-p[wrist].y)/size;
    if(Math.abs(dx)>2.7 || Math.abs(dy)>2.8)continue;
    poses.push({px,py,h,dx,dy});
  }
  return poses.length===1?poses[0]:null;
}

function netSwing(samples,far){
  let best=null;
  for(let j=0;j<samples.length-2;j++){
    const a=samples[j];
    if(!a || a.dy>1.2 || Math.abs(a.dx)<.46)continue;
    const sign=Math.sign(a.dx);
    for(let k=j+2;k<=Math.min(j+4,samples.length-1);k++){
      const b=samples[k];
      if(!b || b.dy<.28 || b.dy-a.dy<.33 || b.dx*sign>.32)continue;
      const span=samples.slice(j,k+1).filter(Boolean);
      if(span.length<3 || span.some(p=>Math.abs(p.h/a.h-1)>.45 ||
        Math.hypot(p.px-a.px,p.py-a.py)>2.2*a.h))continue;
      const sweep=(a.dx-b.dx)*sign;
      if(sweep<.94 || span.some(p=>p.dy>2.35))continue;
      const strength=sweep+Math.min(1,b.dy-a.dy);
      if(!best || best.strength<strength)best={strength,far,stroke:sign>0?"forehand":"backhand",
        at:samples[j].at+.1};
    }
  }
  return best;
}

function netPick(near,far){
  if(near && far)return null;
  return near || far || null;
}


// Estimate a moving region on each side of the tape. For the distant
// baseline, zoom the moving body before pose inference. This is a crop,
// not identity evidence. Motion on adjacent courts can still intrude.
function netFocus(before,after,net,far){
  const left=far?net.left:0,right=far?net.left+net.width:1280;
  const y=net.top+32;
  const ymin=Math.max(0,y+(far?-44:34)),ymax=Math.min(720,y+(far?13:217));
  const w=Math.round(net.width*(far ? .36 : .83)),h=Math.round(w*.82);
  const bins=new Uint16Array(320);
  for(let r=ymin;r<ymax;r+=3)for(let x=left;x<right;x+=4){
    const j=(1280*r+x)*4+1;
    if(Math.abs(before[j]-after[j])>30)bins[x>>2]++;
  }
  let best=0,centre=0;
  const radius=Math.ceil(w/32);
  for(let i=radius;i<320-radius;i++){
    let n=0;
    for(let j=i-radius;j<=i+radius;j++)n+=bins[j];
    if(n>best){centre=i*4;best=n}
  }
  if(best<(far?12:45))return null;
  return {x:Math.round(Math.max(0,Math.min(1280-w,centre-w/2))),
    y:Math.round(Math.max(0,Math.min(720-h,y-h*(far ? .59 : .34)))),w,h,far};
}

async function netSwings(file,events,net,hand,signal,progress){
  if(!events.length || !["left","right"].includes(hand))return;
  const {decodeCourt}=await import("./court-decoder.js");
  const model=await getPoseModel();
  if(signal.aborted || !model)return;
  const tasks=[];
  events.forEach((e,index)=>{
    for(let k=0;k<9;k++){
      const at=e.netAt-1.05+.1*k;
      if(at>=0)tasks.push({at,index,k});
    }
  });
  tasks.sort((a,b)=>a.at-b.at);
  const samples=events.map(()=>[[],[]]);
  const canvas=document.createElement("canvas");
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  const scene=document.createElement("canvas");
  scene.width=1280;scene.height=720;
  const full=scene.getContext("2d",{willReadFrequently:true});
  const prior=new Map();
  let n=0;
  await decodeCourt(file,signal,()=>({times:tasks.map(t=>t.at),receive(draw){
    const {at,index,k}=tasks[n++];
    full.clearRect(0,0,1280,720);
    draw(full,1280,720);
    const data=full.getImageData(0,0,1280,720).data;
    const old=prior.get(index);
    if(old)for(const [v,far] of [false,true].entries()){
      const view=netFocus(old,data,net,far);
      if(!view)continue;
      canvas.width=view.w;canvas.height=view.h;
      ctx.drawImage(scene,-view.x,-view.y);
      const pose=netPose(model.detect(canvas).landmarks,view,net,hand);
      samples[index][v][k]=pose && {...pose,at};
    }
    if(k===8)prior.delete(index);
    else prior.set(index,data);
    if(n%9===0)progress(n,tasks.length);
  }}));
  for(const [i,[near,far]] of samples.entries()){
    const pick=netPick(netSwing(near,false),netSwing(far,true));
    if(pick)Object.assign(events[i],pick);
  }
}

// Join estimates only within a single short contact-to-net interval.
// A visual lead by itself has no player. A conflicting swing stays open.
function netQueue(events,shots){
  const rows=events.filter(e=>e.netAt>1.05).map(e=>({...e}));
  for(const shot of shots){
    if(shot.guess!=="net" || shot.review || !Number.isFinite(shot.at))continue;
    const candidates=rows.filter(e=>e.netAt-shot.at>.12 && e.netAt-shot.at<1.18);
    if(candidates.length>1)continue;
    const item=candidates[0];
    if(!item){
      rows.push({at:shot.at,netAt:shot.at+.6,score:0,stroke:shot.stroke,far:false,flight:true});
    }else if(!item.review){
      if(item.stroke && (item.far || item.stroke!==shot.stroke)){
        delete item.stroke;delete item.far;delete item.likelyMine;item.conflict=true;
      }else if(!item.conflict){
        Object.assign(item,{at:shot.at,stroke:shot.stroke,far:false,flight:true});
      }
    }
  }
  const rank=r=>r.conflict?0:r.likelyMine?5:r.flight?4:r.stroke && r.score>=5?3:r.stroke?2:r.score>=5?1:0;
  return rows.sort((a,b)=>rank(b)-rank(a) || (a.likelyMine?b.strength-a.strength:0) || b.score-a.score || a.netAt-b.netAt);
}


function netFlightComparison(inside,miss){
  if(!inside || !miss || inside===miss || !Number.isFinite(inside.margin) || !Number.isFinite(miss.margin))return "";
  if(Math.abs(inside.margin-miss.margin)<3)return "";
  const lower=inside.margin>miss.margin;
  return (lower?txt("ネットした球の方が低く映りました。","The miss travelled lower in the image. "):
    txt("ネットした球の方が高く映りました。","The miss travelled higher in the image. "))+
    txt("打点後0.23～0.47秒の画面上の高さ（画面比）","Peak above the tape in the image at 0.23–0.47 s, as a share of frame height")+
    " · "+txt("成功","In play")+" "+inside.margin+"% · "+txt("ネット","Net")+" "+miss.margin+"% · "+
    txt("実際の通過高ではありません。","Actual clearance is unknown.");
}

// Count only distinct pairs the player has explicitly checked. Keep
// small differences in the denominator. No cross-end comparisons.
function netTrend(rows,key,find){
  const used=new Set();
  let total=0,lower=0;
  for(const {review:r} of rows){
    if(r?.stroke!==key || r.far || !Number.isFinite(r.replyAt))continue;
    const a=find(r.replyAt),b=find(r.at);
    if(!a || !b || a===b || used.has(a) || used.has(b) ||
       !Number.isFinite(a.margin) || !Number.isFinite(b.margin))continue;
    used.add(a);used.add(b);total++;
    if(a.margin-b.margin>=3)lower++;
  }
  if(total<2)return "";
  const name=key==="backhand"?txt("バック","backhand"):txt("フォア","forehand");
  const count=txt("手前の"+name+"でミスが画面上で低かった組数","Near "+name+" comparisons with a lower flight on the miss");
  const trial=lower*2>total
    ?txt("同じ高さの球で5球ずつ。普段通りと、同じ速さで少し高く狙う場合で、ネットとアウトの数を比べます。",
      "Try five similar feeds as usual, then five aiming a little higher at the same pace. Count net and long misses in each set.")
    :txt("同じ高さ・速さの球で比較を続けましょう。","Compare more shots at a similar height and pace.");
  return count+" · "+lower+"/"+total+". "+trial;
}

function netLesson(rows,stroke,far){
  const confirmed=rows.filter(r=>r.review?.stroke===stroke && r.review.far===far);
  if(!confirmed.length)return "";
  const tip=stroke==="backhand"
    ?txt("同じ高さのバックを10球。早めに肩を回し、打点の直後に球が上がるか確認。ネットとアウトを別々に数えましょう。",
      "Try 10 backhands at the same height. Turn early and watch the first half second of flight. Count net and long balls separately.")
    :txt("フォアに10球。小さな調整歩で打つ空間を作り、ネットの上に余裕を持たせましょう。入った数を記録します。",
      "Try 10 forehands. Use small adjustment steps to make space and aim above the tape. Count how many clear it and land in.");
  return txt("同じ側・球種で確認済み","Confirmed on this end and stroke")+" × "+confirmed.length+" · "+tip;
}

function mountNetReview(s,host,jump,stop,hand,compare,leads,invalidate){
  const q=sel=>host.querySelector(sel);
  const btn=(id,label)=>`<button type="button" class="btn small" data-net="${id}">${label}</button>`;
  const labels={forehand:txt("フォア","Forehand"),backhand:txt("バック","Backhand")};
  const end=far=>far?txt("奥","Far"):txt("手前","Near");
  const who=r=>end(r.far)+" · "+labels[r.stroke];
  let zoom,zoomKey;
  let guideKey=null,signals=[],shots=[],rows=[],current,points=[],task=null,filter="all",canvas;
  host.innerHTML=`<details><summary><strong>${txt("自動ズーム・ネットミスを探す · 両サイド","Auto zoom & find net misses · Both ends")}</strong></summary>
    ${meta(txt("固定カメラのシングルス。音声不要。映像は端末内で処理。選手設定がない場合は姿勢モデルを使います。長い動画は数分以上かかります。画面を開いたままにしてください。","Fixed singles camera. No sound needed. Video stays local. Without player settings the scan uses a pose model. Keep this page open. Long recordings may take several minutes."))}
    ${meta(txt("ネット全体が見える位置で一時停止。白帯の左端と右端を順にタップしてください。","If you change ends, pause with the full net visible. Capture a frame, then tap the left and right ends of the white tape."))}
    ${s.match && !s.record.courtView?meta(txt("両側で自分の候補を探すには、ラリー設定で四隅と自分を指定してください。似た服装では誤判定があります。","To look for your shots at both ends, mark the court and select yourself in rally settings. Similar outfits can cause mistakes."))+btn("setup",txt("選手とコートを設定","Player & court settings")):""}
    <div class="actions">${btn("frame",txt("このコマを使う","Capture frame"))}${btn("reset",txt("やり直す","Reset line"))}</div>
    <p class="net-guide"></p>
    <canvas hidden style="width:100%;cursor:crosshair"></canvas>
    <div class="actions">${btn("start",txt("ネットの動きを分析","Scan net movement"))}${btn("cancel",txt("中止","Cancel"))}</div>
    ${s.match&&!s.record.courtView?`<div class="zoom-entry">
      ${btn("zoom",txt("自分のショットを追跡・拡大","Track & zoom my shots"))}
      ${meta(txt("固定カメラのシングルス用。利き手、コート、自分、ネット両端を設定。音声とネットを使い両サイドを探します。初回に姿勢モデルを取得します。長い動画では時間がかかります。画面を開いたままお待ちください。","Fixed singles camera. Choose your hand, mark court corners, select yourself and tap both ends of the net. Uses audio and tape motion at both ends. First use downloads the pose model. Long scans take several minutes. Keep this page open."))}</div>`:""}
    <p role="status"></p><div class="zoom-results"></div><div class="net-list"></div></details>`;
  const line=q("canvas"),state=t=>q("[role=status]").textContent=t;
  const list=q(".net-list");
  function buttons(){
    for(const id of ["start","frame","reset"])q('[data-net="'+id+'"]').disabled=!!task || (id==="start" && !netGeometry(...points));
    q('[data-net="cancel"]').hidden=!task;
    const auto=q('[data-net="zoom"]');
    if(auto)auto.disabled=!!task;
  }
  function paint(){
    const ctx=line.getContext("2d");
    ctx.drawImage(canvas,0,0);
    ctx.fillStyle=ctx.strokeStyle="#fc4";ctx.lineWidth=4;
    for(const {x,y} of points){ctx.beginPath();ctx.arc(x*1280,y*720,10,0,Math.PI*2);ctx.fill()}
    if(points.length===2){
      ctx.beginPath();ctx.moveTo(points[0].x*1280,points[0].y*720);
      ctx.lineTo(points[1].x*1280,points[1].y*720);ctx.stroke();
    }
    state(!points.length?txt("白帯の左端","Tap left end"):points.length===1?txt("次は右端","Tap right end"):
      netGeometry(...points)?txt("分析できます","Ready to scan"):txt("左右の順番と傾きを確認してください","Check order and slope. Use a wider, more level view."));
    buttons();
  }
  line.onclick=e=>{
    if(task || !canvas)return;
    const b=line.getBoundingClientRect();
    if(points.length>=2)points=[];
    points.push({x:(e.clientX-b.left)/b.width,y:(e.clientY-b.top)/b.height});
    paint();
  };
  const visible=()=>filter==="top"?rows.slice(0,5):rows.filter(r=>filter==="all" || (filter==="mine"?r.review?.stroke:
    filter==="likely"?r.likelyMine && !r.review:filter==="open"?!r.review:!r.review && r.stroke && (filter==="far")===r.far));
  function render(){
    s.refreshCoach?.();
    if(!rows.length){list.replaceChildren();return}
    const items=visible();
    if(!items.includes(current))current=items[0];
    const r=current;
    const status=o=>o.review?(o.review.stroke?"✓ "+who(o.review):txt("除外","Skipped")):
      o.likelyMine?txt("自分かも · ","Likely me · ")+who(o):o.stroke?"~ "+who(o):txt("未判定","Unassigned");
    list.innerHTML=`<strong>${txt("候補","Leads")} ${rows.length} · ${txt("自分のミス","Confirmed mine")} ${rows.filter(o=>o.review?.stroke).length}</strong>
      ${meta(txt("白帯の揺れは手掛かりです。~ は腕の動きによる予測。打者は自動確定しません。サーブ、他の選手、続いた球は除外。確認内容は画面を閉じるまで有効です。","~ is an estimate. Check the flight and hitter. Skip serves, other players and balls that went over. Reviews last until you close this recording."))}
      <select aria-label="${txt("絞り込み","Filter")}" class="net-filter">${options([["top",txt("まず5件まで","Up to 5 first")],["all",txt("全件","All leads")],...(rows.some(o=>o.likelyMine)?[["likely",txt("自分かも","Likely me")]]:[]),["near",txt("手前の候補","Near swings")],["far",txt("奥の候補","Far swings")],["open",txt("未確認","Unreviewed")],["mine",txt("自分のミス","Confirmed mine")]],filter)}</select>
      ${!r?meta(txt("該当なし","No leads in this filter")):`
      <select aria-label="${txt("ネットの候補","Net lead")}" class="net-choice">${options(items.map((o,j)=>[String(j),pointClock(o.netAt)+" · "+status(o)]),String(items.indexOf(r)))}</select>
      ${meta(r.likelyMine?txt("服装・動き・球の軌道から推定。自分のネットミスか確認してください。","Estimated from clothing, movement and ball path. Check the hitter, stroke and net contact."):r.flight?(r.score?txt("球の軌道とネットの揺れ","Ball flight and tape motion"):txt("球の軌道のみ · ネット時刻は目安","Ball flight only · estimated net time")):r.conflict?txt("球種が一致しません","Conflicting swings"):txt("ネットの揺れのみ。打点は目安です。","Tape movement. Contact time is approximate."))}
      <div class="actions">${btn("watch",txt("再生","Replay"))}${btn("contact",txt("打点の目安","Hit ≈"))}${btn("net",txt("ネット","See net"))}${btn("next",txt("次へ","Next"))}</div>
      ${meta(txt("自分のネットミスなら打点で一時停止し、下の側と球種で確定します。","If this was your net miss, pause at contact. Confirm your end and stroke below."))}
      <div class="actions">${["forehand","backhand"].map(k=>[false,true].map(far=>btn((far?"far-":"near-")+k,who({far,stroke:k}))).join("")).join("")}</div>
      <div class="actions">${btn("skip",txt("除外","Skip"))}${r.review?btn("undo",txt("取り消す","Undo")):""}</div>`}`;
    q(".net-filter").onchange=e=>{filter=e.target.value;render();if(current)jump(current.at)};
    if(!r)return;
    q(".net-choice").onchange=e=>{current=items[+e.target.value];render();jump(current.review?.at??current.at)};
    if(r.review?.stroke){
      const {stroke,far,at}=r.review;
      const candidate=far?null:leads(stroke,at);
      list.insertAdjacentHTML("beforeend",`<p class="net-tip">${netLesson(rows,stroke,far)}</p>
        ${meta(txt("同じ側・同じ球種の自分の成功例を探し、打点で一時停止して比較します。","Find your in-play shot of the same stroke from this end. Pause at contact to compare."))}
        <div class="actions">${candidate?btn("suggest",txt("成功候補を確認","Check possible reply")+" · "+pointClock(candidate.at)):""}
        ${btn("compare",txt("停止中の球は自分の成功 · 比較","Paused shot is mine and in play · Compare"))}</div>`);
    }
  }
  function refreshGuide(){
    const guide=netGuide(s.record);
    q(".net-guide").textContent=guide
      ?txt("直近の選手設定で両側を確認します。","Both ends · Using your latest player selection.")
      :txt("選手の自動判定なし","Player matching off");
    if(zoomKey && zoomKey!==guide?.key){
      zoom?.clear();zoomKey=null;
      state(txt("選手またはコートを変更しました。再分析してください。","Player or court changed. Scan again."));
    }
    if(guideKey && guideKey!==guide?.key){
      invalidate();
      for(const r of [...signals,...rows])delete r.likelyMine;
      guideKey=null;
      if(filter==="likely")filter="all";
      state(txt("選手設定が変わりました。再分析してください。","Player settings changed. Scan again."));
      render();
    }
  }
  refreshGuide();
  const cancel=()=>{task?.abort();zoom?.stop()};
  s.abort.signal.addEventListener("abort",cancel,{once:true});
  buttons();
  host.onclick=async e=>{
    const action=e.target.closest("[data-net]")?.dataset.net;
    if(!action)return;
    if(action==="cancel")return cancel();
    if(task)return;
    const player=s.player;
    if(action==="setup"){
      const settings=s.room.querySelector(".rally-settings");
      if(settings){
        s.chooseMode("rallies");settings.open=true;
        settings.scrollIntoView({block:"center"});
      }
      return;
    }
    if(["reset","frame"].includes(action)){zoom?.clear();zoomKey=null}
    if(action==="frame"){
      if(!player.videoWidth || player.seeking)return state(txt("読み込み中です","Wait for the frame to load."));
      stop();player.pause();
      canvas=document.createElement("canvas");
      canvas.width=line.width=1280;canvas.height=line.height=720;
      canvas.getContext("2d").drawImage(player,0,0,1280,720);
      line.hidden=false;points=[];paint();return;
    }
    if(action==="reset"){points=[];if(canvas){line.hidden=false;paint()}return}
    if(action==="zoom"){
      const guide=netGuide(s.record),geo=netGeometry(...points);
      if(!guide || !s.file || !s.duration || !["left","right"].includes(hand()))
        return state(txt("シングルスの利き手・選手とコートを設定してください。","Set your hand, player and court in singles first."));
      if(!geo)return state(txt("映像を止め、このコマを使い、白帯の両端をタップしてください。","Pause, capture a frame and tap both ends of the net tape."));
      if(s.matchTask || s.forehandTask)return state(txt("先に他の分析を停止してください","Pause the other scan first."));
      zoom??=mountZoomReview(s,q(".zoom-results"),jump);
      zoom.clear();zoomKey=null;
      stop();player.pause();
      const job=task=s.forehandTask=new AbortController();
      const stages={audio:txt("音声","Listening"),tape:txt("ネットと選手の動き","Following players and net movement"),follow:txt("追跡映像で再確認","Checking tracked swings"),
        track:txt("両側の選手を追跡","Tracking both ends"),pose:txt("フォームを計測","Measuring poses")};
      buttons();list.hidden=true;line.hidden=true;state(txt("準備中…","Preparing…"));
      try{
        const data=await zoomScan(s.file,s.duration,guide,hand(),geo,job.signal,(phase,n,total)=>{
          if(!job.signal.aborted)state(stages[phase]+" · "+Math.floor(n*100/total)+"%");
        });
        if(job.signal.aborted)return;
        if(guide.key!==netGuide(s.record)?.key)return state(txt("設定が変わりました。再分析してください。","Settings changed. Scan again."));
        zoomKey=guide.key;
        state("");zoom.show(data,guide.pick);
      }catch{
        if(!job.signal.aborted)state(txt("分析できませんでした。動画とネットの位置をご確認ください。","Couldn’t scan. Check video support and tape markings."));
      }finally{
        if(job.signal.aborted)state(txt("中止しました","Cancelled"));
        if(s.forehandTask===job)s.forehandTask=null;
        task=null;buttons();list.hidden=false;
      }
      return;
    }
    if(action==="start"){
      const geo=netGeometry(...points);
      if(!geo || !s.file || !s.duration || s.record.rallyFormat==="doubles")
        return state(txt("シングルスの動画を選んでください","Select a singles recording."));
      if(!["left","right"].includes(hand()))return state(txt("利き手を選んでください","Select your racket hand."));
      if(s.forehandTask || s.matchTask)return state(txt("他の分析を停止してください","Pause the other scan first."));
      if(rows.some(r=>r.review) && !confirm(txt("今回の確認を消して再分析しますか？","Rescan and clear these reviews?")))return;
      invalidate();stop();player.pause();
      task=new AbortController();s.forehandTask=task;
      const signal=task.signal;
      buttons();list.hidden=true;
      state(txt("準備中…","Preparing…"));
      const report=label=>(n,total)=>{if(!signal.aborted)state(label+" · "+Math.min(100,Math.floor(n*100/total))+"%")};
      try{
        const found=await scanNetTape(s.file,s.duration,geo,signal,report(txt("ネット","Tape")));
        if(signal.aborted)return;
        const guide=netGuide(s.record);
        if(guide){
          const usable=found.filter(o=>o.netAt>1.05 && o.netAt+.65<s.duration);
          state(txt("両側で選手を確認中","Checking both ends"));
          try{
            await trackNetPlayer(s.file,usable,geo,hand(),guide,signal,report(txt("選手","Player")));
            if(guide.key!==netGuide(s.record)?.key)return state(txt("選手設定を変更しました。再分析してください。","Player settings changed. Scan again."));
          }catch{/* Keep timing only on failure. */}
        }else{
          state(txt("スイングを確認中","Checking swings"));
          try{await netSwings(s.file,found,geo,hand(),signal,report(txt("スイング","Swings")))}catch{/* Retain timing without pose. */}
        }
        if(signal.aborted)return;
        guideKey=guide?.key;
        line.hidden=true;signals=found.filter(o=>o.netAt+.65<s.duration);rows=netQueue(signals,shots);filter="top";current=null;
        state(!rows.length?txt("揺れを検出できません。白帯を確認してください。","No clear movement detected. Check the tape selection."):
          guide?txt("自分かも","Likely me")+" · "+rows.filter(o=>o.likelyMine).length+" / "+rows.length:
          rows.some(o=>o.stroke)?txt("確認してください","Ready for review"):txt("時刻のみ。選手と球種を確認してください","Timing only. Check the hitter and stroke."));
        render();
        if(current)jump(current.at);
      }catch{
        state(txt("動画形式や白帯の位置を確認してください。","Could not scan. Check video support and tape position."));
      }finally{
        if(signal.aborted)state(txt("中止しました","Cancelled"));
        if(s.forehandTask===task)s.forehandTask=null;
        task=null;buttons();list.hidden=false;
      }
      return;
    }
    const r=current;
    if(!r)return;
    const at=r.review?.at??r.at;
    if(action==="watch"){
      jump(Math.max(0,r.netAt-2));s.stopMatchClip=Math.min(s.duration,r.netAt+1.2);
      try{await player.play()}catch{jump(at)}
      return;
    }
    if(action==="net" || action==="contact")return jump(action==="net"?r.netAt:at);
    if(action==="next"){
      const items=visible();current=items[(items.indexOf(r)+1)%items.length];render();
      return jump(current.review?.at??current.at);
    }
    if(action==="skip" || action==="undo"){
      invalidate();
      state("");
      r.review=action==="skip"?{skip:true}:null;
      render();if(current && current!==r)jump(current.at);
      return;
    }
    if(action==="suggest" && r.review?.stroke){
      const reply=leads(r.review.stroke,r.review.at);
      if(reply)jump(reply.at);return;
    }
    if(!player.paused || player.seeking)return state(txt("打点で一時停止してください。","Pause at contact first."));
    if(action==="compare" && r.review?.stroke){
      if(s.forehandTask || Math.abs(player.currentTime-at)<1.8)
        return state(txt("別の成功した球を選んでください","Choose a different in-play shot."));
      r.review.replyAt=player.currentTime;
      return compare(r.review,player.currentTime,rows);
    }
    const [side,stroke]=action.split("-");
    if(!Object.hasOwn(labels,stroke))return;
    if(r.netAt-player.currentTime<.08 || r.netAt-player.currentTime>1.65)
      return state(txt("打点の目安に戻り、打点を確認してください","Use Hit ≈ and pause just before the net movement."));
    invalidate();
    r.review={stroke,far:side==="far",at:player.currentTime};
    state(txt("確認済み","Confirmed")+" · "+who(r.review)+" · "+pointClock(r.review.at));
    filter="all";render();
  };
  return {rows:()=>rows,open(r){
    host.querySelector("details").open=true;
    if(r && rows.includes(r)){filter="all";current=r;render();jump(r.at)}
  },cancel,refreshGuide,isCurrent(origin,at){
    return origin.replyAt===at && rows.some(r=>r.review===origin);
  },update(next){
    invalidate();
    // Keep explicit review decisions, including skipped leads, across the
    // independent close-camera and tape passes.
    const saved=rows.filter(r=>r.review);
    shots=next;
    rows=netQueue(signals,shots);
    for(const old of saved){
      const hit=rows.find(o=>Math.abs(o.netAt-old.netAt)<.4 && !o.review);
      if(hit)hit.review=old.review;
      else rows.push(old);
    }
    current=null;filter="top";
    if(rows.length)host.querySelector("details").open=true;
    render();
  },dispose(){zoom?.dispose();cancel();s.abort.signal.removeEventListener("abort",cancel)},busy:()=>!!task,hasReviews:()=>rows.some(r=>r.review)};
}
