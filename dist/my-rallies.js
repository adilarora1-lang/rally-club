"use strict";

// Colour similarity helps group swings. It cannot establish identity on its own.
function kitDistance(a, b) {
  const diff = a.map((v, i) => v - b[i]);
  const light = Math.max(-24, Math.min(24, diff.reduce((x,y) => x+y, 0) / 6));
  return Math.sqrt(diff.reduce((sum, v) => sum + (v-light)**2, 0) / 6) + Math.abs(light)*0.35;
}
function rallyEnd(player, reference) {
  if (player.other && Math.abs(player.y - player.other.y) > 0.075)
    return player.y > player.other.y ? "near" : "far";
  if (!reference) return player.y >= 0.55 ? "near" : "far";
  const delta = player.y - reference.y, scale = player.size / reference.size;
  if (Math.abs(delta) < 0.1 && scale > 0.58 && scale < 1.7) return reference.end;
  if (delta > 0.09 && scale > 1.35 && player.size > 0.065) return "near";
  if (delta < -0.09 && scale < 0.74 && player.size < 0.065) return "far";
  return "unknown";
}
// The visual pass measures both players and has no court boundary. Keep
// exchange timing, never draw a personal marker from these observations.
function personalPassages(match, picks, duration) {
  const jobs = (match.jobs || []).slice(0, match.checked).filter(j => j.type !== "serve");
  // Use every checked window, including unranked exchanges and long drills.
  // Merge detections across adjacent decoding windows before grouping points.
  const hits = jobs.flatMap(j => j.play || []).sort((a,b) => a.at-b.at);
  const unique = [];
  for (const hit of hits) {
    const duplicateWindow = hit.type === "overhead" ? 1 : 0.8;
    const prev = unique.slice(-6).findLast(h => hit.at-h.at < duplicateWindow &&
      Math.abs(h.y-hit.y) < 0.075 && Math.abs(h.x-hit.x) < 0.15);
    if (!prev) unique.push({...hit});
    else if (prev.type !== "stroke" && hit.type === "stroke") Object.assign(prev, hit);
  }
  const groups = [], strokes = [];
  for (const hit of unique.sort((a,b) => a.at-b.at)) {
    const current = hit;
    if (hit.type === "stroke") strokes.push(current);
    const group = groups.at(-1);
    // Missing a distant return can leave nearly four seconds between
    // two strokes by the same player. Preserve that gap in the replay.
    const prior = group?.at(-1);
    const sameHitter = prior && Math.abs(prior.y - hit.y) < 0.085 &&
      kitDistance(prior.kit,hit.kit) < 25;
    if (!group || hit.at - prior.at > (sameHitter ? 4.1 : 3.5)) groups.push([current]);
    else group.push(current);
  }
  let first = 0, last = 0;
  const clips = groups.map(group => {
    const at = group[0].at;
    // An occasional feed in an extended one-sided exercise is weak evidence
    // for a rally. Keep the replay, but require repeated replies for that label.
    while (first < strokes.length && strokes[first].at < group[0].at-20) first++;
    while (last < strokes.length && strokes[last].at <= group.at(-1).at+20) last++;
    const context = strokes.slice(first,last);
    const oneSided = context.length >= 6 && context.at(-1).at - context[0].at >= 24 &&
      context.filter(h => Math.abs(h.y-context[0].y)>0.085).length <= 1;
    const replies = group.filter((h,i) => i && h.at-group[i-1].at >= 0.32 &&
      h.type !== "overhead" &&
      (group[i-1].type !== "overhead" || h.type === "stroke") &&
      Math.abs(h.y-group[i-1].y) > 0.085 && kitDistance(h.kit, group[i-1].kit) >= 12);
    const exchange = replies.length > 0 && (!oneSided || replies.length >= 3 ||
      group.filter(h => Math.abs(h.y-group[0].y)>0.085 && h.type === "stroke").length >= 2);
    const serve = group[0].type === "overhead" && !exchange;
    return {
      at, start: Math.max(0,group[0].at-1.65),
      end: Math.min(duration,group.at(-1).at+(serve ? 4 : 1.8)),
      side:"unknown", count:0, markers:[],
      kind: exchange ? "rally" : serve ? "serve" : oneSided ? "drill" : "single",
      likely:false,
    };
  });
  // Keep motion-only runs accessible for manual review even if pose failed.
  for (const job of jobs) {
    if (!job.play?.length && job.end-job.start >= 3)
      clips.push({at: job.start, start:job.start, end:Math.min(job.end,duration),
        side:"unknown", count:0, kind:"motion", likely:false});
  }
  return clips.sort((a,b) => a.start-b.start);
}
function rallyDuration(clips) {
  let last = 0, total = 0;
  for (const clip of clips) {
    total += Math.max(0, clip.end - Math.max(last, clip.start));
    last = Math.max(last, clip.end);
  }
  return total;
}

function rallySideLabel(end) {
  return end === "near" ? txt("手前", "Near") : end === "far" ? txt("奥", "Far") : txt("位置不明", "End unclear");
}
function advanceRallies(s) {
  const list = s.rallyPlaylist;
  if (!list || s.player.currentTime < list[0].end) return false;
  list.shift();
  if (!list.length) {
    s.rallyPlaylist = null;
    s.player.pause();
  } else {
    s.player.currentTime = list[0].start;
    s.player.play().catch(() => { s.rallyPlaylist = null; });
  }
  s.refreshRallies?.();
  return true;
}
function playRallies(s, clips) {
  if (!clips.length) return;
  const list = [];
  for (const clip of clips) {
    const prior = list.at(-1);
    if (prior && prior.end >= clip.start) {
      prior.end = Math.max(prior.end, clip.end);
      prior.markers.push(...(clip.markers || []));
    } else list.push({...clip, markers:[...(clip.markers || [])]});
  }
  s.stopMatchClip = null;
  s.rallyPlaylist = list;
  s.player.currentTime = list[0].start;
  s.player.scrollIntoView({block:"nearest"});
  s.player.play().catch(() => { s.rallyPlaylist = null; s.refreshRallies(); });
  s.refreshRallies();
}
// Show evidence only near actual detections, never interpolate through a changeover.
function mountRallyMarker(s) {
  const marker = document.createElement("canvas");
  marker.className = "rally-marker";
  marker.setAttribute("aria-hidden","true");
  const v = s.player;
  marker.width = 960;
  marker.height = Math.round(960*v.videoHeight/v.videoWidth);
  v.parentElement.append(marker);
  const ctx = marker.getContext("2d");
  s.showRallyMarker = () => {
    ctx.clearRect(0,0,marker.width,marker.height);
    const hit = s.rallyPlaylist?.[0]?.markers.find(h => Math.abs(h.at-v.currentTime) < 0.38);
    if (!hit) return;
    const x = hit.x * marker.width;
    const y = Math.max(16,(hit.y - hit.size*1.85)*marker.height);
    ctx.fillStyle = "#ddf45b";
    ctx.strokeStyle = "#123f32";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x-13,y-12);
    ctx.lineTo(x+13,y-12);
    ctx.lineTo(x,y+5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };
  v.addEventListener("timeupdate",s.showRallyMarker);
  v.addEventListener("seeked",s.showRallyMarker);
}
// Doubles needs only the motion plan, not singles pose or outcome guesses.
function doublesPassages(match, duration) {
  const jobs = (match.jobs || []).filter(j=>j.type!=="serve" && j.end>j.start)
    .sort((a,b)=>a.start-b.start);
  const clips = [];
  for (const job of jobs) {
    const end = Math.min(duration,job.end);
    if (end-job.start<3) continue;
    const last = clips.at(-1);
    if (last && job.start<last.end) {
      last.end = Math.max(end,last.end);
      continue;
    }
    clips.push({at:job.start,start:job.start,end,kind:"motion",markers:[],
      side:"unknown",likely:false,count:0});
  }
  return clips;
}

// Prefer supported exchanges over lone sounds. Spread the first five
// across the recording and never show two overlapping windows in the five.
function rallyShortlist(clips, duration) {
  const ranked = clips.filter(c=>c.end>c.start && !["isolated","serve","single"].includes(c.kind))
    .map(c=>({c, section:Math.floor(5*c.start/Math.max(1,duration)),
      score:(c.likely ? 60 : 0) + (["rally","impact"].includes(c.kind) ? 30 : 0) +
        Math.min(c.count || 0,6) + Math.min(c.end-c.start,20)}))
    .sort((a,b)=>b.score-a.score || a.c.start-b.c.start);
  const chosen = [], sections = new Set();
  for (const spread of [true,false]) {
    for (const {c,section} of ranked) {
      if (spread && sections.has(section)) continue;
      if (chosen.some(p=>p.start<c.end && c.start<p.end)) continue;
      chosen.push(c);
      sections.add(section);
      if (chosen.length===5) return chosen.sort((a,b)=>a.start-b.start);
    }
  }
  return chosen.sort((a,b)=>a.start-b.start);
}

// These are local replay decisions only. Do not write match tags, strokes
// or outcomes. Old binary choices belong exclusively to the singles list.
function reviewedRally(record, clip, sound) {
  const doubles = record.rallyFormat === "doubles";
  const stamp = clip.choiceAt ?? clip.start;
  const key = [doubles ? "doubles" : "singles",sound ? "sound" : "visual",stamp].join("/");
  const legacy = doubles ? null : record[sound ? "impactChoices" : "rallyChoices"]?.[stamp];
  const decision = record.rallyReviews?.[key] ??
    (legacy===true ? "me" : legacy===false ? "unknown" : "");
  const automatic = !!(!doubles && sound && record.rallyCourt && record.rallyPicks?.length && !decision && clip.likely);
  const mine = decision==="me" || automatic;
  return {...clip,key,decision,mine,automatic,
    markers:automatic ? clip.markers : [],side:automatic ? clip.side : "unknown"};
}

// Only explicit, complete point decisions can add an outcome. The selected
// end, kit match and predicted stroke are never used as answers.
function rallyPointTime(clip, paused) {
  return Number.isFinite(paused) && paused>=clip.start && paused<clip.end ?
    paused : Math.max(clip.start,clip.end-1);
}
function pointClock(at) {
  return time(at)+"."+String(Math.floor(at*1000)%1000).padStart(3,"0");
}
function saveRallyPoint(record, clip, actor, stroke, result, paused) {
  if (!["me","opponent","opponent1","opponent2","partner","unknown"].includes(actor) ||
      !["forehand","backhand","unknown"].includes(stroke) ||
      !["winner","forced","error","fault","unknown"].includes(result)) return "missing";
  if (record.tags.some(t=>t.rallyKey===clip.key)) return "duplicate";
  const side = actor==="me" ? "player" : "opponent";
  const complete = actor!=="partner" && actor!=="unknown" && result!=="unknown";
  const at = rallyPointTime(clip,paused);
  if (complete && (record.tags.length>=2000 || duplicateContact(record.tags,at,result,side))) return "duplicate";
  const reviews = record.rallyReviews ||= {};
  if (complete) record.tags.push({
    rallyKey:clip.key, at, side, kind:result,
    ...(result==="fault" ? {} : {stroke}),
    priorPlayer:reviews[clip.key] ?? null,
  });
  reviews[clip.key] = actor;
  return complete ? "saved" : "review";
}

function undoRallyPoint(record, key) {
  const index = record.tags.findIndex(t=>t.rallyKey===key);
  if (index<0) return;
  const [tag] = record.tags.splice(index,1);
  const reviews = record.rallyReviews ||= {};
  if (tag.priorPlayer) reviews[key]=tag.priorPlayer;
  else delete reviews[key];
}

function pointCard(s, clip, button) {
  const tag = s.record.tags.find(t=>t.rallyKey===clip.key);
  const next = button("next",txt("次のポイント","Next point"));
  const share = button("clip",txt("この場面を共有","Share this clip"));
  if (tag) {
    const count = s.record.tags.filter(t=>(t.side||"player")===tag.side &&
      t.kind===tag.kind && t.stroke===tag.stroke).length;
    const who = tag.side==="player" ? txt("自分","Me") : txt("相手","Opponent");
    const drill = tag.side!=="player" ? "" : tag.kind==="fault" ?
      txt("セカンドサーブを10本打ち、入った本数を記録する","Hit 10 second serves and count how many land in") :
      tag.stroke==="backhand" ? txt("バックハンドでクロスに10球続ける","Sustain a 10-ball crosscourt backhand rally") :
      tag.stroke==="forehand" ? txt("フォアハンドでクロスに10球続ける","Sustain a 10-ball crosscourt forehand rally") : "";
    return `<div class="point-saved" role="status"><strong>${who} · ${esc(tagLabel(tag))} × ${count} · ${pointClock(tag.at)}</strong>
      ${tag.side==="player" && ["forehand","backhand"].includes(tag.stroke) ? button("coach",tag.stroke==="forehand"?txt("フォア分析で比較","Compare forehands"):txt("バック分析で比較","Compare backhands")) : ""}
      <div class="actions">${button("replayStat",txt("記録を再生","Replay shot"))}
      ${button("undoStat",txt("取り消す","Undo"))}${next}</div>
      <div class="actions">${button("stats",txt("記録と練習案","Stats & drills"))}
      ${link(txt("練習目標へ","Practice goal"),"profile","link")}${share}</div>
      ${drill ? meta(esc(drill))+progressButton("save-drill",txt("練習テーマに保存","Save as practice focus"),drill) : ""}</div>`;
  }
  const players = doublesReview(s) ?
    [["me",txt("自分","Me")],["partner",txt("ペア","Partner")],["opponent1",txt("相手 1","Opponent 1")],["opponent2",txt("相手 2","Opponent 2")]] :
    [["me",txt("自分","Me")],["opponent",txt("相手","Opponent")]];
  const field = (name,title,choices,current="") =>
    `<label>${title}<select data-point="${name}">${options([["","—"],...choices],current)}</select></label>`;
  const unclear = ["unknown",txt("不明","Unclear")];
  const stamp = s.pointStamp?.key===clip.key ? s.pointStamp.at : null;
  return `<div class="point-time">
    <span role="status">${stamp==null ? txt("終了付近","Near end") : txt("指定位置","Selected")} · ${pointClock(rallyPointTime(clip,stamp))}</span>
    ${button("stamp",txt("一時停止位置を使う","Use paused time"),"link")}
    ${stamp==null ? "" : button("defaultTime",txt("戻す","Reset"),"link")}</div>
    <div class="point-fields">
    ${field("who",txt("最後の打者","Last hitter"),[...players,unclear],clip.decision)}
    ${field("stroke",txt("打ち方","Stroke"),Object.entries(strokeNames()))}
    ${field("outcome",txt("結果","Outcome"),[...["winner","forced","error","fault"].map(k=>[k,tagNames()[k]]),unclear])}
    </div>
    <div class="actions">${button("save",txt("記録に追加","Save to stats"),"btn primary")}
    ${button("skip",txt("スキップ","Skip"))}${next}</div>
    <div class="actions">${share}
    ${button("correct",txt("選手だけ確認","Player only"))}
    ${button("reset",txt("判定を取り消す","Undo decision"))}</div>
    <div class="rally-correct" hidden><div class="actions">${[...players,unclear].map(([v,l])=>button("assign-"+v,l,"chip")).join("")}</div></div>`;
}

function mountRallies(s) {
  mountRallyMarker(s);
  const box = s.room.querySelector("#my-rallies");
  const picks = s.record.rallyPicks ||= [];
  const button = (id, label, cls="btn small") =>
    `<button type="button" class="${cls}" data-rally="${id}">${label}</button>`;
  box.innerHTML = `<div class="rally-progress" role="status"></div>
    <div class="rally-feedback" role="status"></div>
    <div class="rally-results stack"></div>
    <div class="rally-more"></div>
    <details class="rally-settings"><summary>${txt("選手・形式の設定（任意）","Player & format settings · optional")}</summary>
    <label class="field">${txt("形式","Format")}
      <select class="rally-format">${options([["singles",txt("シングルス","Singles")],
        ["doubles",txt("ダブルス","Doubles")]],s.record.rallyFormat || "singles")}</select></label>
    <div class="rally-setup stack">
      <label class="field">${txt("自分の利き手","My racket hand")}
        <select class="rally-hand">${options(handChoices(),s.record.rallyHand || s.record.racketHand || "unknown")}</select></label>
      ${meta(txt("固定映像では全身が見える場面で止め、自分とコートの四隅を指定します。省略すると、選手は未指定です。","For a stationary camera, pause with your whole body visible. Select yourself and mark the four corners. Skip either step to review without player labels."))}
      <div class="actions">${button("pick",txt("映像から自分を選ぶ","Select myself"),"btn primary")}
        ${button("court",txt("コートを指定","Mark court"))}</div>
      <div class="court-guide" hidden></div>
      <div class="rally-picker" hidden></div>
      <div class="rally-samples"></div>
    </div>
    </details>
    <div class="rally-manual" hidden>${meta(txt("ダブルスは選手を手動で確認します。ペアの結果は自分の記録には入りません。","Identify doubles players manually. Partner results stay out of your stats."))}</div>`;
  const format = box.querySelector(".rally-format");
  const hand = box.querySelector(".rally-hand");
  const feedback = box.querySelector(".rally-feedback");
  hand.onchange = () => {
    if(s.setCoachHand && !s.setCoachHand(hand.value)){
      hand.value=s.room.querySelector(".fh-hand").value;
      return;
    }
    s.record.rallyHand = hand.value;
    persist();
    drawMatchQueue(s);
  };
  format.onchange = () => {
    if (s.matchTask) return;
    s.record.rallyFormat = format.value;
    s.resetStrokeFormat?.();
    source = "auto";
    guide.hidden = true;
    changed();
    drawMatchQueue(s);
  };
  const picker = box.querySelector(".rally-picker"), samples = box.querySelector(".rally-samples");
  const results = box.querySelector(".rally-results"), progress = box.querySelector(".rally-progress");
  let source = "auto", lastRender = "", nextClip = "";
  let people = [], frameTime = 0, visible = [], filter = "short", cache = "", clips = [];
  const pickButton = box.querySelector('[data-rally="pick"]');
  const guide = box.querySelector(".court-guide");
  const guideButton = box.querySelector('[data-rally="court"]');
  let corners = [];
  function markCourt() {
    stopPlayback();
    if (s.matchTask) return;
    if (s.player.readyState<2 || s.player.seeking) {
      feedback.textContent = txt("映像が表示されたら、もう一度お試しください。","Wait for a frame to appear and try again.");
      return;
    }
    feedback.textContent = "";
    picker.hidden = true;
    guide.hidden = false;
    corners = [];
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = Math.round(canvas.width*s.player.videoHeight/s.player.videoWidth);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(s.player,0,0,canvas.width,canvas.height);
    const frame = ctx.getImageData(0,0,canvas.width,canvas.height);
    const far = txt("奥のベースラインの両端をタップ","Tap both ends of the far baseline");
    const near = txt("手前のベースラインの両端をタップ","Tap both ends of the near baseline");
    guide.innerHTML = `<svg class="court-order" aria-hidden="true" viewBox="0 0 150 78">
      <path d="M32 13H118L138 65H12ZM22 39H128" stroke="currentColor" fill="none"/>
      <text x="20" y="13">1</text><text x="123" y="13">2</text><text x="1" y="73">3</text><text x="140" y="73">4</text>
      </svg><p role="status"></p><div class="rally-frame"></div>
      <details class="court-adjust" hidden><summary>${txt("拡大して四隅を微調整","Zoom and fine-tune corners")}</summary>
        <div class="stack">
          <select aria-label="${txt("調整する角","Corner to adjust")}"></select>
          <img alt="${txt("選択した角の拡大図","Close-up of selected corner")}">
          <div class="actions">${[["←","左","Left"],["↑","上","Up"],["↓","下","Down"],["→","右","Right"]].map(([arrow,ja,en],i)=>
            `<button class="btn small" type="button" data-nudge="${i}" aria-label="${txt(ja,en)}">${arrow}</button>`).join("")}</div>
          <small>${txt("矢印で白線の交点に合わせてください。1回で解析画像の1ピクセル移動します。","Centre the cross on the line intersection. Each tap moves one scan pixel.")}</small>
        </div>
      </details>
      <div class="actions">${button("apply",txt("コートを設定","Use this court"),"btn primary")}
      ${button("align",txt("白線に合わせてみる","Preview line fit"))}
      ${button("undo",txt("1つ戻す","Undo"))}
      ${s.record.rallyCourt ? button("clear",txt("範囲を解除","Clear court")) : ""}
      ${button("close",txt("閉じる","Cancel"))}</div>`;
    guide.querySelector(".rally-frame").append(canvas);
    const adjust=guide.querySelector(".court-adjust"),select=adjust.querySelector("select");
    const source=document.createElement("canvas"),lens=document.createElement("canvas");
    source.width=canvas.width;source.height=canvas.height;
    source.getContext("2d").putImageData(frame,0,0);
    lens.width=320;lens.height=160;
    let manual=null;
    const edits=[];
    function magnify(){
      const p=corners[+select.value];
      if(!adjust.open || !p)return;
      const g=lens.getContext("2d");
      g.fillStyle="#12261f";g.fillRect(0,0,320,160);
      g.drawImage(source,source.width*p.x-40,source.height*p.y-20,80,40,0,0,320,160);
      g.beginPath();
      g.moveTo(160,0);g.lineTo(160,74);g.moveTo(160,86);g.lineTo(160,160);
      g.moveTo(0,80);g.lineTo(154,80);g.moveTo(166,80);g.lineTo(320,80);
      g.lineWidth=4;g.strokeStyle="#14221b";g.stroke();
      g.lineWidth=2;g.strokeStyle="#deff53";g.stroke();
      adjust.querySelector("img").src=lens.toDataURL();
    }
    adjust.ontoggle=select.onchange=magnify;
    adjust.querySelectorAll("[data-nudge]").forEach(b=>b.onclick=()=>{
      const [dx,dy]=[[-1,0],[0,-1],[0,1],[1,0]][+b.dataset.nudge];
      const i=+select.value,p=corners[i];
      if(!p)return;
      edits.push({i,p});
      corners[i]={x:Math.min(1,Math.max(0,p.x+dx/1280)),y:Math.min(1,Math.max(0,p.y+dy/720))};
      paint();
    });
    const align=guide.querySelector('[data-rally="align"]');
    function paint() {
      const count = corners.length;
      adjust.hidden=count!==4;
      if(count===4){
        const selected=select.value;
        select.replaceChildren(...corners.map((p,i)=>new Option((i+1)+" · "+(i<2?txt("奥","Far"):txt("手前","Near"))+
          " · "+(p.x<corners[i^1].x?txt("左","Left"):txt("右","Right")),i)));
        select.value=selected||"0";
        magnify();
      }else adjust.open=false;
      ctx.putImageData(frame,0,0);
      const valid = rallyCourt(corners);
      const fit=valid && !manual && coachCourtLines(frame,valid);
      align.hidden=!fit;
      align.onclick=()=>{
        if(!fit)return;
        edits.length=0;manual=corners;
        corners=[fit.far,fit.near].flatMap(l=>[{x:l.x,y:l.y},{x:l.x+l.w,y:l.y+l.dy}]);
        paint();
      };
      const line = corners.slice(0,2).sort((a,b)=>a.x-b.x)
        .concat(corners.slice(2).sort((a,b)=>b.x-a.x));
      ctx.lineWidth = 5;
      ctx.strokeStyle = ctx.fillStyle = "#deff53";
      ctx.beginPath();
      for (const p of line) ctx.lineTo(p.x*canvas.width,p.y*canvas.height);
      if (count===4) ctx.closePath();
      ctx.stroke();
      for (const p of line) {
        ctx.beginPath();
        ctx.arc(p.x*canvas.width,p.y*canvas.height,9,0,2*Math.PI);
        ctx.fill();
      }
      guide.querySelector("p").textContent = count<4 ?
        (count<2 ? far : near)+" ("+count+"/4)" : valid ?
        (manual?txt("補正案です。白線と一致しない場合は戻してください。","Check the proposed lines. Undo if they miss the paint."):
          fit?txt("範囲を確認して設定してください。","Check the outline before saving."):
          txt("白線を確認できません。手動の範囲を確認してください。","Lines unclear. Check the manual outline.")) :
        txt("奥から順に、4つの角を選び直してください。","Check the corners. Start with the far baseline.");
      guide.querySelector('[data-rally="apply"]').disabled = !valid;
      guide.querySelector('[data-rally="undo"]').disabled = !count;
    }
    canvas.onclick = event => {
      if (corners.length>=4) return;
      const rect = canvas.getBoundingClientRect();
      corners.push({x:(event.clientX-rect.left)/rect.width,y:(event.clientY-rect.top)/rect.height});
      paint();
    };
    guide.querySelector('[data-rally="undo"]').onclick = () => { if(edits.length){const {i,p}=edits.pop();corners[i]=p;select.value=String(i)}else if(manual){corners=manual;manual=null}else corners.pop();paint(); };
    paint();
  }
  function stopPlayback() {
    s.rallyPlaylist = null;
    s.showRallyMarker();
    s.stopMatchClip = null;
    s.player.pause();
  }
  function changed() {
    stopPlayback();
    picker.hidden = true;
    picker.replaceChildren();
    people = [];
    cache = "";
    feedback.textContent = "";
    nextClip = "";
    filter = "short";
    lastRender = "";
    persist();
    s.refreshRallies();
  }
  async function showPlayers() {
    stopPlayback();
    pickButton.disabled = true;
    picker.hidden = false;
    picker.textContent = txt("選手を探しています…","Looking for players…");
    try {
      const models = await getMatchModels();
      if (s.abort.signal.aborted || doublesReview(s) || picker.hidden) return;
      const v = s.player;
      if (v.readyState < 2 || v.seeking) throw Error("frame");
      frameTime = v.currentTime;
      people = playerReader(models,s.record.rallyCourt,true)(v).filter(p => p.kit).sort((a,b) => b.y-a.y);
      if (!people.length) throw Error("frame");
      const canvas = document.createElement("canvas");
      canvas.width = Math.min(960, v.videoWidth);
      canvas.height = Math.round(canvas.width*v.videoHeight/v.videoWidth);
      canvas.getContext("2d").drawImage(v,0,0,canvas.width,canvas.height);
      picker.innerHTML = `<p>${time(frameTime)} · ${txt("自分の番号をタップ","Tap your number")}</p>
        <div class="rally-frame"></div>
        <label class="field">${txt("この時の位置","My end in this frame")}
        <select class="rally-end">${options([["auto",txt("自動","Automatic")],["near",rallySideLabel("near")],["far",rallySideLabel("far")]],"auto")}</select></label>
        ${button("cancel",txt("閉じる","Cancel"))}`;
      const frame = picker.querySelector(".rally-frame");
      frame.append(canvas);
      people.forEach((p,i) => {
        const mark = document.createElement("button");
        mark.type = "button";
        mark.dataset.rally = "person-"+i;
        mark.textContent = String(i+1);
        const end = p.end || rallyEnd({...p, other:people[1-i]});
        mark.setAttribute("aria-label",txt("選手","Player")+" "+(i+1)+" · "+rallySideLabel(end));
        mark.style.left = 100*p.x+"%";
        mark.style.top = 100*(p.y-p.size*0.5)+"%";
        frame.append(mark);
      });
      const hint=coachCandidate(people,s.record.coach?.color);
      if(s.record.coach?.color){
        const message=document.createElement("p");
        message.textContent=hint===null ? txt("色だけでは不明です。自分を選択してください。","No unique shirt match. Pick yourself.") :
          txt("シャツの候補 · 選手 ","Possible shirt match · Player ")+(hint+1)+txt("。番号を確認してください。",". Check the number.");
        frame.before(message);
      }
      frame.querySelector("button").focus();
    } catch (e) {
      picker.textContent = e.message === "frame"
        ? txt("別の場面で全身が映るところを選んでください。","Try another frame where your whole body is visible.")
        : txt("接続してモデルを再読み込みしてください。","Reconnect and try loading the model again.");
    } finally { pickButton.disabled = false; }
  }
  s.refreshRallies = () => {
    if (s.abort.signal.aborted) return;
    const m = s.match;
    const doubles = doublesReview(s);
    const done = highlightsReady(s);
    box.querySelector(".rally-setup").hidden = doubles;
    box.querySelector(".rally-manual").hidden = !doubles;
    format.disabled = guideButton.disabled = !!s.matchTask;
    guideButton.textContent = s.record.rallyCourt ? txt("コートを変更","Edit court") : txt("コートを指定","Mark court");
    const pendingCourt = changedRallyCourt(s);
    const step = m.jobs ? m.checked : Math.min(s.duration,m.cursor * matchStep);
    const total = m.jobs ? m.jobs.length : s.duration;
    const err = {
      model:txt("モデルを読み込めません。接続を確認してください。","Check your connection to load the model."),
      decode:txt("動画を読み込めません。","Couldn’t decode the video."),
      storage:txt("空き容量を確認してください。","Check device storage."),
      inuse:txt("別のタブで分析中です。","Scanning in another tab.")
    }[s.matchError];
    const phase = impactProgress(s);
    const hasSound = !!m.sound?.checked && !pendingCourt;
    const useSound = hasSound && (source==="sound" || (source==="auto" &&
      (hasSoundHighlights(m.sound) || !m.jobs)));
    const ready = highlightsReady(s);
    const pct = phase ? Math.floor(100*phase.value/Math.max(1,phase.total)) :
      Math.floor(100*step/Math.max(1,total));
    const labelPhase = phase?.label || (m.jobs ? txt("打ち方を分析中","Checking strokes") :
      txt("動きを確認中","Finding movement"));
    progress.innerHTML = s.matchTask ?
      `<div class="actions">${button("scan",txt("一時停止","Pause"))}
       <span>${labelPhase} · ${Math.min(100,pct)}%</span></div>
       <progress max="100" value="${pct}"></progress>` :
      !ready ? `<div class="actions">${button("scan",pendingCourt ? txt("選手を再確認","Recheck player") :
        needsTimingUpdate(s) ? txt("ラリー時間を再分析","Update rally timing") :
        txt("見どころを探す","Find highlights"),"btn primary")}</div>` :
      meta((useSound ? txt("打球音の候補","Sound suggestions") : txt("映像の候補","Visual suggestions"))+
        " · "+txt("結果は要確認","Check each result"));
    if (err) progress.innerHTML += meta(err);
    if (ready && !m.sound?.checked) progress.innerHTML += meta(txt("明瞭な打球音がないため動きで探しました。","No clear sound sequence. Using movement."));
    s.coachProgress?.();
    const more = box.querySelector(".rally-more");
    more.innerHTML = !doubles && !s.matchTask ?
      `<div class="actions">${!m.finished ? button("deep",txt("詳しく映像を分析","Run visual analysis")) : ""}
        ${button("moments",txt("場面・打ち方を確認","Moments & strokes"))}</div>
        ${!m.finished ? meta(txt("任意。モデルの読み込みと映像分析には時間がかかります。","Optional. Downloading models and checking strokes can take several minutes.")) : ""}` : "";
    const key = [doubles, useSound ? 0 : m.checked, done, picks.length, useSound, m.sound?.timingVersion, m.sound?.checked,
      pendingCourt, !!m.jobs].join("/");
    const render = [key,filter,s.rallyPlaylist?.[0]?.start].join("/");
    if (lastRender===render) return;
    lastRender = render;
    if (cache !== key) {
      cache = key;
      clips = useSound ? impactPassages(m.sound,picks,s.record.rallyFormat) :
        doubles || !m.checked ? doublesPassages(m,s.duration) : personalPassages(m,picks,s.duration);
      samples.innerHTML = picks.map((p,i) => button("remove-"+i,
        rallySideLabel(p.end)+" · "+time(p.at)+" · "+txt("削除","Remove"),"chip")).join(" ") +
        (picks.length ? meta(s.record.rallyCourt ?
          txt("両側で服装と動きを確認します。必要なら反対側でも選んでください。","We check both ends. Add another selection after a change of ends if needed.") :
          txt("選手を選択済みです。次にコートを指定してください。","Player selected. Mark the court to enable player suggestions.")) : "");
    }
    const guided = !doubles && useSound && m.sound.court && picks.length && !m.sound.timingOnly;
    s.coachClips=clips.length;s.coachProgress?.();
    const rows = clips.map(c=>reviewedRally(s.record,c,useSound));
    const shortlist = new Set(rallyShortlist(clips,s.duration).map(c=>c.start));
    const lists = {
      short:rows.filter(c=>shortlist.has(c.start)),
      mine:rows.filter(c=>c.mine),
      check:rows.filter(c=>(!c.decision || c.decision==="unknown") && !c.automatic),
      near:rows.filter(c=>c.side==="near"),
      far:rows.filter(c=>c.side==="far"),
      reviewed:rows.filter(c=>c.decision),
      every:rows,
    };
    if (!guided && (filter==="near" || filter==="far")) filter="short";
    if (done && filter==="short" && !lists.short.length && rows.length) filter="every";
    // Saving or undoing can move the selected point out of a filtered list.
    // Keep its replay and controls in view until the player chooses another.
    if (s.clearPointDraft && nextClip && !lists[filter].some(c=>String(c.start)===nextClip)) filter="every";
    visible = lists[filter];
    const selected = String(s.rallyPlaylist?.[0]?.clipStart ?? s.rallyPlaylist?.[0]?.start ?? (nextClip || results.querySelector("select")?.value));
    nextClip = "";
    const labels = {
      me:txt("自分","Me"), partner:txt("ペア","Partner"),
      opponent:txt("相手","Opponent"), opponent1:txt("相手 1","Opponent 1"),
      opponent2:txt("相手 2","Opponent 2"), unknown:txt("選手未指定","Unassigned"),
      skip:txt("スキップ済み","Skipped"),
    };
    const label = c => time(c.start)+" – "+time(c.end)+" · "+
      (labels[c.decision] || (c.automatic ?
        txt("自分の候補","Likely me")+" · "+rallySideLabel(c.side) : labels.unknown))+
      (c.kind==="isolated" ? " · "+txt("単発の音","Single sound") : "");
    const tab = (id,name) => button(id,name+" ("+lists[id].length+")","chip"+(filter===id?" on":""));
    const empty = done ? txt("候補がありません。「スタッツ」で手動で記録できます。","No clips here. Use Stats to tag a shot manually.") :
      txt("分析すると候補が表示されます。","Scan to see suggestions.");
    if (!rows.length && !m.sound?.checked && !done) { results.replaceChildren();s.activeRally=null;return; }
    const draft = Object.fromEntries([...results.querySelectorAll("[data-point]")].map(el=>[el.dataset.point,el.value]));
    const previous = s.activeRally?.key;
    results.innerHTML = `${visible.length ? `<div class="point-replay">
        <select aria-label="${txt("場面を選ぶ","Choose clip")}" class="rally-clip">${options(visible.map(c=>[String(c.start),label(c)]),selected)}</select>
        ${button("play",txt("再生","Play clip"))}
        ${s.rallyPlaylist ? button("stop",txt("停止","Stop")) : ""}</div>
        <div class="point-card"></div>` : meta(empty)}
      <div class="actions point-tabs">
        ${tab("short",txt("おすすめ","Top picks"))}
        ${tab("mine",guided ? txt("自分と候補","Me & likely") : txt("自分","Me"))}
        ${tab("check",labels.unknown)}
        ${tab("reviewed",txt("確認履歴","Reviewed"))}
        ${tab("every",txt("すべて","All clips"))}
        ${guided ? tab("near",rallySideLabel("near"))+tab("far",rallySideLabel("far")) : ""}
      </div>
      <div class="actions">${visible.length ? button("all",txt("連続再生","Play list")+" · "+time(rallyDuration(visible))) : ""}
      ${hasSound ? button("sound",txt("打球音","Sound"),"chip"+(useSound?" on":"")) : ""}
      ${hasSound && m.jobs ? button("visual",txt("映像のみ","Video only"),"chip"+(!useSound?" on":"")) : ""}</div>`;
    const select = results.querySelector(".rally-clip");
    s.refreshPoint = () => {
      const item = visible.find(c=>String(c.start)===select?.value);
      if (s.pointStamp?.key!==item?.key) s.pointStamp=null;
      s.activeRally = item;
      if (!item) return;
      const card = results.querySelector(".point-card");
      card.innerHTML = pointCard(s,item,button);
      const reset = card.querySelector('[data-rally="reset"]');
      if (reset) reset.hidden = !item.decision;
      const outcome = card.querySelector('[data-point="outcome"]');
      if (outcome) outcome.onchange = () => {
        const stroke = card.querySelector('[data-point="stroke"]');
        stroke.disabled = outcome.value==="fault";
        if (stroke.disabled) stroke.value="unknown";
      };
    };
    s.refreshPoint();
    if (select) {
      if (previous===s.activeRally?.key && !s.clearPointDraft) {
        for (const field of results.querySelectorAll("[data-point]"))
          if (field.dataset.point in draft) field.value = draft[field.dataset.point];
        results.querySelector('[data-point="outcome"]')?.onchange();
      }
      select.onchange = () => {
        stopPlayback();
        feedback.textContent="";
        s.refreshPoint();
        s.refreshRallies();
      };
    }
    s.clearPointDraft = false;
  };
  box.onclick = e => {
    const cmd = e.target.closest("[data-rally]")?.dataset.rally;
    if (!cmd) return;
    const [action,n] = cmd.split("-");
    const clip = visible.find(c=>String(c.start) === results.querySelector("select")?.value);
    if (action === "court") return markCourt();
    if (action === "undo") return;
    if (action === "close") { guide.hidden = true; return; }
    if (action === "apply" || action === "clear") {
      if (s.matchTask || doublesReview(s)) return;
      s.record.rallyCourt = action === "apply" ? rallyCourt(corners) : null;
      guide.hidden = true;
      source = "auto";
      changed();
      return;
    }
    if (action === "pick") { guide.hidden = true; return showPlayers(); }
    if (action === "cancel") { picker.hidden = true; picker.replaceChildren(); return; }
    if (action === "person") {
      const {kit,y,size,shoe} = people[n], other = people[1-n];
      const choice = picker.querySelector("select").value;
      const end = choice === "auto" ? (people[n].end || rallyEnd({y,other})) : choice;
      // Only an individual shoe crop can supply a footwear reference.
      // A single distant frame may end at the tape or hide both feet.
      picks.push({at:frameTime,kit,y,size,shoe:people[n].end==="far" ? null : shoe,
        end,rival:other?.kit || null});
      changed();
      if (!s.record.rallyCourt) guideButton.focus();
      return;
    }
    if (action === "remove") {
      picks.splice(Number(n),1);
      changed();
      return;
    }
    if (clip && action==="coach") {
      const tag=s.record.tags.find(t=>t.rallyKey===clip.key);
      s.chooseMode("forehand");
      s.openForehands(tag?.at,tag?.stroke);
      return;
    }
    if (clip && action==="replayStat") {
      const tag = s.record.tags.find(t=>t.rallyKey===clip.key);
      if (tag) return playRallies(s,[{clipStart:clip.start,start:Math.max(clip.start,tag.at-3),end:Math.min(clip.end,tag.at+2)}]);
    }
    if (clip && (action==="stamp" || action==="defaultTime")) {
      const at = s.player.currentTime;
      if (action==="stamp" && (!s.player.paused || s.player.seeking || at<clip.start || at>=clip.end)) {
        feedback.textContent = txt("選択した場面内で一時停止してください。","Pause inside the selected clip first.");
        return;
      }
      s.pointStamp = action==="stamp" ? {key:clip.key,at} : null;
      feedback.textContent="";
      lastRender="";
      s.refreshRallies();
      return;
    }
    if (action==="moments") return s.chooseMode("review");
    if (action==="stats") {
      s.statFilter="";
      drawStats(s);
      return s.chooseMode("stats");
    }
    if (action==="clip" && clip) return preparePointClip(s,clip);
    if (action === "scan" || action==="deep") {
      guide.hidden = true;
      return s.matchTask ? s.matchTask.abort() : launchMatchScan(s,action==="scan");
    }
    if (action === "play" && clip) return playRallies(s,[clip]);
    if (action === "all") return playRallies(s,visible);
    stopPlayback();
    if (action === "sound" || action === "visual") {
      feedback.textContent = "";
      lastRender = "";
      source = action;
      filter = "short";
    }
    if (clip && action==="next") {
      const next = visible[visible.indexOf(clip)+1];
      if (!next) {
        feedback.textContent = txt("この一覧は最後です。「すべて」から他の場面を選べます。","End of this list. Open All clips to review more.");
        return;
      }
      nextClip = String(next.start);
      lastRender = "";
      feedback.textContent = "";
      s.refreshRallies();
      return playRallies(s,[next]);
    }
    if (clip && (action==="save" || action==="undoStat")) {
      if (action==="save") {
        const read = key => results.querySelector('[data-point="'+key+'"]').value;
        const status = saveRallyPoint(s.record,clip,read("who"),read("stroke"),read("outcome"),s.pointStamp?.key===clip.key ? s.pointStamp.at : null);
        if (status==="missing" || status==="duplicate") {
          feedback.textContent = status==="missing" ?
            txt("打者、打ち方と結果を選んでください。不明も選べます。","Choose a hitter, stroke and outcome. Unclear is available.") :
            txt("同じ記録があるか、上限に達しました。","Already recorded or tag limit reached.");
          return;
        }
        s.side = read("who").startsWith("opponent") ? "opponent" : "player";
        feedback.textContent = status==="saved" ? txt("保存しました","Saved") :
          txt("確認済み。結果は集計しません。","Reviewed. No result counted.");
      } else {
        undoRallyPoint(s.record,clip.key);
        feedback.textContent = txt("取り消しました","Undone");
      }
      persist();
      s.statFilter="";
      drawStats(s);
      s.clearPointDraft = true;
      nextClip = String(clip.start);
      lastRender = "";
      s.refreshRallies();
      return;
    }
    if (action==="correct" && clip) {
      const choices = results.querySelector(".rally-correct");
      choices.hidden = !choices.hidden;
      if (!choices.hidden) choices.querySelector("button").focus();
      return;
    }
    if (clip && ["assign","skip","reset"].includes(action)) {
      s.clearPointDraft = true;
      const reviews = s.record.rallyReviews ||= {};
      if (action==="reset") {
        delete reviews[clip.key];
        if (!doublesReview(s)) {
          const prior = source!=="visual" && !changedRallyCourt(s) && s.match.sound?.checked
            ? s.record.impactChoices : s.record.rallyChoices;
          if (prior) delete prior[clip.choiceAt ?? clip.start];
        }
      } else {
        reviews[clip.key] = action==="skip" ? "skip" : n;
        const i = visible.indexOf(clip);
        const next = visible.slice(i+1).concat(visible.slice(0,i)).find(c=>!c.decision);
        if (next) nextClip = String(next.start);
      }
      feedback.textContent = time(clip.start)+" · "+(action==="reset" ?
        txt("判定を取り消しました","Decision undone") : action==="skip" ?
        txt("スキップしました。確認履歴から戻せます。","Skipped. Undo in Reviewed.") :
        txt("選手の選択を保存しました","Player selection saved"));
      persist();
      lastRender = "";
    }
    if (["mine","check","short","near","far","reviewed","every"].includes(action)) {
      filter = action;
      feedback.textContent = "";
    }
    s.refreshRallies();
  };
  s.refreshRallies();
}
