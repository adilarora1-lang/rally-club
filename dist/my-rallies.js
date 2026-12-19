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

function mountRallies(s) {
  mountRallyMarker(s);
  const box = s.room.querySelector("#my-rallies");
  const picks = s.record.rallyPicks ||= [];
  const button = (id, label, cls="btn small") =>
    `<button type="button" class="${cls}" data-rally="${id}">${label}</button>`;
  box.innerHTML = `<h2>${txt("自分のラリーを探す","Find my rallies")}</h2>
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
    <div class="rally-manual" hidden>${meta(txt("打球音と動きからラリーを探します。再生して自分、ペア、相手を手動で確認してください。","Find doubles rallies by sound and movement. Replay each one to identify yourself, your partner or an opponent."))}</div>
    <div class="rally-progress"></div>
    <div class="rally-feedback" role="status"></div>
    <div class="rally-results stack"></div>`;
  const format = box.querySelector(".rally-format");
  const hand = box.querySelector(".rally-hand");
  const feedback = box.querySelector(".rally-feedback");
  hand.onchange = () => {
    s.record.rallyHand = hand.value;
    persist();
    drawMatchQueue(s);
  };
  format.onchange = () => {
    if (s.matchTask) return;
    s.record.rallyFormat = format.value;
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
    guide.innerHTML = `<p role="status"></p><div class="rally-frame"></div>
      <div class="actions">${button("apply",txt("コートを設定","Use this court"),"btn primary")}
      ${button("undo",txt("1つ戻す","Undo"))}
      ${s.record.rallyCourt ? button("clear",txt("範囲を解除","Clear court")) : ""}
      ${button("close",txt("閉じる","Cancel"))}</div>`;
    guide.querySelector(".rally-frame").append(canvas);
    function paint() {
      const count = corners.length;
      ctx.putImageData(frame,0,0);
      const valid = rallyCourt(corners);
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
        txt("範囲を確認して設定してください。","Check the outline before saving.") :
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
    guide.querySelector('[data-rally="undo"]').onclick = () => { corners.pop();paint(); };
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
    const done = rallyScanDone(s);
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
    const resume = m.cursor || m.jobs ? txt("分析を再開","Resume scan") : txt("全体を分析","Scan whole recording");
    const phase = impactProgress(s);
    const useSound = source !== "visual" && !pendingCourt && !!m.sound?.checked;
    progress.innerHTML = phase
      ? `<div class="actions">${button("scan",txt("一時停止","Pause scan"))}
        <span class="meta">${phase.label} · ${Math.floor(100*phase.value/phase.total)}%</span></div>
        <progress max="${phase.total}" value="${phase.value}"></progress>`
      : done && needsPlayerScan(s)
      ? `<div class="actions">${button("scan",s.matchTask ? txt("一時停止","Pause scan")
        : needsTimingUpdate(s) ? txt("ラリー時間を再分析","Update rally timing") : txt("打球音を分析","Scan sound"))}
        <span class="meta">${err || txt("映像の分析は完了しました。","Visual scan complete.")}</span></div>`
      : done ? meta(txt("全体の分析が完了","Scan complete")+" · "+time(s.duration))
      : `<div class="actions">${button("scan",s.matchTask ? txt("一時停止","Pause scan") : resume)}
        <span class="meta">${err || (s.loadingMatchModel ? txt("準備中…","Loading model…") :
          m.jobs ? txt("分析区間","Sections")+" "+step+" / "+total : time(step)+" / "+time(total))}</span></div>
        <progress max="${total || 1}" value="${step}"></progress>`;
    if (!pendingCourt && m.sound?.done && m.sound.checked && !done)
      progress.innerHTML += meta(txt("打球音の分析が完了しました。映像の分析中も再生できます。","Sound results are ready. You can replay them while the video scan continues."));
    if (m.sound?.done && !m.sound.checked)
      progress.innerHTML += meta(m.sound.decoded ?
        txt("明瞭な打球音がないため映像のみで分析します。","No clear impacts. Using video only.") :
        txt("この端末では音声分析を利用できません。映像のみで分析します。","Audio analysis unavailable. Using video only."));
    if (pendingCourt) progress.innerHTML += meta(txt("分析を再開すると、指定した範囲で選手を再確認します。","Resume scanning to check players again with the updated court."));
    const key = [doubles, useSound ? 0 : m.checked, done, picks.length, useSound, m.sound?.timingVersion, m.sound?.checked,
      pendingCourt, !!m.jobs].join("/");
    const render = [key,filter,s.rallyPlaylist?.[0]?.start].join("/");
    if (lastRender===render) return;
    lastRender = render;
    if (cache !== key) {
      cache = key;
      clips = useSound ? impactPassages(m.sound,picks,s.record.rallyFormat) :
        doubles ? doublesPassages(m,s.duration) : personalPassages(m,picks,s.duration);
      samples.innerHTML = picks.map((p,i) => button("remove-"+i,
        rallySideLabel(p.end)+" · "+time(p.at)+" · "+txt("削除","Remove"),"chip")).join(" ") +
        (picks.length ? meta(s.record.rallyCourt ?
          txt("両側で服装と動きを確認します。必要なら反対側でも選んでください。","We check both ends. Add another selection after a change of ends if needed.") :
          txt("選手を選択済みです。次にコートを指定してください。","Player selected. Mark the court to enable player suggestions.")) : "");
    }
    const guided = !doubles && useSound && m.sound.court && picks.length && !m.sound.timingOnly;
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
    visible = lists[filter];
    const selected = String(s.rallyPlaylist?.[0]?.start ?? (nextClip || results.querySelector("select")?.value));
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
    const empty = done ? txt("該当する場面はありません。","No clips in this list.") :
      txt("分析すると候補が表示されます。","Scan to see suggestions.");
    const players = doubles ? ["partner","opponent1","opponent2","unknown"] : ["opponent","unknown"];
    const summary = filter==="short" ? txt("まずは重ならない最大5場面を確認しましょう。","Start with up to five non-overlapping moments.") : "";
    if (!rows.length && !m.sound?.checked && !done) { results.replaceChildren();return; }
    results.innerHTML = `${summary ? meta(summary) : ""}
      <div class="actions">
        ${tab("short",txt("おすすめ","Top picks"))}
        ${tab("mine",guided ? txt("自分と候補","Me & likely") : txt("自分","Me"))}
        ${tab("check",labels.unknown)}
        ${tab("reviewed",txt("確認履歴","Reviewed"))}
        ${tab("every",txt("すべて","All clips"))}
        ${guided ? tab("near",rallySideLabel("near"))+tab("far",rallySideLabel("far")) : ""}
      </div>
      ${visible.length ? `<label class="field">${txt("場面を選択","Choose a moment")} · ${time(rallyDuration(visible))} ${txt("合計","total")}
        <select>${options(visible.map(c=>[String(c.start),label(c)]),selected)}</select></label>
        <div class="actions">${button("play",txt("場面を再生","Play clip"),"btn primary")}
          ${button("all",txt("連続再生","Play list"))}
          ${s.rallyPlaylist ? button("stop",txt("停止","Stop playback")) : ""}</div>
        <div class="actions">
          ${button("assign-me",txt("自分と確認","Confirm me"))}
          ${button("correct",txt("選手を修正","Correct player"))}
          ${button("skip",txt("スキップ","Skip"))}
          ${button("reset",txt("判定を取り消す","Undo decision"))}
        </div>
        <div class="rally-correct" hidden><p>${txt("この場面の選手","Player in this moment")}</p>
          <div class="actions">${players.map(id=>button("assign-"+id,labels[id],"chip")).join("")}</div></div>` : meta(empty)}
      ${meta(txt("選手の確認だけではスタッツは変わりません。","Player review doesn’t change your stats."))}
      ${m.sound?.checked && !pendingCourt ? `<div class="actions">
        ${button("sound",guided ? txt("打球音＋選手","Sound + player") : txt("打球音","Sound"),"chip"+(useSound?" on":""))}
        ${button("visual",txt("映像のみ","Video only"),"chip"+(!useSound?" on":""))}</div>` : ""}`;
    const select = results.querySelector("select");
    if (select) {
      const sync = () => {
        const item = visible.find(c=>String(c.start)===select.value);
        results.querySelector('[data-rally="reset"]').hidden = !item?.decision;
        results.querySelector(".rally-correct").hidden = true;
      };
      select.onchange = () => { stopPlayback(); sync(); s.refreshRallies(); };
      sync();
    }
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
    if (action === "scan") {
      guide.hidden = true;
      return s.matchTask ? s.matchTask.abort() : launchMatchScan(s);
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
    if (action==="correct" && clip) {
      const choices = results.querySelector(".rally-correct");
      choices.hidden = !choices.hidden;
      if (!choices.hidden) choices.querySelector("button").focus();
      return;
    }
    if (clip && ["assign","skip","reset"].includes(action)) {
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
