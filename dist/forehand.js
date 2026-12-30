"use strict";

// All measurements are projections in a single camera view. No name, kit,
// absolute joint angle, outcome prediction or reference athlete is used.
function forehandPose(people, aspect, hand) {
  const good = p => p && p.visibility >= .6 && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
  const candidates = [];
  for (const p of people) {
    if (![11,12,23,24].every(i => good(p[i]))) continue;
    const mid = i => ({x:(p[i].x+p[i+1].x)/2,y:(p[i].y+p[i+1].y)/2});
    const hip=mid(23), shoulder=mid(11), size=hip.y-shoulder.y;
    if (size < .08 || size > .55) continue;
    const pos = i => good(p[i]) ? {x:p[i].x,y:p[i].y} : null;
    const head=good(p[7]) && good(p[8]) ? mid(7) : null;
    const wrist=hand==="left" ? pos(15) : hand==="right" ? pos(16) : null;
    const width=Math.abs(p[11].x-p[12].x)*aspect/size;
    candidates.push({size,hip,shoulder,width,head,wrist,
      shoulders:[pos(11),pos(12)],hips:[pos(23),pos(24)],feet:[pos(27),pos(28)],knees:[pos(25),pos(26)]});
  }
  candidates.sort((a,b)=>b.size-a.size);
  if (!candidates.length || candidates[1]?.size > .58*candidates[0].size) return null;
  return candidates[0];
}

function forehandSummary(frames, aspect) {
  // Offset 0 is the player's contact mark. Sample indices are 1/15 s apart.
  const sample = i => frames[i]?.pose;
  const at = sample(0);
  const range = (a,b) => Array.from({length:b-a+1},(_,j)=>sample(a+j));
  if (!at || at.size<.105 || range(-12,3).filter(Boolean).length<12) return null;
  let last;
  for (const p of range(-12,3)) {
    if (!p) continue;
    if (p.size/at.size<.57 || p.size/at.size>1.6 ||
        (last && Math.hypot((last.hip.x-p.hip.x)*aspect,last.hip.y-p.hip.y)>at.size*.8)) return null;
    last=p;
  }
  const scale = range(-3,2).filter(Boolean).map(p=>p.size).sort((a,b)=>a-b)[2];
  if (!scale) return null;
  const extent = list => Math.max(...list)-Math.min(...list);
  const pct = n => Math.round(100*n/scale);
  // Two consecutive frames, relative to the player's own shoulder span.
  // The side-on view can be ambiguous. Show timing only for a clear change.
  let narrow=null;
  const broad=Math.max(...range(-1,2).map(p=>p?.width||0));
  for(let i=-12; i< -2; i++){
    const pair=range(i,i+1);
    if (broad>=.44 && pair.every(p=>p && p.width < broad*.67)) {
      narrow=Math.round(-i*1000/15);
      break;
    }
  }
  const impact=range(-2,2), setup=range(-8,-4), low=range(-3,-1);
  const head=impact.every(p=>p?.head)
    ? pct(extent(impact.map(p=>(p.head.x-p.hip.x)*aspect))) : null;
  const feet=setup.every(p=>p?.feet.every(Boolean))
    ? pct(aspect*Math.max(...[Math.min,Math.max].map(fn=>
        extent(setup.map(p=>fn(...p.feet.map(f=>f.x))))))) : null;
  const drop=low.every(p=>p?.wrist)
    ? pct(Math.max(...low.map(p=>p.wrist.y-p.hip.y))) : null;
  // Median projected angle of the more bent leg, before the hit. Require
  // both ankles and knees so an occluded leg cannot switch the comparison.
  const flex=low.map(p=>{
    if(!p || !p.feet.every(Boolean) || !p.knees.every(Boolean))return null;
    return Math.min(...p.knees.map((k,i)=>{
      const axis=v=>Math.atan2(v.y-k.y,(v.x-k.x)*aspect);
      return Math.acos(Math.cos(axis(p.hips[i])-axis(p.feet[i])))*180/Math.PI;
    }));
  }).filter(Number.isFinite).sort((a,b)=>a-b);
  const knee=flex.length===3 ? Math.round(flex[1]) : null;
  return {narrow,head,feet,drop,knee,scale};
}

function forehandAdvice(a,b,outcome) {
  const comparable=a && b && Math.max(a.scale,b.scale)/Math.min(a.scale,b.scale)<1.38;
  if(!comparable) return "unclear";
  // Differences select a replay prompt, never a form grade. The margins are
  // conservative display heuristics, not validated biomechanics cutoffs.
  const has = key => Number.isFinite(a[key]) && Number.isFinite(b[key]);
  if(!["drop","feet","narrow","head","knee"].some(has))return "unclear";
  if(has("knee") && b.knee-a.knee>=25)return "legs";
  if(outcome==="net" && has("drop") && a.drop-b.drop>=18) return "lift";
  if(has("feet") && b.feet-a.feet>=24) return "feet";
  if(has("narrow") && a.narrow-b.narrow>=190) return "turn";
  if(has("head") && b.head-a.head>=18) return "head";
  const limits={drop:18,feet:24,narrow:190,head:18,knee:25};
  if(Object.keys(limits).some(key=>has(key) && Math.abs(a[key]-b[key])>=limits[key]))return "different";
  return "similar";
}

function turnEvidence(sets,earlier,later){
  // The paired viewer uses steps of 1/30 s. Shoulder samples are 1/15 s.
  let focus=null,largest=0;
  for(let i=-Math.round(earlier*15/1000);i< -Math.round(later*15/1000);i++){
    const diff=sets[1][i*2]?.pose?.width-sets[0][i*2]?.pose?.width;
    if(diff>largest){focus=i*2;largest=diff}
  }
  return focus;
}

function forehandFeedback(a,b,outcome) {
  const cue=forehandAdvice(a,b,outcome);
  const copy={
    unclear:[txt("同じ距離で一人の全身が映る場面を選んでください。","Choose two clear views of one foreground player at a similar distance."),
      txt("映像を並べて確認できます。自動比較には情報が足りません。","Use the replays for a visual check. Too little evidence for automatic feedback.")],
    legs:[txt("ミスでは打点直前の膝が伸びて見えました。","Your knees looked straighter just before the miss."),
      txt("同じ高さの球を10球。足を細かく調整して、早く立ち上がっていないか比べましょう。","Try 10 balls at the same height. Adjust with small steps and check whether you rise early on the misses.")],
    lift:[txt("ネットした時は、打つ前の手首が腰に対して高めでした。","Before the net miss your hitting wrist stayed higher relative to your hips."),
      txt("同じ高さの球を10球。ラケットをボールの下から上へ振り抜き、ネットの上に余裕を作れた回数を数えましょう。","Try 10 similar feeds. Swing from below the ball up and through it. Count how many clear the net comfortably and land in.")],
    feet:[txt("ミスした球では、準備中の足の横移動が大きめでした。","Your feet travelled farther sideways during setup on the miss."),
      txt("同じ方向に10球。早めに動き、小さな調整歩で打つスペースを作りましょう。","Try 10 feeds to the same side. Start moving earlier and use small adjustment steps to make room for the swing.")],
    turn:[txt("ミスした球では、肩幅が狭く見えるタイミングが遅めでした。","Your shoulders appeared to turn sideways later on the miss."),
      txt("同じ速さの球を10球。方向が分かったら腰と肩を一緒に回し、バウンド時の準備を比較しましょう。","Try 10 similar feeds. Turn hips and shoulders together as you read the incoming ball. Compare your position at the bounce.")],
    head:[txt("ミスした球では、腰に対して頭がより横に動きました。","Your head moved farther sideways relative to your hips on the miss."),
      txt("同じ高さの球を10球。打点付近をゆっくり見届け、打った直後の姿勢を比較しましょう。","Try 10 similar feeds. Keep watching the contact area through the hit and compare your balance just after contact.")],
    different:[txt("計測値に差があります。","The measurements differ."),txt("表と映像で違いを確認してください。どちらが良いかは判断できません。","Check the table and replays. The difference alone does not indicate which movement worked better.")],
    similar:[txt("確認できた範囲で大きな違いは見つかりません。","No clear difference in the checks we could measure."),
      txt("同じ高さと速さの球で再確認。バウンド時の肩と打点を見比べましょう。","Repeat with similar height and pace. Compare the turn at the bounce and the contact point.")],
  };
  const [observation,drill]=copy[cue];
  const rows=[
    ["narrow",txt("肩が横を向く目安 · 打点の何秒前","Sideways shoulders · before hit")],
    ["feet",txt("準備中の足首の横移動","Ankle travel in setup")],
    ["knee",txt("直前の膝角度 · 小さいほど深い","Knee angle · smaller is more bent")],
    ["head",txt("腰に対する頭の横移動","Head drift relative to hips")],
    ["drop",txt("直前の手首 · 腰より下が＋","Wrist before hit · + below hips")],
  ];
  const value=(p,key)=>p?.[key]==null ? "—" : key==="knee" ? p.knee+"°" : key==="narrow" ?
    (p.narrow>=800?"≥":"")+(p.narrow/1000).toFixed(2)+" s" : (key==="drop" && p.drop>0?"+":"")+p[key]+"%";
  return `<div class="fh-note" data-cue="${cue}"><strong>${observation}</strong><p>${drill}</p>
    ${["unclear","similar","different"].includes(cue)?"":progressButton("save-drill",txt("練習テーマに保存","Save practice focus"),drill)}</div>
    ${cue!=="unclear"?`<table><thead><tr><th>${txt("映像上の推定","Video estimate")}</th><th>${txt("成功","In")}</th><th>${txt("ミス","Miss")}</th></tr></thead>
    <tbody>${rows.map(([k,name])=>`<tr><th>${name}</th><td>${value(a,k)}</td><td>${value(b,k)}</td></tr>`).join("")}</tbody></table>
    ${meta(txt("％は画面上の胴の長さに対する割合。— は測定不可。肩幅が狭くなる最初の区間、打点前0.53～0.27秒の足首、前後0.13秒の頭、直前0.2秒の手首と曲がりの大きい方の膝を比較。","% of projected torso length. A dash means unclear. First sustained shoulder narrowing, ankle travel 0.53–0.27 s before contact, head drift ±0.13 s and the lower wrist position and more bent knee over the preceding 0.2 s."))}`:""}
    ${meta(txt("球の高さや移動量でも変わります。体重配分・視線・ラケット面やミスの原因は断定できません。","Compare similar feeds. Ball height and movement matter. Video cannot establish foot pressure, gaze, racket angle or the cause of a miss."))}`;
}

// Keep each signal independent, so poor landmark coverage still leaves
// a synchronized visual comparison and user-observed event timings.
function forehandMark(shot, key, at) {
  if(!Number.isFinite(at) || at<0 || !Number.isFinite(shot.at)) return null;
  const order=["reply","move","bounce","back","finish"];
  if(!order.includes(key)) return null;
  const dt=at-shot.at;
  if(key==="finish" ? dt<=0 || dt>2 : dt>=0 || dt< -4) return null;
  const next={...shot,[key]:at};
  if(next.reply>=next.bounce || next.reply>=next.back) return null;
  return next;
}

function mountForehands(s) {
  const root=s.room.querySelector("#forehand-box");
  if(!root) return;
  const $f=q=>root.querySelector(q), button=(key,label,cls="btn small")=>
    `<button type="button" data-fh="${key}" class="${cls}">${label}</button>`;
  const names={inside:txt("成功","In play"),net:txt("ネット","Net"),out:txt("アウト","Out")};
  const events=[
    ["reply",txt("相手の打点","Opponent hit")],["move",txt("動き始め","First move")],
    ["bounce",txt("バウンド","Bounce")],["back",txt("テイクバック完了","Backswing ends")],
    ["finish",txt("振り終わり","Finish")],
  ];
  // Use only the saved focus for this recording, never the player's typed question.
  const focus=qs().get("from")==="improve" && qs().get("panel")==="forehand"
    ? readPractice().improveFocus?.[s.record.id] : null;
  if (["forehand","backhand","serve","strength","overview"].includes(focus) &&
      !["rally","serve"].includes(s.record.coach?.mode)) s.improveFocus=focus;
  let stroke=(s.improveFocus || s.record.coach?.focus)==="backhand"?"backhand":"forehand";
  const pairs={forehand:s.record.forehands || {},backhand:s.record.backhands || {}};
  let pair=pairs[stroke];
  function savePair(){
    s.record.forehands=pairs.forehand;
    s.record.backhands=pairs.backhand;
    persist();
  }
  let hand=s.record.rallyHand || pairs.forehand.hand || pairs.backhand.hand || s.record.racketHand || "unknown";
  let viewer=null, task=null, timer=0;
  function stop() {
    clearInterval(timer);timer=0;
    if(task){task.abort();task=null;resetButtons();message("")}
    if($f('[data-fh=play]')) $f('[data-fh=play]').textContent=txt("スロー再生","Play ¼×");
  }
  let batch,scan,netBox,netReview,netComparison=false,coachComparison=false;
  const coach=document.createElement("section");
  function clearCoach(){
    if(!coachComparison)return;
    coachComparison=false;stop();viewer=null;
    $f(".fh-result").replaceChildren();message("");
  }
  s.setCoachHand=next=>{
    if(next===hand)return true;
    if(netReview.busy() || s.forehandTask)return false;
    if((scan.hasReviews() || netReview.hasReviews()) && !confirm(txt("利き手を変えると今回の修正は消えます。続けますか？","Change hands and clear this review?")))return false;
    const open=netBox.querySelector("details").open;
    scan.dispose();batch=null;netReview.dispose();netBox=null;s.resetCoach?.();
    s.record.rallyHand=hand=pairs.forehand.hand=pairs.backhand.hand=next;
    const rally=s.room.querySelector(".rally-hand");
    if(rally)rally.value=next;
    savePair();render();netBox.querySelector("details").open=open;
    return true;
  };
  function invalidateNetComparison(){
    if(!netComparison)return;
    netComparison=false;
    stop();
    viewer=null;
    $f(".fh-result").replaceChildren();
    message("");
  }
  s.resetStrokeFormat=()=>{
    stop();s.resetCoach?.();scan.dispose();netReview.dispose();batch=netBox=null;render();
  };
  s.stopForehands=()=>{s.cancelCoach?.();stop();scan?.cancel();netReview?.cancel()};
  s.abort.signal.addEventListener("abort",()=>{stop();viewer=null},{once:true});
  function jump(at){
    stop();
    s.stopMatchClip=null;
    s.player.pause();
    s.player.currentTime=Math.max(0,Math.min(at,s.duration-.01));
  }
  const message=t=>{$f(".fh-message").textContent=t};
  const stamp=()=>{$f(".fh-time").textContent=pointClock(s.player.currentTime)};
  function optionsForShots() {
    const list=[];
    for(const t of s.record.tags) if(t.stroke===stroke && (t.side||"player")==="player")
      list.push([t.at,txt("確認済み","Tagged")]);
    for(const t of s.match?.items||[]) if(t.kind==="shot" && inferredStroke(t,hand)===stroke)
      list.push([t.strokeCall.at??t.moment??t.at,txt("候補 · 選手を確認","Possible · check player")]);
    const times=(s.match?.sound?.runs||[]).flatMap(r=>r.hits||[])
      .filter(Number.isFinite).sort((a,b)=>Math.abs(a-s.player.currentTime)-Math.abs(b-s.player.currentTime))
      .slice(0,16).sort((a,b)=>a-b);
    for(const t of times) list.push([t,txt("付近の音 · 打者不明","Nearby sound · hitter unknown")]);
    const sel=$f(".fh-pick");
    sel.hidden=!list.length;
    sel.innerHTML=options([["",txt("打点の候補へ移動","Jump to a possible hit")],...list.filter(([t])=>Number.isFinite(t)).map(([t,name])=>[String(t),name+" · "+pointClock(t)])],"");
  }
  const guide=[
    [-12,txt("反応","Reaction"),txt("相手の打点と最初の動きを記録。予測で早く動いていないか確認。","Mark the opponent hit and first move. Check for anticipation.")],
    [-9,txt("ターン","Unit turn"),txt("腕だけが先行していませんか。腰と肩の向きをバウンド時に確認。","At the bounce, check whether hips and shoulders have begun turning together or the arm leads alone.")],
    [-6,txt("足","Feet"),txt("スタンスと足の位置を確認。無理に前足へ乗らず、打つ空間を作りましょう。","Look for adjustment steps and space to hit. Compare the same stance and direction.")],
    [-3,txt("引き","Backswing"),txt("最後にラケットが後ろに動く位置を記録。前に振る時間を比較。","Mark the last frame of the takeback. Compare time left for the forward swing.")],
    [0,txt("打点","Contact"),txt("体とボールの間隔、頭の位置を確認。前後の打点は横から確認。","Check spacing to the ball and the head over the hips. Use a side view for contact depth.")],
    [6,txt("振り抜き","Finish"),txt("振り抜きから次の一歩まで、無理なく動けていますか。","Watch the follow-through into the first recovery step. Can you move either way?")],
  ];
  function render() {
    stop();viewer=null;netComparison=coachComparison=false;
    const back=stroke==="backhand";
    root.innerHTML=`<h2>${back?txt("バックハンドコーチ","Backhand coach"):txt("フォアハンドコーチ","Forehand coach")}</h2>
      <label>${txt("ショット","Stroke")}<select class="fh-stroke">${options([["forehand",txt("フォアハンド","Forehand")],["backhand",txt("バックハンド","Backhand")]],stroke)}</select></label>
      ${back?meta(txt("利き手はフォアと同じです。片手と両手、スライスとドライブを分けて比較しましょう。隠れた手首は測定できません。","Keep your usual racket hand. Compare the same grip and shot type. Exclude slices when reviewing drives. A hidden wrist stays unmeasured.")):""}
      ${meta(txt("コートチェンジがある場合は「ネットミスを探す」。ずっと手前なら「全体を分析」で両方の球種と成功候補を確認できます。端末内のみ。スタッツには入りません。","Changing ends? Use Find net misses. If you stay near, use Scan recording for both strokes and reply suggestions. Private to this device. No effect on stats."))}
      <div class="fh-head"><label>${txt("利き手","Hitting hand")}<select class="fh-hand">${options(handChoices(),hand)}</select></label>
      <select class="fh-pick" aria-label="${txt("打点の候補","Possible hits")}"></select></div>
      <div class="actions">${button("prev","−0.03 s")}<b class="fh-time"></b>${button("next","+0.03 s")}</div>
      <div class="actions">${Object.entries(names).map(([k,n])=>button(k,txt("自分 · ","Mine · ")+n)).join("")}</div>
      ${["inside","miss"].map(k=>{
        const shot=pair[k];
        return shot?`<div class="fh-row">${button("jump-"+k,names[shot.result]+" · "+pointClock(shot.at),"link")}
        ${button("remove-"+k,txt("削除","Remove"),"link")}</div>`:meta(k==="inside"?txt("成功した球を選択","Mark an in-play shot"):txt("ネットかアウトを選択","Mark a net or out ball"));
      }).join("")}
      <p class="fh-message" role="status"></p>
      ${pair.inside && pair.miss?`<div class="actions">${button("compare",txt("並べてAI分析","Compare & analyze"),"btn primary")}${button("cancel",txt("中止","Cancel"),"link")}</div>
      <small>${txt("初回は姿勢モデルを取得。映像は端末内で処理します。","Downloads the pose model on first use. Video stays on this device.")}</small>`:""}
      <div class="fh-result"></div><div class="fh-events"></div>`;
    if(!batch){
      batch=document.createElement("div");
      scan=mountForehandScan(s,batch,hand,jump,stop,stroke,rows=>netReview.update(rows));
    }
    if(!netBox){
      netBox=document.createElement("div");
      netBox.className="fh-scan";
      netReview=mountNetReview(s,netBox,jump,stop,()=>hand,(miss,at,rows)=>{
        switchStroke(miss.stroke);
        return compare({origin:miss,inside:{at,result:"inside"},miss:{at:miss.at,result:"net"},far:miss.far,
          flight:miss.far?null:scan.flight(miss.stroke,at,miss.at,rows)});
      },(key,t)=>scan.reply(key,t),invalidateNetComparison);
    }
    $f(".fh-head").after(netBox,batch);
    root.prepend(coach);
    if(!s.refreshCoach)mountVideoCoach(s,coach,jump,switchStroke,compare,()=>({
      hand,busy:!!task,groups:scan.groups(),net:netReview.rows(),scanTarget:batch,netTarget:netBox,open:netReview.open
    }),clearCoach);
    else s.refreshCoach();
    stamp();optionsForShots();drawEvents();
    $f(".fh-stroke").onchange=e=>{switchStroke(e.target.value);s.coachFocus(stroke)};
    $f(".fh-hand").onchange=e=>{
      if(!s.setCoachHand(e.target.value))e.target.value=hand;
      else if(s.match)drawMatchQueue(s);
    };
    $f(".fh-pick").onchange=e=>{if(e.target.value!=="") jump(+e.target.value)};
    if($f("[data-fh=cancel]"))$f("[data-fh=cancel]").hidden=true;
  }
  function drawEvents(open=false,slot="inside"){
    const fmt=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?Math.round((a-b)*1000)+" ms":"—";
    const available=["inside","miss"].filter(k=>pair[k]);
    if(!available.length)return;
    if(!pair[slot])slot=available[0];
    const event=pair[slot];
    $f(".fh-events").innerHTML=`<details ${open?"open":""}><summary>${txt("反応・バウンド・引き・振り抜きの時間を測る","Time reaction, bounce, backswing & finish")}</summary>
      ${meta(txt("上の元映像で各瞬間に一時停止し、ボタンで記録。見えなければ空欄に。","Pause the original video above at each event and tap to mark it. Leave unseen events blank."))}
      <select class="fh-slot" aria-label="${txt("対象","Shot")}">${options(available.map(k=>[k,names[pair[k].result]+" · "+pointClock(pair[k].at)]),slot)}</select>
      ${events.map(([id,name])=>`<div class="fh-row">${button("mark-"+id,name)}${Number.isFinite(event[id])?button("clear-"+id,pointClock(event[id])+" ×","link"):"—"}</div>`).join("")}
      <table><thead><tr><th>ms</th>${available.map(k=>"<th>"+names[pair[k].result]+"</th>").join("")}</tr></thead><tbody>
      ${[["move","reply",txt("相手の打点→動き","Opponent → move")],["at","bounce",txt("バウンド→打点","Bounce → hit")],["at","back",txt("引き終わり→打点","Takeback → hit")],["finish","at",txt("打点→振り終わり","Hit → finish")]].map(([a,b,label])=>"<tr><th>"+label+"</th>"+available.map(k=>"<td>"+fmt(pair[k][a],pair[k][b])+"</td>").join("")+"</tr>").join("")}</tbody></table>
      ${meta(txt("手動計測です。マイナスは相手が打つ前に動いた場合です。","Manual timing. A negative interval means movement began before the opponent hit."))}</details>`;
    $f(".fh-slot").onchange=e=>{drawEvents(true,e.target.value);jump(pair[e.target.value].at)};
  }
  function switchStroke(which){
    if(which===stroke || !["forehand","backhand"].includes(which))return;
    stroke=which;pair=pairs[which];scan.select(which);render();
  }
  s.openForehands=(at,which)=>{netReview.refreshGuide();switchStroke(which);if(which)s.coachFocus(which);else s.refreshCoach();optionsForShots();if(Number.isFinite(at))jump(at)};
  s.player.addEventListener("timeupdate",stamp);
  s.player.addEventListener("seeked",()=>{stamp();if(s.modeKey==="forehand")optionsForShots()});
  render();

  async function compare(selected=pair){
    stop();
    if(s.record.rallyFormat==="doubles")selected={...selected,far:true,coach:true};
    const controller=new AbortController(),signal=controller.signal;
    task=controller;
    netComparison=!!selected.origin;
    coachComparison=!!selected.coach;
    const obsolete=()=>signal.aborted || task!==controller ||
      (selected.origin && !netReview.isCurrent(selected.origin,selected.inside.at));
    s.player.pause();
    viewer=null;
    const target=$f(".fh-result");
    target.replaceChildren();
    if($f("[data-fh=compare]")){
      $f("[data-fh=compare]").disabled=true;
      $f("[data-fh=cancel]").hidden=false;
    }else target.innerHTML=button("cancel",txt("中止","Cancel"),"link");
    let model;
    try{
      message(txt("姿勢モデルを準備中…","Preparing pose model…"));
      // Playback remains available when a first-time model download stalls.
      let timeout;
      try{
        model=selected.far?null:await Promise.race([getPoseModel(),new Promise(resolve=>{
          timeout=setTimeout(resolve,12000);
          signal.addEventListener("abort",()=>resolve(),{once:true});
        })]);
      }catch{poseModelPromise=null}
      finally{clearTimeout(timeout)}
      if(obsolete())return;
      const sets=[{},{}];
      const shots=[selected.inside,selected.miss];
      const aspect=s.player.videoWidth/s.player.videoHeight;
      // Sample both clips on one shared time axis. The original remains
      // available for manually checking frames and refining either mark.
      const start=Math.max(-24,Math.ceil(-30*Math.min(...shots.map(p=>p.at))));
      const end=Math.min(24,Math.floor(30*(s.duration-Math.max(...shots.map(p=>p.at))-.01)));
      if(!Number.isFinite(aspect) || aspect<=0 || start>0 || end<0)throw Error("bad frame");
      const w=Math.round(Math.min(544,544*aspect)),h=Math.round(w/aspect);
      await usingMatchDecoder(s,signal,async(video,seek)=>{
        for(let k=0;k<2;k++)for(let n=start;n<=end;n++){
          await seek(shots[k].at+n/30);
          if(obsolete())return;
          const frame=document.createElement("canvas");
          frame.width=w;frame.height=h;
          frame.getContext("2d").drawImage(video,0,0,w,h);
          sets[k][n]={frame};
          if(model && n%2===0 && n<=6){
            try{sets[k][n].pose=forehandPose(model.detect(video).landmarks,aspect,hand)}
            catch{model=null}
          }
          if(n%3===0)message(txt("比較映像を準備中","Preparing comparison")+" · "+(k+1)+"/2 · "+(n-start+1)+"/"+(end-start+1));
        }
      });
      if(obsolete())return;
      const summaries=sets.map(set=>forehandSummary(Object.fromEntries(
        Object.entries(set).filter(([n])=>n%2===0).map(([n,p])=>[n/2,p])),aspect));
      selected.measured?.(summaries);
      const phases=selected.serve?[
        [-10,txt("トス","Toss"),txt("ボールと頭の位置関係を確認。","Compare where the ball rises relative to your head.")],
        [0,txt("打点","Contact"),txt("同じコースのサーブで打点を確認。","Check the contact position for the same target.")],
        [7,txt("着地","Landing"),txt("着地後のバランスを比べましょう。","Compare your balance on landing.")]
      ]:guide;
      viewer={sets,start,end,w,h,n:0,shots,phases};
      message(selected.far&&selected.coach?txt("映像のみ","Visual comparison only."):selected.far?txt("奥の選手は映像のみ。手前の相手の姿勢は使いません。","Far end replay only. Foreground opponent measurements are disabled."):model?"":txt("モデルを使えません。映像と手動計測で確認できます。","Pose model unavailable. Replays and manual timing still work."));
      target.innerHTML=`<div class="fh-pair">${shots.map(shot=>`<div><strong>${shot.label||names[shot.result]}</strong><canvas width="${w}" height="${h}" aria-label="${shot.label||names[shot.result]}"></canvas><small></small></div>`).join("")}</div>
        <input type="range" min="${start}" max="${end}" value="0" step="1" aria-label="${txt("打点からの時間","Time relative to contact")}">
        <div class="actions">${button("before","−1")}${button("play",txt("スロー再生","Play ¼×"))}${button("after","+1")}<output></output></div>
        <div class="actions">${phases.map(([n,label])=>button("phase"+(n+12),label,"chip")).join("")}</div>
        <p class="fh-guide"></p>
        <label ${selected.far?"hidden":""}><input type="checkbox" checked> ${txt("姿勢の目安を表示","Show body guides")}</label>
        ${meta(txt("1コマは約33ミリ秒。緑は肩・腰・脚、黄色は頭・手首・足首の推定。ガイドは測定できたコマのみ。","Steps are 1/30 s. Green marks shoulders, hips and legs. Yellow marks head, hitting wrist and ankles where visible. Guides appear on sampled frames."))}
        ${selected.flight?meta(selected.flight):""}
        ${selected.far&&selected.coach?"":selected.far?meta(txt("奥の打者とネットを見比べましょう。","Watch the far hitter and the net in both replays.")):forehandFeedback(...summaries,selected.miss.result)}
        ${selected.serve?"":stroke==="backhand"?meta(txt("同じバック同士で、バウンド時の肩と打点後のバランスを確認。","Compare similar backhands. Watch the shoulders at the bounce and your balance after contact.")):`<details><summary>${txt("プロの例で確認","Compare with a pro")}</summary>
        <p>${txt("フェデラーの準備で、両手と肩が一緒に動き始める場面を確認。自分の映像を「ターン」で止めて比較してください。スタンスやグリップは人それぞれです。","Pause at Unit turn. In Federer’s demonstration, watch how both hands travel with his shoulders before the arms separate. Compare the sequence, allowing for your own stance and grip.")}</p>
        <a href="https://www.onlinetennisinstruction.com/roger-federer-forehand-analysis-part-1/" target="_blank" rel="noopener noreferrer">Federer · Online Tennis Instruction ↗</a>
        <p><a href="https://www.usta.com/en/home/improve/tips-and-instruction/national/improve-your-tennis-game--get-your-forehand-flowing.html" target="_blank" rel="noopener noreferrer">USTA · ${txt("ターンの練習","Unit turn drill")} ↗</a></p></details>`}`;
      $f(".fh-result input[type=range]").oninput=e=>{stop();show(+e.target.value)};
      $f(".fh-result input[type=checkbox]").onchange=()=>show(viewer.n);
      const cue=forehandAdvice(...summaries,selected.miss.result);
      const focus={feet:-12,turn:cue==="turn"?turnEvidence(sets,summaries[0].narrow,summaries[1].narrow):null,legs:-4,lift:-4,head:0}[cue];
      if(focus!=null) {
        viewer.focus=focus;
        if(cue==="turn")viewer.turn=focus;
        $f(".fh-note").insertAdjacentHTML("beforeend"," "+button("focus",txt("注目のコマへ","Show key frame")));
      }
      show(focus??0);
      target.scrollIntoView({block:"start",behavior:"instant"});
    }catch{
      if(!obsolete())message(txt("映像を読み込めません。別の打点かMP4でお試しください。","Couldn’t read the frames. Try different marks or an MP4."));
    }finally{
      if(task===controller){task=null;resetButtons()}
    }
  }
  function resetButtons(){
    if($f("[data-fh=compare]")){
      $f("[data-fh=compare]").disabled=false;
      $f("[data-fh=cancel]").hidden=true;
    }
  }
  function show(n){
    const {sets,start,end,w,h}=viewer;
    n=viewer.n=Math.max(start,Math.min(n,end));
    const overlay=$f(".fh-result input[type=checkbox]").checked;
    $f(".fh-result input[type=range]").value=n;
    $f("output").textContent=(n>0?"+":"")+Math.round(n*1000/30)+" ms";
    const [idx,label,hint]=viewer.phases.reduce((a,b)=>Math.abs(n-2*b[0])<Math.abs(n-2*a[0])?b:a);
    $f(".fh-guide").textContent=label+" · "+hint;
    for(const el of root.querySelectorAll('[data-fh^="phase"]'))el.setAttribute("aria-pressed",el.dataset.fh==="phase"+(idx+12));
    root.querySelectorAll(".fh-pair canvas").forEach((canvas,k)=>{
      const {frame,pose}=sets[k][n];
      const c=canvas.getContext("2d");
      c.drawImage(frame,0,0);
      canvas.nextElementSibling.textContent=pointClock(viewer.shots[k].at+n/30);
      if(!pose || !overlay)return;
      c.strokeStyle="#52ffd1";c.lineWidth=3;
      for(const [a,b] of [pose.shoulders,pose.hips,[pose.hip,pose.shoulder],
        ...pose.knees.flatMap((k,i)=>[[pose.hips[i],k],[k,pose.feet[i]]])]){
        if(!a||!b) continue;
        c.beginPath();c.moveTo(a.x*w,a.y*h);c.lineTo(b.x*w,b.y*h);c.stroke();
      }
      c.fillStyle="#fff456";c.strokeStyle="#163a35";c.lineWidth=1;
      for(const p of [pose.head,pose.wrist,...pose.feet])if(p){
        c.beginPath();c.arc(p.x*w,p.y*h,5,0,Math.PI*2);c.fill();c.stroke();
      }
    });
  }
  root.onclick=e=>{
    const key=e.target.closest("[data-fh]")?.dataset.fh;
    if(!key)return;
    const at=s.player.currentTime;
    if(!s.duration){message(txt('動画を読み込み中','Loading video'));return}
    if(key==="cancel"){stop();resetButtons();message("");return}
    if(key==="compare"){if(!task && !s.forehandTask)compare();else if(s.forehandTask)message(txt("全体分析の終了をお待ちください。","Wait for the scan or cancel it first."));return}
    if(key==="prev"||key==="next")return jump(at+(key==="prev"?-1:1)/30);
    if(key.startsWith("jump-"))return jump(pair[key.slice(5)].at);
    if(key.startsWith("remove-")){delete pair[key.slice(7)];savePair();render();return}
    if(Object.hasOwn(names,key)||key.startsWith("mark-")){
      if(!s.duration || !s.player.paused || s.player.seeking || at>=s.duration-.01){
        message(txt("元の映像を一時停止してください。","Pause the original video first."));return;
      }
      if(Object.hasOwn(names,key)){
        const slot=key==="inside"?"inside":"miss";
        if(Math.abs(pair[slot==="inside"?"miss":"inside"]?.at-at)<.6){
          message(txt("別の打点を選んでください。","Choose two different contacts."));return;
        }
        pair[slot]={at,result:key};savePair();render();return;
      }
    }
    if(key.startsWith("mark-")||key.startsWith("clear-")){
      const slot=$f(".fh-slot").value,id=key.split("-")[1];
      if(key.startsWith("clear-"))delete pair[slot][id];
      else{
        const next=forehandMark(pair[slot],id,at);
        if(!next){message(txt("打点前4秒以内、振り終わりは打点後2秒以内で順序を確認。","Check event order. Mark within 4 s before contact or 2 s after for the finish."));return}
        pair[slot]=next;
      }
      message("");savePair();drawEvents(true,slot);return;
    }
    if(!viewer)return;
    const playing=!!timer;
    stop();
    if(key==="focus"){
      show(viewer.focus);
      $f(".fh-pair").scrollIntoView({block:"start"});
    }else if(key==="play"&&!playing){
      show(viewer.start);
      $f("[data-fh=play]").textContent=txt("停止","Pause");
      timer=setInterval(()=>{
        if(viewer.n>=viewer.end)stop();
        else show(viewer.n+1);
      },4000/30);
    }else if(key.startsWith("phase"))show(key==="phase3" && viewer.turn!=null?viewer.turn:2*(Number(key.slice(5))-12));
    else if(key==="before"||key==="after")show(viewer.n+(key==="before"?-1:1));
  };
}
