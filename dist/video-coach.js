"use strict";

// Only structured preferences are retained. Free text never enters the
// recording, sharing payloads or model requests.
function coachIntent(text="",mode="auto"){
  const q=text.normalize("NFKC").toLowerCase();
  const rally=/no serv|without serv|just rally|rallies only|rally practice|ラリーだけ|サーブなし|サーブ無し/.test(q);
  const serve=!rally && /serv|double[ -]?fault|サーブ|サービス|ダブルフォルト/.test(q);
  const back=/back[ -]?hand|\bbh\b|バック/.test(q);
  const fore=/fore[ -]?hand|\bfh\b|フォア/.test(q);
  const positive=/doing well|do well|strength|positive|best|good at|worked|得意|強み|良かった|よかった|良いところ|うまく/.test(q);
  const colors={
    black:/\bblack\b|黒|ブラック/,white:/\bwhite\b|白|ホワイト/,
    blue:/\bblue\b|navy|青|ブルー|紺/,red:/\bred\b|赤|レッド/,
    green:/\bgreen\b|緑|グリーン/,yellow:/\byellow\b|黄|イエロー/
  };
  const [top,garment]=q.split(/(shirt|shorts|shoes|シャツ|パンツ|シューズ)/);
  const matches=Object.keys(colors).filter(k=>colors[k].test(top));
  return {mode:mode==="auto"&&rally?"rally":mode,focus:back!==fore?(back?"backhand":"forehand"):
    serve&&mode!=="rally"?"serve":positive?"strength":"overview",positive,
    color:matches.length===1 && !["shorts","shoes","パンツ","シューズ"].includes(garment)?matches[0]:""};
}

function coachCandidate(people,color){
  const matches=people.flatMap(({kit},i)=>{
    if(!kit)return [];
    const [r,g,b]=kit,hi=Math.max(r,g,b),lo=Math.min(r,g,b);
    const match={black:hi<75&&hi-lo<28,white:lo>158&&hi-lo<45,
      blue:b>r+20&&b>g+8,red:r>b+28&&r>g+24,
      green:g>b+18&&g>r+16,yellow:Math.min(r,g)>b+42&&Math.abs(r-g)<53};
    return match[color]===true?[i]:[];
  });
  return matches.length===1?matches[0]:null;
}

function coachModes(){
  return [["auto",txt("おまかせ","Any session")],["match",txt("試合","Match")],
    ["rally",txt("ラリー練習・サーブなし","Rally practice · no serves")],["serve",txt("サーブ練習","Serve practice")]];
}
function coachFields(mode="auto"){
  return `<label class="field">${txt("練習内容","Session")}<select name="coachMode">${options(coachModes(),mode)}</select></label>
    <label class="field">${txt("何を見たいですか？","What should I look for?")}
    <input name="coachQuestion" type="text" autocomplete="off" maxlength="240" placeholder="${txt("黒いシャツ。バックを改善したい","Black shirt. Help with my backhands.")}"></label>
    ${meta(txt("端末内で球種・強み・シャツの色を読み取ります。質問文は保存しません。","Looks for strokes, strengths and shirt colour on this device. Your wording isn’t saved."))}`;
}

function coachPreferences(fd){
  const q=String(fd.get("coachQuestion")||"").trim(),mode=fd.get("coachMode")||"auto";
  if(!q && mode==="auto")return null;
  const prefs=coachIntent(q,mode);
  if(mode==="serve")prefs.focus="serve";
  return prefs;
}

// Keep separate sources of evidence distinct. A generic error tag doesn't
// establish a net miss, and a serve attempt isn't a successful serve.
function coachFacts(record,net,groups,mode){
  const tags=(record.tags||[]).filter(t=>(t.side||"player")==="player" && Number.isFinite(t.at));
  const strokes=["forehand","backhand"].map(key=>{
    const tagged=kind=>tags.filter(t=>t.stroke===key && t.kind===kind);
    const batch=groups[key]||[];
    const misses=net.filter(r=>r.review?.stroke===key).map(r=>r.review);
    for(const r of batch.filter(r=>r.review==="net")){
      if(!net.some(n=>n.review && Math.abs((n.review.at??n.at)-r.at)<.45))
        misses.push({at:r.at,far:false});
    }
    return {key,batch,winners:tagged("winner"),errors:tagged("error"),forced:tagged("forced"),
      inside:batch.filter(r=>r.review==="inside"),out:batch.filter(r=>r.review==="out"),
      misses,leads:net.filter(r=>!r.review && r.likelyMine && r.stroke===key),
      pattern:forehandGroups(batch,"net",true)};
  });
  const serves=mode==="rally"?[]:(record.coachServes||[]).filter(r=>r.practice===(mode==="serve"));
  const faults=mode==="rally"||mode==="serve"?[]:tags.filter(t=>t.kind==="fault");
  return {strokes,serves,faults};
}

function coachCue(pattern,groups=txt("成功 / ネット","in play / net")){
  if(!pattern.cue)return "";
  const row=pattern.stats.find(r=>r.key===pattern.cue);
  const tips={
    narrow:txt("ミスでは肩が横を向くのが遅めです。バウンド時に肩の向きを比べましょう。","Your shoulders appeared to turn later on misses. Compare the turn at the bounce."),
    feet:txt("ミスでは足首の横移動が大きめです。早めに動き、最後の歩幅を小さくしてみましょう。","Your feet moved farther sideways during setup on misses. Try earlier movement and shorter final steps."),
    head:txt("ミスでは頭が腰に対して横に動きました。打点前後のバランスを確認しましょう。","Your head moved more sideways relative to your hips on misses. Check your balance through contact."),
    knee:txt("ミスでは膝が伸びて見えます。同じ高さの球で構えを比べましょう。","Your knees looked straighter before misses. Compare setup on balls at the same height."),
    drop:txt("ミスでは打点前の手首が高めです。同じ高さの球で、振り上げ始める位置を比べましょう。","Your wrist stayed higher before net misses. Compare where you start swinging up on similar feeds.")
  };
  const unit=row.key==="narrow"?txt(" ms（打点前）"," ms before contact"):row.key==="knee"?"°":txt("％（胴の長さ比）","% of projected torso length");
  return tips[row.key]+" "+txt("中央値 ","Medians ")+groups+" · "+row.first+" / "+row.second+unit+
    txt("。計測数 ",". Shots measured ")+row.n+" / "+row.m+
    txt("。因果関係は未確認です。",". The cause is still uncertain.");
}

function coachPattern(row,measured){
  // Never count a replay twice. Only join measurements to the same confirmed contact.
  const collect=(shots,review)=>shots.map(shot=>({
    review,at:shot.at,metrics:measured.get(shot) || row.batch.find(r=>
      Math.abs(shot.at-r.at)<.12 && (review==="inside"?r.review==="inside":["net","out"].includes(r.review)))?.metrics
  }));
  const sorted=[...collect(row.winners,"inside"),...collect(row.errors,"error")].sort((a,b)=>a.at-b.at);
  const unique=sorted.filter((r,i)=>!(r.at-sorted[i-1]?.at<.6 || sorted[i+1]?.at-r.at<.6));
  return forehandGroups(unique,"error",true);
}

async function coachMeasure(s,shots,hand,signal,report){
  let timeout;
  let model;
  try{
    model=await Promise.race([getPoseModel(),new Promise((resolve,reject)=>{
      timeout=setTimeout(()=>reject(Error("pose timeout")),20000);
      signal.addEventListener("abort",()=>resolve(),{once:true});
    })]);
  }finally{clearTimeout(timeout)}
  if(signal.aborted)return;
  const result=new Map();
  await usingMatchDecoder(s,signal,async(video,seek)=>{
    const aspect=video.videoWidth/video.videoHeight;
    for(const shot of shots){
      if(signal.aborted)return;
      const frames={};
      for(let i=-12;i<=3;i++){
        const at=shot.at+i/15;
        if(at<0||at>=video.duration-.04)continue;
        await seek(at);
        if(signal.aborted)return;
        frames[i]={pose:forehandPose(model.detect(video).landmarks,aspect,hand)};
      }
      result.set(shot,forehandSummary(frames,aspect));
      report(result.size);
    }
  });
  if(!signal.aborted)return result;
}

function mountVideoCoach(s,host,jump,switchStroke,compare,read,clear){
  const record=s.record, measured=new Map();
  let filter="",picked="",snapshot="",choices=[],pair,leads=[],lastTag,complete="";
  const practiceShots=[];
  let run;
  s.cancelCoach=()=>run?.abort();
  s.abort.signal.addEventListener("abort",s.cancelCoach,{once:true});
  const names=strokeNames(),tags=tagNames();
  const button=(key,label)=>`<button type="button" class="btn small" data-coach="${key}">${label}</button>`;
  const modes=coachModes();
  const focusNames={overview:txt("全体","Overview"),strength:txt("強み","Strengths"),serve:txt("サーブ","Serve"),...names};
  host.className="video-coach";
  host.innerHTML=`<div class="coach-body"></div>
    <form class="coach-form"><details><summary>${txt("コーチへの質問を変更","Change coaching focus")}</summary>
      ${coachFields(record.coach?.mode)}
      <button type="submit" class="btn small">${txt("反映する","Update focus")}</button></details></form>`;
  const body=host.firstElementChild;
  const form=host.querySelector("form");
  form.onsubmit=e=>{
    e.preventDefault();e.stopPropagation();
    s.cancelCoach();
    const next=coachPreferences(new FormData(form))||coachIntent();
    if(!next.color && !/shirt|シャツ|服/i.test(form.elements.coachQuestion.value))next.color=record.coach?.color||"";
    delete s.improveFocus;
    record.coach=next;
    form.elements.coachQuestion.value="";
    form.querySelector("details").open=false;
    filter=picked="";persist();clear();switchStroke(next.focus);refresh();
  };
  function refresh(){
    if(run && !run.signal.aborted) s.cancelCoach();
    const {groups,net}=read(),prefs=record.coach||coachIntent();
    const {mode,color}=prefs;
    const focus=s.improveFocus || prefs.focus;
    const positive=s.improveFocus ? focus==="strength" : prefs.positive;
    const {strokes,serves,faults}=coachFacts(record,net,groups,mode);
    const practice=mode==="serve",rally=mode==="rally",match=mode==="match";
    for(const shot of practiceShots){
      const r=strokes.find(r=>r.key===shot.key);
      if(!r.batch.some(t=>t.review && Math.abs(t.at-shot.at)<.45) && !r.misses.some(t=>Math.abs(t.at-shot.at)<.45))r[shot.field].push(shot);
    }
    const signature=JSON.stringify(record.tags);
    if(signature!==complete)complete="";
    const canComplete=match && strokes.some(r=>r.winners.length+r.errors.length>0)
      && !record.tags.some(t=>(t.side||"player")==="player" && ["winner","error","forced"].includes(t.kind) && !strokes.some(r=>r.key===t.stroke));
    const serveView=practice || !rally && (picked==="serve" || !picked && (focus==="serve" || faults.length>=2 && focus==="overview" && faults.length>Math.max(...strokes.map(r=>r.errors.length))));
    const fields=rally?[["inside",txt("成功","In play")],["misses",txt("ネット","Net")],["out",txt("アウト","Out")]]:
      [["winners",tags.winner],["errors",tags.error],["forced",tags.forced],["misses",txt("ネット","Net")]];
    const priority=r=>rally?(positive?r.inside.length:r.misses.length+r.out.length+r.inside.length):positive?r.winners.length+r.inside.length:Math.max(r.errors.length,r.misses.length)*10+r.winners.length+r.leads.length;
    const row=strokes.find(r=>r.key===(picked||focus)) || (priority(strokes[1])>priority(strokes[0])?strokes[1]:strokes[0]);
    const key=row.key;
    const which=filter || (rally?(positive&&row.inside.length?"inside":row.misses.length?"misses":row.out.length?"out":"inside"):
      positive && row.winners.length?"winners":row.misses.length && row.misses.length>=row.errors.length?"misses":
      row.errors.length && !rally?"errors":!rally && row.winners.length?"winners":row.out.length?"out":row.inside.length?"inside":"winners");
    const now=JSON.stringify([record.tags,record.rallyHand,record.rallyFormat,net.map(r=>r.review),strokes.map(r=>r.batch.map(t=>[t.at,t.review])),serves,mode]);
    if(now!==snapshot){snapshot=now;clear();s.cancelCoach()}
    const cell=(r,k)=>{
      const active=!serveView && r===row && k===which;
      const count=r[k].length || (complete && k!=="misses" && match ? 0:"—");
      return `<button type="button" data-coach="pick-${r.key}-${k}" aria-pressed="${active}" aria-label="${names[r.key]} · ${fields.find(f=>f[0]===k)[1]} · ${count==="—"?txt("未記録","unrecorded"):count}">${count}</button>`;
    };
    const table=`<div class="coach-table"><span></span><strong>${names.forehand}</strong><strong>${names.backhand}</strong>
      ${fields.map(([k,n])=>`<span>${n}</span>${strokes.map(r=>cell(r,k)).join("")}`).join("")}</div>`;
    const heading=`<div class="coach-score"><small>${modes.find(m=>m[0]===mode)?.[1]} · ${focusNames[focus]}</small>
      <h2>${txt("自分のプレーを振り返る","Your game in focus")}</h2>
      ${practice?"":table}
      ${canComplete?`<label><input type="checkbox" class="coach-complete" ${complete?"checked":""}> ${txt("両球種のウィナーとエラーを全て記録した","I logged every winner and error for both strokes")}</label>`:""}
      ${!rally&&(match||serveView||faults.length)?button("serve",practice?txt("サーブ練習","Serve practice"):tags.fault+" · "+(faults.length||"—")):""}
      <small>${txt("自分で確認した分のみ。— は未記録。ネットは別集計で、エラーと重なることがあります。","Only your confirmed shots. A dash means unrecorded. Net misses can overlap errors.")}</small></div>`;
    const mySetup=color && s.match && !record.courtView && !record.rallyPicks?.length && record.rallyFormat!=="doubles"
      ?`<p>${txt("シャツの色は目印です。動画で自分を選んでください。","Shirt colour is a clue. Confirm yourself on the video.")} ${button("rallies",txt("自分を選ぶ","Pick me"))}</p>`:"";
    const save=button("stats",txt("スタッツを開く","Open Stats"));
    const mine=kind=>button("save-"+kind,tags[kind]);
    const undo=record.tags.includes(lastTag)?button("undo-tag",txt("直前の記録を戻す","Undo last tag")):"";
    const choosePair=(first,second,a,b)=>`<div class="coach-picks">${[[first,"a",a],[second,"b",b]].map(([list,k,n])=>
      `<label>${n}<select class="coach-${k}">${options(list.map((r,i)=>[String(i),pointClock(r.at)]),"0")}</select></label>`).join("")}</div>`;
    const compareBtn=button("compare",txt("2球をコマ送りで比較","Compare frame by frame"));
    if(serveView){
      const good=serves.filter(t=>t.inside),miss=practice?serves.filter(t=>!t.inside):faults;
      choices=[...miss,...good];
      pair={first:good,second:miss,a:txt("成功","In"),b:practice?txt("ミス","Miss"):tags.fault,serve:true};

      body.innerHTML=heading+mySetup+`<h3>${practice?txt("サーブの成功とミス","Serves in and missed"):txt("セカンドサーブ","Second serve")}</h3>
        <p>${txt("成功","In")} ${good.length||"—"} · ${practice?txt("ミス","Misses"):tags.fault} ${miss.length||"—"}</p>
        ${meta(txt("自分の打点で止めて記録。サーブ練習のミスはダブルフォルトに含めません。","Pause on your contact to log it. Practice misses never count as double faults."))}
        <div class="actions">${button("in",practice?txt("入った","Serve in"):txt("セカンド成功","Second serve in"))}
        ${practice?button("miss",txt("ミス","Missed serve")):mine("fault")+undo+save}${serves.length?button("undo",txt("直前の練習記録を戻す","Undo serve note")):""}</div>
        <p>${miss.length>=2?txt("ミスが続いています。入った時と比べて、トスの位置や着地でのバランスに違いはありますか？","Repeated misses. Check toss position and landing balance against a serve that went in."):txt("成功とミスを両方記録して見比べましょう。","Mark one of each to compare toss and landing.")}</p>
        ${meta(txt("次は広めの的に5球ずつ2セット。入った数を比べましょう。","Next drill · Two sets of five to a large target. Compare how many land in."))}
        ${good.length&&miss.length?choosePair(good,miss,pair.a,pair.b)+compareBtn:""}
        ${replay(choices,t=>t.inside?txt("成功","In"):practice?txt("ミス","Miss"):tags.fault)}`;
      return;
    }
    const pattern=["misses","inside"].includes(which)?row.pattern:which==="out"?forehandGroups(row.batch,"out",true):coachPattern(row,measured);
    const win=["winners","errors"].includes(which);
    const first=win?row.winners:row.inside,second=win?row.errors:which==="out"?row.out:row.misses;
    // Start on examples closest to the recurring difference, while leaving
    // every contact available to inspect, including counterexamples.
    if(win && pattern.cue){
      const stat=pattern.stats.find(r=>r.key===pattern.cue);
      const distance=(shot,target)=>Math.abs((measured.get(shot)?.[stat.key]??Infinity)-target);
      for(const [group,target] of [[first,stat.first],[second,stat.second]])
        group.sort((a,b)=>distance(a,target)-distance(b,target));
    }
    const a=win?tags.winner:txt("成功","In play"),b=win?tags.error:which==="out"?txt("アウト","Out"):txt("ネット","Net");
    const canBatch=win && record.rallyFormat!=="doubles" && Math.min(first.length,second.length)>=5;
    const canCompare=which!=="forced" && first.length && second.length;
    const leadsCount=row.batch.filter(r=>!r.review).length;
    pair={first,second,a,b,key,win,row,result:win?"error":which==="out"?"out":"net"};
    choices=row[which];leads=row.leads;
    const title=fields.find(([k])=>k===which)?.[1]||txt("成功","In play");
    const hint=which==="forced"?txt("相手の球の速さと守備位置を確認。","Check the incoming pace and your court position."):
      positive?txt("良い球を再生して、準備と打点の間隔をもう一度再現しましょう。","Replay a success. Try to reproduce its preparation and spacing."):
      which==="misses"?txt("ネットした球と入った球で、打点前の準備とボールとの距離を比べましょう。","Compare preparation and spacing before contact on a net miss and a ball in play."):
      txt("同じ高さ・速さの球で、ターンと打点、振り抜きを見比べましょう。","Compare the turn, contact and finish on balls of similar height and pace.");
    body.innerHTML=heading+mySetup+`<h3>${names[key]} · ${title}${choices.length?" × "+choices.length:""}</h3>
      ${leadsCount?meta(txt("未確認の打球候補","Unreviewed stroke suggestions")+" · "+leadsCount):""}
      ${replay(choices,()=>title)}
      <p>${match && complete && !choices.length && ["winners","errors","forced"].includes(which)?txt("記録した範囲では0件です。","Zero in your completed review."):pattern.cue && which!=="forced"?coachCue(pattern,win?txt("ウィナー / エラー","winners / errors"):which==="out"?txt("成功 / アウト","in play / out"):undefined):choices.length?hint:txt("この結果はまだ未記録です。候補を確認するか、動画を止めて結果を記録してください。","No confirmed examples here yet. Review suggestions or pause at contact and tag a result.")}</p>
      ${canCompare?`${choosePair(first,second,a,b)}
        ${record.rallyFormat==="doubles"||second.every(r=>r.far)?meta(txt("映像比較のみ","Replay comparison only")):`<label><input class="coach-near" type="checkbox"> ${txt("両方とも手前が自分（姿勢を計測）","I’m near the camera in both shots · measure pose")}</label>`}
        <div>${compareBtn}</div>
        ${canBatch?`<details><summary>${txt("傾向を探す","Find a recurring pattern")}</summary>
          <label><input type="checkbox" class="coach-all-near"> ${txt("この球種のウィナーとミス全てで手前が自分。打点を確認済み。","I checked contact times and I’m near the camera for every winner and unforced error on this stroke.")}</label>
          ${meta(txt("初回は姿勢モデルを取得。動画は端末内で分析します。","Downloads the pose model on first use. Video stays on this device."))}
          ${button("measure",txt("まとめて計測","Measure all")+" · "+(first.length+second.length))}
          ${button("stop",txt("中止","Cancel"))}<p role="status" class="coach-report"></p></details>`:""}
        ${meta(txt("打点を合わせた2球を選択。傾向の判定には各5球以上の計測が必要です。","Pick two accurate contact times. A recurring cue needs at least five measurable shots per group."))}`:""}
      ${choices.length?meta(txt("次の練習 · 同じ高さの球を10球。意識することは1つ。前半と後半で入った数を比べましょう。","Next drill · 10 similar feeds, one cue. Compare the number in play in each set of five.")):""}
      <details class="coach-log"><summary>${txt("打点で停止して記録 · 自分の","Log at paused contact · My ")}${names[key]}</summary>
      ${meta(rally?txt("今回の比較用のみ","For this comparison session only"):txt("自分のスタッツに保存します","Saves to your Stats"))}
      <div class="actions">${rally?fields.map(([k,n])=>button("mark-"+k,n)).join(""):mine("winner")+mine("error")+mine("forced")}</div></details>
      <div class="actions">${rally?(practiceShots.length?button("undo-shot",txt("1つ戻す","Undo last shot")):""):undo+save}
      ${record.rallyFormat==="doubles"?"":button("net",s.match&&!record.courtView?txt("自動ズーム・ネット候補","Auto zoom & net leads"):txt("ネット候補を確認","Review net leads")+(leads.length?" · "+leads.length:""))+button("scan",txt("球種を分析","Scan strokes"))}</div>
      ${meta(txt("分析の候補とネットの確認はこの画面のみ。スタッツには自動で入りません。","Scan reviews last while this recording is open. Suggestions never enter Stats automatically."))}`;
  }
  async function measureAll(){
    const report=body.querySelector(".coach-report");
    if(!body.querySelector(".coach-all-near").checked){
      report.textContent=txt("打点と選手を確認してください","Check the player and contacts first.");return;
    }
    const shots=[...pair.first,...pair.second].sort((a,b)=>a.at-b.at);
    if(shots.some((t,i)=>i && t.at-shots[i-1].at<.6)){
      report.textContent=txt("重複した打点を確認してください","Check for duplicate contact times in Stats.");return;
    }
    if(s.matchTask||s.forehandTask||read().busy){
      report.textContent=txt("分析の終了をお待ちください","Finish the other analysis first.");return;
    }
    const job=new AbortController();
    run=s.forehandTask=job;
    const status=n=>report.textContent=txt("計測中","Measuring")+" · "+n+" / "+shots.length;
    status(0);
    try{
      const result=await coachMeasure(s,shots,read().hand,job.signal,status);
      if(!result || job.signal.aborted || !report.isConnected)return;
      for(const [shot,value] of result)measured.set(shot,value);
      const pattern=coachPattern(pair.row,measured);
      run=null;refresh();
      const feedback=body.querySelector(".coach-report");
      if(feedback){
        feedback.closest("details").open=true;
        feedback.textContent=txt("計測済み","Measured")+" · "+[...result.values()].filter(Boolean).length+" / "+shots.length+" "+
          (pattern.cue?txt("上のヒントを確認してください。","See the cue above."):pattern.stats.some(r=>r.enough)?
            txt("一定の傾向は確認できません。","No consistent difference found."):txt("比較できる球が足りません。","Too few comparable shots."));
      }
    }catch{
      report.textContent=txt("計測できませんでした。映像で比較できます。","Measurement unavailable. Try the frame comparison.");
    }finally{
      if(job.signal.aborted)report.textContent=txt("中止しました","Cancelled");
      if(run===job)run=null;
      if(s.forehandTask===job)s.forehandTask=null;
    }
  }
  function replay(rows,label){
    return rows.length?`<div class="actions"><select class="coach-time" aria-label="${txt("映像を選ぶ","Choose replay")}">${options(rows.map((r,i)=>[String(i),label(r)+" · "+pointClock(r.at)]),"0")}</select>${button("replay",txt("打点へ","View contact"))}</div>`:"";
  }
  body.onchange=e=>{
    if(e.target.matches(".coach-complete")){complete=e.target.checked?JSON.stringify(record.tags):"";refresh()}
  };
  body.onclick=e=>{
    const action=e.target.closest("[data-coach]")?.dataset.coach;
    if(!action)return;
    if(run && action!=="stop")s.cancelCoach();
    if(action==="stop"){s.cancelCoach();return}
    if(action==="measure")return measureAll();
    if(action==="serve" || action.startsWith("pick-"))clear();
    if(action.startsWith("pick-")){
      [,picked,filter]=action.split("-");
      switchStroke(picked);refresh();return;
    }
    if(action==="serve"){picked="serve";refresh();return}
    if(action==="rallies" || action==="stats"){
      if(action==="stats"){s.side="player";drawStats(s)}
      s.chooseMode(action);
      if(action==="rallies"){
        const settings=s.room.querySelector(".rally-settings");
        if(settings){settings.open=true;settings.scrollIntoView({block:"center"})}
      }
      return;
    }
    if(action==="replay"){jump(choices[+body.querySelector(".coach-time").value].at);s.player.scrollIntoView({block:"nearest"});return}
    if(action==="scan" || action==="net"){
      switchStroke(pair.key);
      const {scanTarget,netTarget,open}=read();
      if(action==="net")open(leads[0]);
      (action==="scan"?scanTarget:netTarget).scrollIntoView({block:"center"});return;
    }
    if(action==="undo-shot"){practiceShots.pop();refresh();return}
    if(action==="undo-tag"){
      const index=record.tags.indexOf(lastTag);
      if(index>=0)record.tags.splice(index,1);
      lastTag=null;persist();drawStats(s);return;
    }
    if(action.startsWith("save-") || action.startsWith("mark-")){
      const at=s.player.currentTime,kind=action.split("-")[1],note=action.startsWith("mark-");
      if(!s.duration || !s.player.paused || s.player.seeking || at>=s.duration-.01 ||
        (note?practiceShots.some(t=>Math.abs(t.at-at)<.6):duplicateContact(record.tags,at,kind,"player")) ||
        (kind==="fault" && record.coachServes?.some(t=>!t.practice && Math.abs(t.at-at)<.6)))
        return toast(txt("別の打点で一時停止してください","Pause at a different contact"));
      if(note){
        practiceShots.push({at,key:pair.key,field:kind});
        filter=kind;picked=pair.key;clear();refresh();return;
      }
      if(record.tags.length>=2000)return toast(txt("記録の上限です","Tag limit reached"));
      lastTag={at,kind,side:"player"};
      if(kind!=="fault"){lastTag.stroke=picked=pair.key;filter={winner:"winners",error:"errors",forced:"forced"}[kind]}
      record.tags.push(lastTag);persist();drawStats(s);
      return;
    }
    if(action==="compare"){
      const {first,second,key,a,b,result,win}=pair;
      const good=first[+body.querySelector(".coach-a").value],bad=second[+body.querySelector(".coach-b").value];
      if(Math.abs(good.at-bad.at)<.6)return toast(txt("別の打点を選択","Choose different contacts"));
      const far=pair.serve||!body.querySelector(".coach-near")?.checked||bad.far||record.rallyFormat==="doubles";
      if(s.forehandTask || s.matchTask)return toast(txt("分析が終わるまでお待ちください","Wait for the scan to finish"));
      switchStroke(key);
      compare({inside:{at:good.at,result:"inside",label:a},miss:{at:bad.at,result,label:b},far,coach:true,serve:pair.serve,
        measured:([x,y])=>{
          if(!far && win){measured.set(good,x);measured.set(bad,y);refresh()}
        }});
      return;
    }
    if(!["undo","in","miss"].includes(action))return;
    const practice=record.coach?.mode==="serve";
    const notes=record.coachServes||=[];
    if(action==="undo"){
      const i=notes.findLastIndex(r=>r.practice===practice);
      if(i>=0)notes.splice(i,1);
    }else{
      const at=s.player.currentTime;
      if(!s.duration || !s.player.paused || s.player.seeking || notes.some(r=>Math.abs(r.at-at)<.6) || record.tags.some(r=>r.kind==="fault" && (r.side||"player")==="player" && Math.abs(r.at-at)<.6))
        return toast(txt("別の打点で一時停止してください","Pause at a different contact"));
      notes.push({at,practice,inside:action==="in"});
    }
    persist();refresh();
  };
  const progress=document.createElement("div");
  host.prepend(progress);
  s.coachProgress=()=>{
    if(!s.match || record.courtView || record.coach?.mode==="serve"){progress.hidden=true;return}
    progress.hidden=false;
    progress.innerHTML=button("highlights",s.matchTask?txt("見どころを検索中 · 進捗を見る","Finding highlights · View progress"):
      txt("ラリー候補を見る","Review rally clips")+(s.coachClips?" · "+s.coachClips:""));
    progress.firstElementChild.onclick=()=>s.chooseMode("rallies");
  };
  s.coachProgress();
  s.refreshCoach=()=>{s.coachProgress();refresh()};
  s.resetCoach=()=>measured.clear();
  s.coachFocus=key=>{
    if(!["backhand","forehand"].includes(key))return;
    picked=key;filter="";refresh();
  };
  refresh();
}
