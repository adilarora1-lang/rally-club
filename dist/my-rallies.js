"use strict";

// Re-match a short pose track to the selected player at each swing. Clothing
// follows a player across ends. Depth alone never establishes identity.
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
function identifySwing(event, picks) {
  const distances = picks.map(p => ({p, distance:kitDistance(p.kit, event.kit)}))
    .sort((a,b) => a.distance-b.distance);
  const {p, distance} = distances[0];
  const end = rallyEnd(event, p);
  const competitor = event.other
    ? Math.min(...picks.map(ref => kitDistance(ref.kit, event.other.kit))) : Infinity;
  const knownOpponent = picks.filter(ref => ref.rival)
    .reduce((d, ref) => Math.min(d, kitDistance(ref.rival, event.kit)), Infinity);
  const ambiguous = distance + 8 > Math.min(competitor, knownOpponent);
  return { ...event, end, mine: !ambiguous && distance <= (end === p.end ? 36 : 29) };
}
function personalPassages(match, picks, duration) {
  if (!picks.length) return [];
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
    const current = identifySwing(hit, picks);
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
    const mine = group.filter(h => h.mine);
    const target = mine.find(h => h.type === "stroke") || mine[0];
    const at = (target || group[0]).at;
    // An occasional feed in an extended one-sided exercise is weak evidence
    // for a rally. Keep the replay, but require repeated replies for that label.
    while (first < strokes.length && strokes[first].at < group[0].at-20) first++;
    while (last < strokes.length && strokes[last].at <= group.at(-1).at+20) last++;
    const context = strokes.slice(first,last);
    const oneSided = context.length >= 6 && context.at(-1).at - context[0].at >= 24 &&
      context.filter(h => !h.mine).length <= 1;
    const replies = group.filter((h,i) => i && h.at-group[i-1].at >= 0.32 &&
      h.type !== "overhead" &&
      (group[i-1].type !== "overhead" || h.type === "stroke") &&
      Math.abs(h.y-group[i-1].y) > 0.085 && kitDistance(h.kit, group[i-1].kit) >= 12);
    const exchange = replies.length > 0 && (!oneSided || replies.length >= 3 ||
      group.filter(h => !h.mine && h.type === "stroke").length >= 2);
    const serve = group[0].type === "overhead" && group[0].mine && !exchange;
    return {
      at, start: Math.max(0,group[0].at-1.65),
      end: Math.min(duration,group.at(-1).at+(serve ? 4 : 1.8)),
      side: target?.end || "unknown", count: mine.length,
      markers: mine.map(({at,x,y,size}) => ({at,x,y,size})),
      kind: exchange ? "rally" : serve ? "serve" : oneSided ? "drill" : "single",
      likely: !!target && (exchange || mine.some(h => h.type === "stroke")),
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
function mountRallies(s) {
  mountRallyMarker(s);
  const box = s.room.querySelector("#my-rallies");
  const picks = s.record.rallyPicks ||= [];
  const button = (id, label, cls="btn small") =>
    `<button type="button" class="${cls}" data-rally="${id}">${label}</button>`;
  box.innerHTML = `<h2>${txt("自分のラリーを探す","Find all my rallies")}</h2>
    ${meta(txt("シングルス用。全身が見えるところで止め、映像から自分を選んでください。服の色をこの端末で照合します。","For singles. Pause with your full body visible, then select yourself. Clothing colours are compared on this device."))}
    <div class="actions">${button("pick",txt("この場面から選ぶ","Select myself in this frame"),"btn primary")}</div>
    <div class="rally-picker" hidden></div>
    <div class="rally-samples"></div>
    <div class="rally-progress"></div>
    <div class="rally-results stack"></div>`;
  const picker = box.querySelector(".rally-picker"), samples = box.querySelector(".rally-samples");
  const results = box.querySelector(".rally-results"), progress = box.querySelector(".rally-progress");
  let people = [], frameTime = 0, visible = [], filter = "mine", cache = "", clips = [];
  const pickButton = box.querySelector('[data-rally="pick"]');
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
    filter = "mine";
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
      if (s.abort.signal.aborted) return;
      const v = s.player;
      if (v.readyState < 2 || v.seeking) throw Error("frame");
      frameTime = v.currentTime;
      people = playerReader(models)(v).filter(p => p.kit).sort((a,b) => b.y-a.y);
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
        const end = rallyEnd({...p, other:people[1-i]});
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
    const step = m.jobs ? m.checked : Math.min(s.duration,m.cursor * matchStep);
    const total = m.jobs ? m.jobs.length : s.duration;
    const err = {
      model:txt("モデルを読み込めません。接続を確認してください。","Check your connection to load the model."),
      decode:txt("動画を読み込めません。","Couldn’t decode the video."),
      storage:txt("空き容量を確認してください。","Check device storage."),
      inuse:txt("別のタブで分析中です。","Scanning in another tab.")
    }[s.matchError];
    const resume = m.cursor ? txt("分析を再開","Resume scan") : txt("全体を分析","Scan whole recording");
    progress.innerHTML = m.finished ? meta(txt("全体の分析が完了","Scan complete")+" · "+time(s.duration))
      : `<div class="actions">${button("scan",s.matchTask ? txt("一時停止","Pause scan") : resume)}
        <span class="meta">${err || (s.loadingMatchModel ? txt("準備中…","Loading model…") :
          m.jobs ? txt("分析区間","Sections")+" "+step+" / "+total : time(step)+" / "+time(total))}</span></div>
        <progress max="${total || 1}" value="${step}"></progress>`;
    const key = [m.checked, m.finished, picks.length].join("/");

    if (cache !== key) {
      cache = key;
      clips = personalPassages(m,picks,s.duration);
      samples.innerHTML = picks.map((p,i) => button("remove-"+i,
        rallySideLabel(p.end)+" · "+time(p.at)+" · "+txt("削除","Remove"),"chip")).join(" ") +
        (picks.length ? meta(txt("コートチェンジ後も服の色で探します。見つからない場合は反対側でもう一度選んでください。","We look for your kit at both ends. If we lose you, add a selection from the other end.")) : "");
    }
    if (!picks.length) { results.replaceChildren(); return; }
    const decisions = s.record.rallyChoices || {};
    const isMine = c => decisions[c.start] ?? c.likely;
    const mine = clips.filter(isMine);
    const exchanges = mine.filter(c => c.kind === "rally");
    visible = filter === "mine" ? mine : filter === "exchanges" ? exchanges : clips.filter(c => !isMine(c));
    const old = results.querySelector("select")?.value;
    const label = c => time(c.start)+" – "+time(c.end)+" · "+
      (c.kind === "rally" ? txt("ラリー候補","Possible rally") :
        c.kind === "drill" ? txt("反復練習の候補","Possible drill") :
        c.kind === "serve" ? txt("サーブの可能性","Possible serve") :
        c.kind === "motion" ? txt("動きのみ","Motion only") : txt("片側の動き","One-sided play"))+
      (c.count ? " · "+rallySideLabel(c.side) : "");
    const pending = m.finished ? txt("該当する場面がありません。","No clips in this list.") : txt("分析が進むと候補が表示されます。","Clips will appear as the scan runs.");
    results.innerHTML = `<div class="actions">
      ${button("mine",txt("自分の候補","Likely mine")+" ("+mine.length+")","chip"+(filter==="mine"?" on":""))}
      ${button("exchanges",txt("打ち合いのみ","Exchanges only")+" ("+exchanges.length+")","chip"+(filter==="exchanges"?" on":""))}
      ${button("check",txt("要確認","Check others")+" ("+(clips.length-mine.length)+")","chip"+(filter==="check"?" on":""))}</div>
      ${visible.length ? `<label class="field">${txt("再生する場面","Choose a clip")} · ${time(rallyDuration(visible))} ${txt("合計","total")}
        <select>${options(visible.map(c=>[String(c.start),label(c)]),old)}</select></label>
        <div class="actions">${button("play",txt("再生","Play clip"),"btn primary")}
        ${button("all",txt("連続再生","Play list"))}
        ${button("move",filter!=="check"?txt("要確認に戻す","Move to others"):txt("自分のリストへ","Add to mine"))}</div>` : meta(pending)}
      ${s.rallyPlaylist ? button("stop",txt("連続再生を終了","Stop playback")) : ""}
      ${meta(txt("マークはあなたのスイング候補です。服が似ている場合は要確認の場面も見てください。スタッツは変わりません。","A marker shows your likely swings. Check other clips too, especially for similar outfits. Your stats stay unchanged."))}`;
    if (s.rallyPlaylist && visible.some(c => c.start === s.rallyPlaylist[0].start))
      results.querySelector("select").value = String(s.rallyPlaylist[0].start);
  };
  box.onclick = e => {
    const cmd = e.target.closest("[data-rally]")?.dataset.rally;
    if (!cmd) return;
    const [action,n] = cmd.split("-");
    const clip = visible.find(c=>String(c.start) === results.querySelector("select")?.value);
    if (action === "pick") return showPlayers();
    if (action === "cancel") { picker.hidden = true; picker.replaceChildren(); return; }
    if (action === "person") {
      const {kit,y,size} = people[n], other = people[1-n];
      const choice = picker.querySelector("select").value;
      const end = choice === "auto" ? rallyEnd({y,other}) : choice;
      picks.push({at:frameTime,kit,y,size,end,rival:other?.kit || null});
      changed();
      if (!s.matchTask && !s.match.finished && !s.match.paused) launchMatchScan(s);
      return;
    }
    if (action === "remove") {
      picks.splice(Number(n),1);
      changed();
      return;
    }
    if (action === "scan") return s.matchTask ? s.matchTask.abort() : launchMatchScan(s);
    if (action === "play" && clip) return playRallies(s,[clip]);
    if (action === "all") return playRallies(s,visible);
    stopPlayback();
    if (action === "move" && clip) {
      (s.record.rallyChoices ||= {})[clip.start] = filter === "check";
      persist();
    }
    if (["mine","check","exchanges"].includes(action)) filter = action;
    s.refreshRallies();
  };
  s.refreshRallies();
}
