"use strict";
const reelLength = (ranges) =>
  ranges.reduce((sum, r) => sum + r.end - r.start, 0);
const reelNumber = (n) => Number(n.toFixed(2));
function reelChoices(s) {
  const choices = new Map();
  for (const item of s.match ? matchSuggestions(s) : []) {
    if (s.record.matchDecisions?.[item.id]?.dismissed) continue;
    choices.set(item.id, {
      start: item.start,
      end: item.end,
      kind: item.kind,
      stroke: item.strokeCall?.[s.record.racketHand],
      ...(item.endOfCourt ? { side: courtOwner(item,s.record) } : {}),
      confirmed: false,
    });
  }
  for (const t of s.record.tags) {
    const source = choices.get(t.suggestion);
    choices.set(
      t.suggestion ||
        "tag-" + t.at + "-" + t.kind + "-" + t.side + "-" + t.stroke,
      {
        start: source?.start ?? Math.max(0, t.at - 2),
        end: source?.end ?? Math.min(s.duration, t.at + 2),
        kind: t.kind,
        stroke: t.stroke,
        side: t.side || "player",
        confirmed: true,
      },
    );
  }
  return [...choices.values()];
}
function suggestReel(s, prompt) {
  const q = prompt.toLowerCase();
  const rules = [
    [/backhand|バック/, "backhand"],
    [/forehand|フォア/, "forehand"],
    [/winner|ウィナー/, "winner"],
    [/double.fault|ダブルフォルト/, "fault"],
    [/error|ミス|エラー/, /\bforced errors?|フォーストエラー/.test(q.replaceAll("アンフォーストエラー","")) ? "forced" : "error"],
    [/rall(y|ies)|ラリー/, "rally"],
    [/stroke|shot|ストローク/, "shot"],
  ];
  const kinds = rules.filter(([re]) => re.test(q)).map(([, kind]) => kind);
  if (!kinds.length && !/best|highlight|longest|ハイライト|長い/.test(q))
    return [];
  const cap = q.match(/(\d+)\s*(?:seconds?|secs?|s\b|秒)/);
  const maxSeconds = Math.min(90, cap ? Number(cap[1]) : 45);
  const count = q
    .replace(cap?.[0] || "___", "")
    .match(/\b(\d+)\b|(\d+)\s*(?:本|つ)/);
  const maxClips = Math.min(12, count ? Number(count[1] || count[2]) : 3);
  let picks = reelChoices(s).filter((r) =>
    kinds.every((k) =>
      k === "shot"
        ? r.kind === "shot" || !!r.stroke
        : r.kind === k || r.stroke === k,
    ),
  );
  const owner = /opponent|相手/.test(q)
    ? "opponent"
    : /\bmy\b|自分/.test(q)
      ? "player"
      : "";
  if (owner) picks = picks.filter((r) => r.side === owner);
  if (/longest|長い/.test(q) || kinds.includes("rally"))
    picks.sort((a, b) => b.end - b.start - (a.end - a.start));
  else
    picks.sort(
      (a, b) => Number(b.confirmed) - Number(a.confirmed) || a.start - b.start,
    );
  const selected = [];
  let remaining = maxSeconds;
  for (const p of picks) {
    if (selected.length >= maxClips || remaining < 0.5) break;
    if (selected.some((r) => r.start < p.end && r.end > p.start)) continue;
    const end = Math.min(p.end, p.start + remaining, s.duration);
    if (end - p.start < 0.5) continue;
    selected.push({ start: reelNumber(p.start), end: reelNumber(end) });
    remaining -= end - p.start;
  }
  return selected.sort((a, b) => a.start - b.start);
}
function drawReel(s) {
  const box = s.room.querySelector("#reel-editor");
  if (!box || !s.duration) return;
  const ranges = s.record.editRanges || [];
  const rb = (key, label, idx = "") =>
    '<button type="button" class="btn small" data-reel="' +
    key +
    '" data-i="' +
    idx +
    '">' +
    label +
    "</button>";
  box.innerHTML =
    "<h2>" +
    txt("ハイライトを作成", "Make a highlight") +
    "</h2>" +
    '<label class="field">' +
    txt("検出した候補から選ぶ", "Choose from detected moments") +
    '<input id="reel-prompt" maxlength="160" value="' +
    esc(
      s.record.editPrompt ||
        txt("長いラリー3本、45秒以内", "3 longest rallies under 45 seconds"),
    ) +
    '"></label>' +
    rb("suggest", txt("編集案を作る", "Suggest an edit")) +
    '<div class="grid2">' +
    [
      ["from", txt("開始（秒）", "Start (seconds)"), 0],
      ["to", txt("終了（秒）", "End (seconds)"), Math.min(5, s.duration)],
    ]
      .map(
        ([id, n, v]) =>
          '<label class="field">' +
          n +
          '<input id="reel-' +
          id +
          '" type="number" min="0" step="0.01" max="' +
          s.duration +
          '" value="' +
          reelNumber(v) +
          '"></label>',
      )
      .join("") +
    '</div><div class="actions">' +
    rb("playhead", txt("再生位置を使用", "Use playhead")) +
    rb("add", txt("区間を追加", "Add range")) +
    "</div>" +
    '<ol class="stack">' +
    ranges
      .map(
        (r, i) =>
          "<li>" +
          time(r.start) +
          " – " +
          time(r.end) +
          " · " +
          reelNumber(r.end - r.start) +
          ' s <span class="actions">' +
          (i ? rb("up", txt("前へ", "Move earlier"), i) : "") +
          rb("trim", txt("調整", "Trim"), i) +
          rb("remove", txt("削除", "Remove"), i) +
          "</span></li>",
      )
      .join("") +
    "</ol>" +
    meta(
      txt(
        "最大90秒。書き出し中はページを開いたままにしてください。",
        "Up to 90 seconds. Keep this tab visible while exporting.",
      ),
    ) +
    (ranges.length
      ? rb(
          "export",
          txt("動画を書き出す", "Export highlight") +
            " · " +
            reelNumber(reelLength(ranges)) +
            " s",
        )
      : "") +
    '<p role="status" id="reel-status"></p>' +
    (s.reelOutput
      ? '<video id="reel-preview" class="player" controls playsinline src="' +
        esc(s.reelOutput.url) +
        '"></video><div class="actions"><a id="reel-download" class="btn" download="' +
        esc(s.reelOutput.file.name) +
        '" href="' +
        esc(s.reelOutput.url) +
        '">' +
        txt("ダウンロード", "Download") +
        "</a>" +
        rb(
          "save",
          txt("ライブラリに保存して共有", "Save to library and share"),
        ) +
        "</div>"
      : "");
}
function releaseReel(s) {
  if (s.reelOutput) URL.revokeObjectURL(s.reelOutput.url);
  s.reelOutput = null;
}
// A fixed crop is applied to every encoded frame, including the first.
function clipRegion(w,h,crop) {
  if(!crop)return [0,0,w,h];
  const {edge,keep}=crop;
  if(!["top","bottom","left","right"].includes(edge)||!Number.isFinite(keep)||keep<15||keep>85)throw Error("invalid crop");
  const vertical=edge==="bottom"||edge==="top";
  const width=vertical?w:Math.floor(w*keep/100),height=vertical?Math.floor(h*keep/100):h;
  return [edge==="right"?w-width:0,edge==="bottom"?h-height:0,width,height];
}
function paintClip(ctx,video,crop) {
  ctx.drawImage(video,...clipRegion(video.videoWidth,video.videoHeight,crop),0,0,ctx.canvas.width,ctx.canvas.height);
}
function recordRange(video, recorder, ctx, range, signal) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    function done(err) {
      clearInterval(tick);
      video.pause();
      video.removeEventListener("error", bad);
      signal.removeEventListener("abort", bad);
      err ? reject(err) : resolve();
    }
    const bad = () => done(Error("decode"));
    const tick = setInterval(() => {
      if (
        signal.aborted ||
        document.hidden ||
        recorder.state === "inactive" ||
        performance.now() - started > (range.end - range.start + 15) * 1000
      )
        return bad();
      if (video.currentTime >= range.end || video.ended) return done();
      paintClip(ctx,video,range.crop);
    }, 20);
    signal.addEventListener("abort", bad, { once: true });
    video.addEventListener("error", bad, { once: true });
    video.play().catch(bad);
  });
}
async function encodeReel(s, ranges, status) {
  const signal = s.abort.signal,
    video = document.createElement("video"),
    canvas = document.createElement("canvas");
  const Audio = window.AudioContext || window.webkitAudioContext;
  const types = [
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
  ];
  const mime =
    window.MediaRecorder && types.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mime || !canvas.captureStream || !Audio) throw Error("unsupported");
  const audio = new Audio(),
    chunks = [];
  let stream, recorder, outputURL;
  video.playsInline = true;
  video.preload = "auto";
  try {
    await audio.resume();
    await waitForFrame(video, "loadeddata", signal, () => {
      video.src = s.url;
      video.load();
    });
    const crop=ranges[0].crop;
    const [,,w,h]=clipRegion(video.videoWidth,video.videoHeight,crop);
    const scale=Math.min(1,1280/Math.max(w,h));
    canvas.width=Math.max(2,2*Math.round(w*scale/2));
    canvas.height=Math.max(2,2*Math.round(h*scale/2));
    const ctx = canvas.getContext("2d", { alpha: false });
    stream = canvas.captureStream(30);
    const dest = audio.createMediaStreamDestination();
    const source=audio.createMediaElementSource(video);
    if(!crop)source.connect(dest);
    else {
      // Keep the audio graph running while encoding offscreen on WebKit.
      // Only silence reaches the exported file, even during seeks.
      const silence=audio.createGain();
      silence.gain.value=0;
      source.connect(silence).connect(dest);
    }
    stream.addTrack(dest.stream.getAudioTracks()[0]);
    recorder = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: 1500000,
      audioBitsPerSecond: 96000,
    });
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    for (const [i, r] of ranges.entries()) {
      status.textContent =
        txt("書き出し中", "Exporting clip") +
        " " +
        (i + 1) +
        "/" +
        ranges.length;
      if (Math.abs(video.currentTime - r.start) > 0.003)
        await waitForFrame(video, "seeked", signal, () => {
          video.currentTime = r.start;
        });
      paintClip(ctx,video,r.crop);
      if (recorder.state === "inactive") recorder.start();
      else recorder.resume();
      await recordRange(video, recorder, ctx, r, signal);
      await waitForFrame(recorder, "pause", signal, () => recorder.pause());
    }
    await waitForFrame(recorder, "stop", signal, () => recorder.stop());
    const type = mime.split(";")[0],
      ext = type === "video/mp4" ? "mp4" : "webm";
    const file = new File(
      chunks,
      s.record.name.replace(/\.[^.]+$/, "") + " - highlight." + ext,
      { type },
    );
    if (!file.size) throw Error("decode");
    const check = document.createElement("video");
    outputURL = URL.createObjectURL(file);
    try {
      await waitForFrame(check, "loadedmetadata", signal, () => {
        check.src = outputURL;
      });
      if (
        !Number.isFinite(check.duration) ||
        Math.abs(check.duration - reelLength(ranges)) >
          Math.max(1.5, ranges.length * 0.25)
      )
        throw Error("duration");
      await waitForFrame(check, "seeked", signal, () => {
        check.currentTime = check.duration * 0.6;
      });
    } finally {
      check.removeAttribute("src");
      check.load();
    }
    const output = { file, url: outputURL };
    outputURL = null;
    return output;
  } finally {
    if (outputURL) URL.revokeObjectURL(outputURL);
    if (recorder && recorder.state !== "inactive") recorder.stop();
    stream?.getTracks().forEach((t) => t.stop());
    video.pause();
    video.removeAttribute("src");
    video.load();
    await audio.close();
  }
}
function editTags(record, ranges) {
  const tags = [];
  let offset = 0;
  for (const r of ranges) {
    for (const t of record.tags)
      if (t.at >= r.start && t.at < r.end)
        tags.push({
          at: Math.floor(offset + t.at - r.start),
          kind: t.kind,
          side: t.side,
          ...(t.stroke ? { stroke: t.stroke } : {}),
        });
    offset += r.end - r.start;
  }
  return tags;
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-reel]"),
    s = reviewSession;
  if (!b || !s?.record || s.reelBusy) return;
  const box = s.room.querySelector("#reel-editor"),
    status = box.querySelector("#reel-status");
  const action = b.dataset.reel,
    ranges = (s.record.editRanges || []).slice(),
    i = Number(b.dataset.i);
  const from = box.querySelector("#reel-from"),
    to = box.querySelector("#reel-to");
  if (action === "playhead") {
    from.value = reelNumber(s.player.currentTime);
    to.value = reelNumber(Math.min(s.duration, s.player.currentTime + 5));
    return;
  }
  if (action === "trim") {
    from.value = ranges[i].start;
    to.value = ranges[i].end;
    s.editIndex = i;
    from.focus();
    box.querySelector('[data-reel="add"]').textContent = txt(
      "変更を保存",
      "Apply trim",
    );
    return;
  }
  if (action === "export" || action === "save") {
    s.reelBusy = true;
    box.querySelectorAll("button").forEach((el) => (el.disabled = true));
    try {
      if (action === "export") {
        s.player.pause();
        const output = await encodeReel(s, ranges, status);
        releaseReel(s);
        s.reelOutput = output;
        drawReel(s);
      } else {
        const id = crypto.randomUUID(),
          file = s.reelOutput.file;
        const fingerprint = await matchFingerprint(file);
        await mediaDB("readwrite", id, file);
        state.uploads.push({
          id,
          name: file.name,
          kind: "reel",
          sessionId: s.record.sessionId || null,
          linked: false,
          fingerprint,
          racketHand: s.record.racketHand,
          tags: editTags(s.record, ranges),
        });
        persist();
        closeAndGo("recording/" + id);
      }
    } catch (e) {
      status.textContent =
        e.message === "unsupported"
          ? txt(
              "このブラウザでは書き出せません。",
              "This browser cannot encode a highlight. Try a current desktop or mobile browser.",
            )
          : txt(
              "書き出しまたは保存に失敗しました。タブを表示したまま再試行してください。",
              "Couldn’t export or save the highlight. Keep this tab visible and try again.",
            );
    } finally {
      s.reelBusy = false;
      box.querySelectorAll("button").forEach((el) => (el.disabled = false));
    }
    return;
  }
  if (action === "add") {
    const start = from.valueAsNumber,
      end = to.valueAsNumber;
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end > s.duration + 0.01 ||
      end - start < 0.5
    ) {
      status.textContent = txt(
        "動画内の0.5秒以上の区間を選んでください。",
        "Choose at least half a second within the recording.",
      );
      return;
    }
    const range = { start, end: Math.min(end, s.duration) };
    if (s.editIndex != null) ranges[s.editIndex] = range;
    else ranges.push(range);
  } else if (action === "up" && i > 0)
    [ranges[i - 1], ranges[i]] = [ranges[i], ranges[i - 1]];
  else if (action === "remove") ranges.splice(i, 1);
  else if (action === "suggest") {
    const q = box.querySelector("#reel-prompt").value;
    s.record.editPrompt = q;
    const suggested = suggestReel(s, q);
    if (!suggested.length) {
      status.textContent = txt(
        "一致する候補がありません。手動で区間を追加できます。",
        "No matching moments yet. Try another request or add a time range.",
      );
      return;
    }
    ranges.splice(0, ranges.length, ...suggested);
  } else return;
  if (reelLength(ranges) > 90.001 || ranges.length > 24) {
    status.textContent = txt(
      "24区間・合計90秒までです。",
      "Choose up to 24 ranges totaling 90 seconds.",
    );
    return;
  }
  s.editIndex = null;
  releaseReel(s);
  s.record.editRanges = ranges;
  persist();
  drawReel(s);
});

// Point sharing creates an independent local file. Never redirect an export
// failure to the original upload or carry over the original's publish state.
function pointRange(start,end,duration) {
  if (![start,end,duration].every(Number.isFinite) || start<0 || end>duration ||
      end-start<0.5 || end-start>90 || (start===0 && end===duration)) return null;
  return {start,end};
}
function preparePointClip(s,clip) {
  if (s.busy || s.reelBusy) return;
  s.player.pause();
  s.chooseMode("share");
  drawShare(s);
  const box = s.room.querySelector(".share-trim");
  if (!box) return;
  const full = s.room.querySelector(".share-full");
  if (full) full.open=false;
  box.open = true;
  box.querySelector("[name=from]").value = reelNumber(clip.start);
  box.querySelector("[name=to]").value = Math.floor(clip.end*100)/100;
  box.querySelector("[name=to]").dispatchEvent(new Event("input",{bubbles:true}));
  box.scrollIntoView({block:"nearest"});
}

function mountClipShare(s) {
  const box = s.room.querySelector(".share-trim");
  if (!box) return;
  const from = box.querySelector("[name=from]"), to = box.querySelector("[name=to]");
  const status = box.querySelector('[role="status"]');
  const preview = box.querySelector(".clip-preview"), create = box.querySelector(".clip-create");
  const full = s.room.querySelector(".share-full");
  const edge=box.querySelector("[name=crop]"),keep=box.querySelector("[name=keep]");
  const panel=box.querySelector(".crop-preview"),canvas=panel.querySelector("canvas");
  const crop=()=>edge.value==="full"?null:{edge:edge.value,keep:keep.valueAsNumber};
  const showCrop=()=>{
    panel.hidden=!crop();
    if(panel.hidden || !panel.isConnected || !s.player.videoWidth || s.player.readyState<2)return;
    panel.querySelector("output").textContent=keep.value+"%";
    const [,,w,h]=clipRegion(s.player.videoWidth,s.player.videoHeight,crop());
    const scale=Math.min(640/w,360/h);
    canvas.width=Math.max(2,Math.round(w*scale));
    canvas.height=Math.max(2,Math.round(h*scale));
    paintClip(canvas.getContext("2d"),s.player,crop());
  };
  s.cropCleanup?.();
  s.cropCleanup=()=>{for(const event of ["seeked","loadeddata","timeupdate"])s.player.removeEventListener(event,showCrop)};
  for(const event of ["seeked","loadeddata","timeupdate"])s.player.addEventListener(event,showCrop);
  edge.onchange=showCrop;
  keep.oninput=showCrop;
  const range = () => pointRange(from.valueAsNumber,to.valueAsNumber,s.duration);
  const update = () => {
    const r = range();
    delete status.dataset.error;
    status.textContent = r ? time(r.start)+" – "+time(r.end)+" · "+(r.end-r.start).toFixed(1)+txt("秒"," s") :
      txt("元の動画より短い0.5～90秒の区間を選択してください。","Choose 0.5–90 seconds, shorter than the original.");
    preview.disabled = create.disabled = !r;
  };
  box.oninput = update;
  update();
  box.ontoggle = () => { if (box.open && full) full.open=false; };
  if (full) full.ontoggle = () => { if (full.open) box.open=false; };
  preview.onclick = () => {
    const r = range();
    if (r) playMatchMoment(s,r);
  };
  create.onclick = async () => {
    const r = range();
    if (!r || s.busy || s.reelBusy) return;
    delete status.dataset.error;
    const library = recordings;
    r.crop=crop();
    s.reelBusy = true;
    s.player.pause();
    for (const el of [from,to,edge,keep,preview,create]) el.disabled=true;
    let output;
    try {
      output = await encodeReel(s,[r],status);
      const name = txt("ラリー","Rally")+" "+time(r.start).replaceAll(":","-")+
        (output.file.type==="video/mp4" ? ".mp4" : ".webm");
      const file = new File([output.file],name,{type:output.file.type});
      const id = crypto.randomUUID(), fingerprint = await matchFingerprint(file);
      if (s.abort.signal.aborted || library!==recordings) return;
      // Private WebKit sessions may stall on File objects in IndexedDB.
      // This path is bounded to 90 seconds of newly encoded media.
      await mediaDB("readwrite",id,{clipBytes:await file.arrayBuffer(),type:file.type});
      if (s.abort.signal.aborted || library!==recordings) return;
      state.uploads.push({id,name,kind:"reel",linked:false,fingerprint,tags:[],
        sessionId:s.record.sessionId || null});
      persist();
      closeAndGo("recording/"+id);
    } catch {
      status.dataset.error="1";
      status.textContent = txt("書き出せませんでした。この画面を開いたまま再試行してください。共有はされていません。","Export failed. Keep this tab visible and retry in a supported browser. Nothing was shared.");
    } finally {
      if (output) URL.revokeObjectURL(output.url);
      s.reelBusy=false;
      for (const el of [from,to,edge,keep,preview,create]) el.disabled=false;
    }
  };
}
