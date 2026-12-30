"use strict";
let reviewSession = null;
// One explicit upload action, never replayed on reload.
let requestedScan = null;
const libraryCopyLimit = 200 * 1024 * 1024;
const shareLimit = 4 * 1024 ** 3;
const tagNames = () => ({
  rally: txt("ラリー", "Rally"),
  serve: txt("サーブ", "Serve attempt"),
  winner: txt("ウィナー", "Winner"),
  fault: txt("ダブルフォルト", "Double fault"),
  shot: txt("ストローク", "Stroke"),
  forced: txt("フォーストエラー", "Forced error"),
  error: txt("アンフォーストエラー", "Unforced error"),
});
const strokeNames = () => ({
  unknown: txt("判定保留", "Unclear"),
  forehand: txt("フォアハンド", "Forehand"),
  backhand: txt("バックハンド", "Backhand"),
});
function strokeEligible(kind) {
  return ["winner", "error", "forced", "shot"].includes(kind);
}
function tagLabel(tag) {
  const stroke = strokeNames()[tag.stroke];
  return (
    (stroke && tag.stroke !== "unknown" && strokeEligible(tag.kind)
      ? stroke + " · "
      : "") + tagNames()[tag.kind]
  );
}
function handChoices() {
  return [
    ["unknown", txt("不明・選手によって異なる", "Unknown or different hands")],
    ["right", txt("右利き", "Right-handed")],
    ["left", txt("左利き", "Left-handed")],
  ];
}
function strokeTable(visible) {
  const names = strokeNames();
  return (
    '<table class="table"><caption>' +
    txt("ストローク別の確定記録", "Confirmed shots by stroke") +
    "</caption><thead><tr><th>" +
    txt("結果", "Outcome") +
    "</th>" +
    ["forehand", "backhand", "unknown"]
      .map((k) => '<th scope="col">' + names[k] + "</th>")
      .join("") +
    "</tr></thead><tbody>" +
    ["winner", "error", "forced", "shot"]
      .map(
        (kind) =>
          '<tr><th scope="row">' +
          tagNames()[kind] +
          "</th>" +
          ["forehand", "backhand", "unknown"]
            .map(
              (k) =>
                "<td>" +
                reviewedStat(visible.filter(
                  ({ tag }) => tag.kind === kind && (tag.stroke || "unknown") === k,
                ).length,kind+"/"+k) +
                "</td>",
            )
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table>"
  );
}
const studioButton = (title, command, value = "", cls = "btn small") =>
  `<button type="button" class="${cls}" data-studio="${command}" data-value="${esc(value)}">${title}</button>`;
function videoPrivacy() {
  return meta(txt("共有するまで、動画はこの端末だけで処理されます。", "Your video stays on this device until you choose to share it."));
}
function recordingGuide() {
  return `<details class="recordGuide">
    <summary>${txt("撮影と分析の手順","How to record and review")}</summary>
    <ol>
      <li><strong>${txt("カメラを固定","Set up the camera")}</strong>
        ${meta(txt("撮影前に全員の同意を得ましょう。ベースライン後方の角にスマホを横向きで固定し、コート全体と選手の足元、ボールが見えるか確認します。","Get everyone’s consent first. Mount your phone sideways behind a baseline corner. Check the full court, players’ feet and ball are visible."))}</li>
      <li><strong>${txt("モードと利き手を選択","Choose a view and racket hand")}</strong>
        ${meta(txt("通常は標準モードを選択。シングルスで利き手が異なる場合は「不明・選手によって異なる」を選びます。固定カメラはシングルス専用です。奥のコートが映る方向と、最初の打球時の自分の位置を選びます。","Use Standard for most footage. For singles, choose the shared racket hand or leave it unknown if hands differ. For fixed-camera singles, select the far court’s direction and your end at the first contact."))}</li>
      <li><strong>${txt("自分の場面を確認","Check your rallies")}</strong>
        ${meta(txt("「自分のラリー」で候補を再生し、打った人、ショット、結果を確認して記録します。シングルスで自分のプレーを絞り込むには、映像で自分を選び、コートの四隅を指定してください。詳しく分析する間はページを開いたままにします。","Play a suggestion in My rallies. Check who hit the shot, the stroke and the outcome before saving. For singles, select yourself and mark the four court corners to narrow the suggestions. Keep the page open during visual analysis."))}</li>
    </ol>
    <p class="meta">${txt("記録はこのブラウザに保存されます。大きな動画や空き容量が少ない場合、再度ファイルを選ぶ必要があります。元の動画を保管してください。","Reviews stay in this browser. Keep the original file. You may need to select it again for large videos or if storage is limited.")}</p>
  </details>`;
}
function videoHub() {
  return heading(txt("動画で振り返る","Analyse my game")) + `
    <section class="reviewHero"><div class="stack">
      <h2>${txt("試合動画からラリーを探す","Skip straight to the rallies")}</h2>
      ${meta(txt("音と動きからラリーの候補を探します。気になる場面を再生して、ウィナーやミスを記録すると、スタッツに反映されます。","Rally Club uses sound and movement to suggest rallies. Replay a point and mark a winner, an error or a double fault to build your stats."))}
      <div class="actions">${btn(txt("試合動画を選ぶ","Choose a match video"),"upload","lime")}${videoDemoLinks("ghost")}</div>
      ${videoPrivacy()}
    </div></section>
    <div class="matchFormats">
      <div><h3>${txt("シングルス","Singles")}</h3>
        ${meta(txt("映像で自分を選択してラリーを探せます。固定カメラの分析は試験版です。","Select yourself to find likely rallies. Fixed-camera analysis is experimental."))}</div>
      <div><h3>${txt("ダブルス","Doubles")}</h3>
        ${meta(txt("標準モードで再生やハイライト作成ができます。4人の自動判別はできません。","Use Standard for playback and highlights. Check players manually. The scanner cannot reliably tell four players apart."))}</div>
    </div>
    ${recordingGuide()}
    <section class="practiceEntry"><div><h2>${txt("フォームを確認","Check your technique")}</h2>
      ${meta(txt("フォアの成功とミスを比較。サーブや足運びも確認できます。全身とラケットを同じ角度から撮影してください。","Compare two forehands or check a serve and footwork. Keep one player’s full body and racket in view from a fixed angle."))}</div>
      ${btn(txt("練習動画を選ぶ","Choose a practice video"),"practice")}</section>
    <section class="section"><h2>${txt("自分のライブラリ","My recordings")}</h2>${uploadList() || meta(txt("このブラウザに保存した動画がここに表示されます。","Recordings saved in this browser will appear here."))}</section>
    <section id="managed-videos" aria-live="polite"></section>
    <section class="section"><h2>${txt("みんなの動画","Community videos")}</h2>${meta(txt("気になった場面で動画を止めて、その一球にコメントしてみよう。","Pause at the shot you want to talk about and leave a comment at that moment."))}<div id="community" aria-live="polite"></div></section>`;
}
function singlesHelp() {
  return txt("まず音や動きから候補を探します。選手の指定や詳しい分析は後からできます。","Start with sound or movement. Identify yourself or run deeper analysis later.");
}
function studioUpload(practice, sessionId = "") {
  const camera = practice ? "" : `<label class="field">${txt("試合形式","Match format")}
    <select name="matchFormat" aria-describedby="format-help">${options([["singles",fmt("singles")],["doubles",fmt("doubles")]],"singles")}</select></label>
    <p class="meta" id="format-help" role="status">${singlesHelp()}</p>
    <label class="field">${txt("撮影アングル","Camera view")}<select name="courtView">${options([
    ["",txt("標準・両選手","Standard · both players")],
    ["left",txt("固定カメラ・奥のコートが左","Fixed camera · far court on left")],
    ["right",txt("固定カメラ・奥のコートが右","Fixed camera · far court on right")],
  ],"")}</select></label><div id="fixed-camera" hidden>${meta(txt("固定カメラ（試験版）は後方の角から横向きで撮影したシングルス用です。黄色いボールと両選手を画面に入れてください。","Fixed camera (beta) works with landscape singles footage from a back corner. Keep the yellow ball and both players in view."))}<label class="field">${txt("最初の打球時の自分の位置","My end at the first contact")}<select name="startEnd">${options([["",txt("後で選択","Choose later")],["near",txt("手前","Near camera")],["far",txt("奥","Far end")]],"")}</select></label></div>`;
  const hint = practice ? txt("全身とラケットが映る短い練習動画を選んでください。","Choose a short practice clip showing your full body and racket.") :
    txt("大きな動画は再度選択する場合があります。元ファイルを保管してください。","Keep the original file. You may need to reselect a large video.");
  block(practice ? txt("練習動画を選ぶ","Choose a practice video") : txt("試合動画を選ぶ","Choose a match video"),
    `<form id="uploadform" class="stack" data-session="${esc(sessionId)}">
      <input type="hidden" name="kind" value="${practice ? "practice" : "match"}">
      <label class="field">${txt("動画ファイル", "Video file")}<input type="file" name="file" required accept="video/*,.mp4,.mov,.webm" aria-describedby="video-hint"></label>
      <div id="video-hint">${meta(hint)}${videoPrivacy()}</div>
      ${camera}
      ${practice ? "" : '<label class="field">' + txt("利き手（両選手共通）", "Racket hand (both players)") + '<select name="racketHand">' + options(handChoices(), "unknown") + "</select></label>"}
      ${practice ? "" : meta(txt("この端末で分析します。選手と結果は確認後に記録します。","Scan on this device. You decide which shots count."))}
      <details class="coach-form"><summary>${txt("コーチに相談する（任意）","Ask the coach · optional")}</summary>${coachFields()}</details>
      <p class="upload-status" role="status" aria-live="polite"></p><button class="btn primary">${practice ? txt("レビューを開始","Start review") : txt("見どころを探す","Find highlights")}</button></form>`);
}
document.addEventListener("change", event=>{
  if (event.target.matches("#uploadform select[name=matchFormat]")) {
    const form = event.target.form, doubles = event.target.value === "doubles";
    const fields = form.elements;
    if (doubles) {
      fields.courtView.value = "";
      fields.startEnd.value = "";
      fields.racketHand.value = "unknown";
      form.querySelector("#fixed-camera").hidden = true;
    }
    fields.courtView.disabled = doubles;
    fields.courtView.closest("label").hidden = doubles;
    fields.startEnd.disabled = doubles;
    fields.racketHand.disabled = doubles;
    fields.racketHand.closest("label").hidden = doubles;
    form.querySelector("#format-help").textContent = doubles ?
      txt("「自分のラリー」で音と動きから候補を探し、各場面の選手を手動で確認します。","Use My rallies to find doubles clips by sound and motion. Identify the player manually for each clip.") : singlesHelp();
  }
  if(event.target.matches("#uploadform select[name=courtView], #uploadform select[name=matchFormat]")) {
    const form = event.target.form, fixed = !!form.elements.courtView.value;
    form.querySelector("#fixed-camera").hidden=!fixed;
    form.querySelector("button.primary").textContent = fixed ?
      txt("固定カメラ分析を開始","Start fixed-camera analysis") : txt("見どころを探す","Find highlights");
  }
});
function mediaType(file) {
  return (
    file.type.split(";")[0] ||
    { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" }[
      file.name.split(".").pop().toLowerCase()
    ]
  );
}
async function importRecording(form, fd) {
  await libraryReady;
  if (!recordings) return toast(txt("ライブラリを読み込めません。再読み込みしてください。", "Library unavailable. Reload and try again."));
  const file = fd.get("file"),
    type = file && mediaType(file);
  if (!file?.size || !type?.startsWith("video/"))
    return toast(txt("動画ファイルを選んでください。", "Choose a video file."));
  const submit = form.querySelector("button");
  if (submit.disabled) return;
  submit.disabled = true;
  const status = form.querySelector(".upload-status");
  status.textContent = txt("動画を確認しています…", "Checking playback…");
  try {
    const probe = document.createElement("video");
    probe.muted = true;
    probe.playsInline = true;
    probe.preload = "auto";
    const source = URL.createObjectURL(file);
    try {
      await waitForFrame(probe, "loadeddata", new AbortController().signal, () => { probe.src = source; });
      if (fd.get("courtView") && (probe.videoWidth < probe.videoHeight || probe.videoWidth > 4 * probe.videoHeight)) {
        status.textContent = txt("固定カメラモードには横向きの映像が必要です。標準モードをお試しください。","Fixed camera needs landscape footage. Please choose Standard for this recording.");
        return;
      }
      if (!probe.videoWidth || !probe.videoHeight || !Number.isFinite(probe.duration) || probe.duration <= 0)
        throw Error("decode");
    } catch {
      status.textContent = txt("動画を読み取れません。元の動画をH.264のMP4で書き出して、もう一度選択してください。", "This file could not be played. Export the original as an H.264 MP4 and choose it again.");
      return;
    } finally {
      probe.removeAttribute("src");
      probe.load();
      URL.revokeObjectURL(source);
    }
    if (!form.isConnected) return;
    const id = crypto.randomUUID();
    const fingerprint = await matchFingerprint(file);
    let linked = file.size > libraryCopyLimit;
    if (!linked) {
      try {
        await mediaDB("readwrite", id, file);
      } catch {
        linked = true;
      }
    }
    if (linked) attachedMatchFiles.set(id, file);
    (state.uploads ||= []).push({
      id,
      name: file.name,
      kind: fd.get("kind"),
      sessionId: form.dataset.session || null,
      linked,
      fingerprint,
      courtView: ["left","right"].includes(fd.get("courtView")) ? fd.get("courtView") : "",
      startEnd: fd.get("courtView") ? fd.get("startEnd") || "" : "",
      coach: coachPreferences(fd),
      racketHand: fd.get("racketHand") || "unknown",
      rallyFormat: fd.get("matchFormat") === "doubles" ? "doubles" : "singles",
      tags: [],
    });
    persist();
    if (fd.get("kind")==="match" && !fd.get("courtView")) requestedScan = id;
    closeAndGo("recording/" + id);
  } catch {
    status.textContent = txt("端末に保存できませんでした。", "Couldn’t save this file. Check your browser storage.");
  } finally {
    submit.disabled = false;
  }
}
const studioShell = () =>
  '<section id="review-room" class="section" aria-live="polite">' +
  meta(txt("動画を読み込み中…", "Loading recording…")) +
  "</section>";
function mountStudio() {
  if (reviewSession) {
    reviewSession.abort.abort();
    releaseReel(reviewSession);
    if (reviewSession.url) URL.revokeObjectURL(reviewSession.url);
    reviewSession = null;
  }
  if ($("#community")) loadCommunity();
  if ($("#managed-videos")) loadManagedVideos();
  const room = $("#review-room");
  if (!room) return;
  const [mode, id] = route().split("/");
  if (!liveGamePattern.test(id || "")) {
    room.textContent = txt("動画が見つかりません。", "Recording unavailable.");
    return;
  }
  const s = { mode, id, room, abort: new AbortController() };
  reviewSession = s;
  startReview(s);
}
async function loadManagedVideos(box = $("#managed-videos")) {
  try {
    const { items } = await liveFetch("videos/mine");
    if (!box.isConnected) return;
    if (!items.length){box.replaceChildren();return}
    box.innerHTML = "<h2>" + txt("共有中の動画", "Recordings you shared") + "</h2>" +
      meta(txt("管理リストは自分だけに表示されます。共有を停止すると、共有した動画とコメントが削除されます。","Only you see this management list. Stopping sharing removes the shared copy and its comments.")) +
      items.map(v => '<div class="listrow">' +
        link(esc(v.title) + " · " + clipAudience(v.audience), "watch/" + v.id, "link") +
        featureControl(v) + studioButton(txt("共有を停止", "Stop sharing"), "remove-copy", v.id) + "</div>").join("");
  } catch {
    if (box.isConnected) box.innerHTML = meta(txt("共有中の動画を読み込めませんでした。", "Couldn’t load your shared recordings."));
  }
}
async function removeManagedCopy(button, id) {
  if (button.disabled || !confirm(txt("この動画の共有とコメントを削除しますか？", "Stop sharing this recording and delete its discussion?"))) return;
  button.disabled = true;
  try {
    await liveFetch("videos/" + id + "/remove", {});
    for (const record of state.uploads) {
      recordings.sync(record);
      if (record.share?.id === id) {
        delete record.share;
        recordings.manage(record);
      }
    }
    if (button.isConnected) refresh();
  } catch {
    button.disabled = false;
    toast(txt("共有を停止できませんでした。", "Couldn’t stop sharing."));
  }
}
async function loadCommunity() {
  const el = $("#community");
  try {
    const { items } = await liveFetch("videos");
    if (el.isConnected)
      el.innerHTML =
        items
          .map(
            (v) =>
              '<div class="listrow">' +
              link(
                esc(v.title) + " · " + time(v.duration),
                "watch/" + v.id,
                "link",
              ) +
              "</div>",
          )
          .join("") ||
        meta(
          txt("公開された動画はまだありません。", "No public recordings yet."),
        );
  } catch {
    if (el.isConnected)
      el.innerHTML =
        meta(
          txt("公開動画を読み込めません。", "Couldn’t load community videos."),
        ) + studioButton(txt("再試行", "Retry"), "community");
  }
}
async function startReview(s) {
  try {
    if (s.mode === "recording") {
      await libraryReady;
      if (s.abort.signal.aborted) return;
      s.record = (state.uploads || []).find((x) => x.id === s.id);
      if (!s.record) throw Error();
      recordings.sync(s.record);
      s.file = attachedMatchFiles.get(s.id) || (!s.record.linked && await mediaDB("readonly", s.id));
      if (s.record.kind==="reel" && s.file?.clipBytes instanceof ArrayBuffer)
        s.file = new File([s.file.clipBytes],s.record.name,{type:s.file.type});
      if (s.record.fingerprint && !s.file && !s.abort.signal.aborted) {
        showReattach(s);
        return;
      }
      if (!s.record.kind || s.record.kind === "match") s.match = await readMatchScan(s.id);
      if (!s.file || s.abort.signal.aborted) throw Error();
      s.record.tags ||= [];
      s.url = URL.createObjectURL(s.file);
    } else {
      s.shared = await liveFetch("videos/" + s.id);
      if (s.abort.signal.aborted) return;
    }
    const local = !!s.record;
    s.room.innerHTML =
      link(txt("動画一覧", "All recordings"), "video", "link") +
      heading(
        esc(local ? s.record.name : s.shared.title),
        meta(
          local
            ? (s.record.linked
                ? txt("記録のみ保存 · 元の動画は保管してください", "Review saved here · Keep the original video")
                : txt("このブラウザの動画", "My recordings · This browser"))
            : clipAudience(s.shared.audience),
        ),
      ) +
      `<div class="studioGrid"><div class="stack"><div class="studioScreen"><video id="own-player" class="player" controls playsinline preload="metadata"></video><canvas id="pose-trace" aria-hidden="true"></canvas></div>${s.match && !s.record.courtView ? '<section id="my-rallies" class="card pad stack"></section>' : ""}${local && (s.record.kind === "match" || !s.record.kind) ? '<section id="match-queue" class="card pad stack"></section>' : ""}${local && s.record.kind!=="reel" ? '<section id="reel-editor" class="card pad stack"></section>' : ""}<div id="stats-box" class="card pad"></div>${local ? '<div id="scan-box" class="card pad stack"></div>' : '<div id="comments-box" class="card pad"></div>'}</div><aside class="stack">${local ? '<div id="pose-box" class="card pad stack"></div><div id="share-box" class="card pad stack"></div>' : '<div id="reply-box" class="card pad stack"></div>'}</aside></div>`;
    s.player = $("#own-player");
    s.player.addEventListener("timeupdate", () => {
      if (s.rallyPlaylist && advanceRallies(s)) return;
      if (s.stopMatchClip != null && s.player.currentTime >= s.stopMatchClip) {
        s.stopMatchClip = null;
        s.player.pause();
      }
    });
    for (const name of ["timeupdate", "seeked", "pause", "play"])
      s.player.addEventListener(name, () => drawTrace(s));
    s.player.addEventListener(
      "error",
      () => {
        if (!s.abort.signal.aborted)
          s.room
            .querySelector(".studioScreen")
            .insertAdjacentHTML(
              "afterend",
              meta(
                txt(
                  "この形式を再生できません。H.264のMP4でお試しください。",
                  "This browser couldn’t play the recording. Try an H.264 MP4.",
                ),
              ),
            );
      },
      { once: true },
    );
    s.player.addEventListener(
      "loadedmetadata",
      () => {
        if (s.abort.signal.aborted) return;
        if (!Number.isFinite(s.player.duration) || s.player.duration <= 0) {
          toast(
            txt(
              "長さを取得できません。MP4でお試しください。",
              "Duration unavailable. Try exporting as MP4.",
            ),
          );
          return;
        }
        s.duration = s.player.duration;
        if (local) {
          const moment=Number(qs().get("t"));
          if(Number.isFinite(moment) && moment>0)s.player.currentTime=Math.min(moment,s.duration);
          drawStats(s);
          drawShare(s);
          drawReel(s);
          if (s.match && !s.record.courtView) mountRallies(s);
          if (s.record.kind === "match" || !s.record.kind) {
            drawMatchQueue(s);
            if (requestedScan === s.id) {
              requestedScan = null;
              launchMatchScan(s, true);
            }
            if (s.record.courtView && !s.match.paused && !s.match.finished) launchMatchScan(s);
          } else if (s.record.kind==="practice" && !s.record.scan) scanRecording(s, false);
        } else {
          const at = Number(qs().get("t"));
          if (at > 0) s.player.currentTime = Math.min(at, s.duration);
        }
      },
      { once: true },
    );
    // WebKit can stop at metadata without a first frame for court and player selection.
    // Only preload files already on this device. Shared media may be a large download.
    if (local) s.player.preload = "auto";
    s.player.src = local ? s.url : "/api/videos/" + s.id + "/media";
    drawStats(s);
    if(local && s.record.share) {
      const id=s.record.share.id;
      liveFetch("videos/"+id).catch(e=>{
        recordings.sync(s.record);
        if(e.message==="not_found" && s.record.share?.id===id) {
          delete s.record.share;recordings.manage(s.record);if(!s.abort.signal.aborted) drawShare(s);
        }
      });
    }
    if (local) {
      if (s.record.kind === "practice") drawScan(s);
      else $("#scan-box")?.remove();
      drawPose(s);
      drawShare(s);
      if (s.record.kind !== "reel") {
        s.room.querySelector("#pose-box").insertAdjacentHTML("beforebegin",'<section id="forehand-box" class="card pad stack"></section>');
        mountForehands(s);
      }
      organizeReview(s);
      if (s.record.coach && !qs().get("panel")) s.chooseMode("forehand");
      if (s.match) s.room.querySelector(".studioGrid").classList.add("point-review");
    } else {
      drawDiscussion(s);
    }
  } catch {
    if (!s.abort.signal.aborted)
      s.room.innerHTML =
        meta(
          txt(
            "動画を開けませんでした。端末内の動画は保存したブラウザで開いてください。",
            "Recording unavailable. Open a local recording in the browser where you saved it.",
          ),
        ) + link(txt("動画一覧", "All recordings"), "video");
  }
}
function timestampButton(at, label) {
  return studioButton(time(at) + " · " + esc(label), "seek", at, "link");
}
function reviewedStat(count, key, label) {
  return count ? statControl(count,key,label) : label ?
    '<div><strong>—</strong><span>'+label+'</span></div>' : '—';
}
function drawStats(s) {
  s.refreshCoach?.();
  const local = !!s.record,
    tags = (s.record || s.shared).tags,
    names = tagNames();
  const side = s.side || "player",
    visible = tags
      .map((tag, index) => ({ tag, index }))
      .filter(({ tag }) => (tag.side || "player") === side);
  const playerLabel = local ? txt("自分", "Me") : txt("投稿者", "Uploader");
  const picker =
    '<div class="chips">' +
    [
      ["player", playerLabel],
      ["opponent", txt("相手", "Opponent")],
    ]
      .map(([k, l]) =>
        studioButton(l, "side", k, "chip " + (k === side ? "on" : "")),
      )
      .join("") +
    "</div>";
  if(s.statFilter===undefined){
    const initial=qs().get("filter")||"";
    s.statFilter=visible.some(({tag})=>taggedMoments([tag],initial).length)?initial:"";
    if(s.statFilter.split("/").length>2)s.statFilter="";
  }
  $("#stats-box").innerHTML =
    `<h2>${txt("記録したスタッツ", "Point stats")}</h2>${meta(txt("記録したショットだけを集計します。項目を選んで絞り込み、時刻をタップするとその場面を再生できます。", "Stats include only the shots marked in this video. Choose a stat to see the matching shots, then tap a time to replay one."))}${picker}${!visible.length ? meta(txt("まだ記録がありません。未確認の項目は「—」です。","No saved stats yet. A dash means no confirmed tags.")) : ""}<div class="statStrip">${Object.entries(
      names,
    )
      .map(
        ([key, label]) =>
          reviewedStat(visible.filter(({ tag }) => tag.kind === key).length,key,label),
      )
      .join("")}</div><div class="strokeWrap">${visible.length ? strokeTable(visible) : ""}</div>${statList(s,visible)}${local && side==="player" ? practiceSuggestion(ownMatchTags(s.record)) : ""}${
      local
        ? '<label class="field">' +
          txt("球種", "Choose a stroke") +
          '<select id="manual-stroke">' +
          options(Object.entries(strokeNames()), "unknown") +
          '</select></label><div class="actions">' +
          Object.entries(names)
            .map(([k, l]) => studioButton("+ " + l, "tag", k))
            .join("") +
          "</div>"
        : ""
    }`;
}
function drawScan(s) {
  const result = s.record.scan;
  $("#scan-box").innerHTML =
    `<h2>${txt("動きの多い場面", "Movement highlights")}</h2>${meta(txt("最大60秒を等間隔で比較し、画面の変化が大きい場面を探します。固定カメラでの撮影に適しています。", "We compare frames across a 60-second window and pick moments with the largest changes. A fixed camera works best."))}<div id="scan-results" aria-live="polite">${result ? meta(time(result.from) + " – " + time(result.to) + " · " + result.samples + txt("フレームを比較", " frames sampled")) + (result.peaks.length ? result.peaks.map((p) => "<div>" + timestampButton(p.at, txt("動きを再生", "Review movement")) + "</div>").join("") : meta(txt("明瞭な動きが見つかりませんでした。", "No clear movement in this window."))) : ""}</div>${studioButton(txt("再生位置から分析", "Scan from playhead"), "scan")}`;
}
function drawPose(s) {
  const p = s.record.pose;
  const focus = s.focus || p?.focus || "knee";
  const choices = [
    ["knee", txt("着地時の膝", "Landing · knee bend")],
    ["right", txt("右利きのサーブ", "Right-handed serve · arm reach")],
    ["left", txt("左利きのサーブ", "Left-handed serve · arm reach")],
  ];
  $("#pose-box").innerHTML =
    `<h2>${txt("AIフォームチェック", "AI technique check")}</h2>${meta(txt("1人を横から2〜4 mで全身撮影してください。動きの直前で停止すると、次の3秒間のフォームを分析できます。", "Film one player side-on, full body in frame, from 2–4 m. Pause before the movement you want to study. AI samples the next three seconds."))}<label class="field">${txt("確認したい動き", "Movement to review")}<select id="pose-focus">${options(choices, focus)}</select></label><div id="pose-results" aria-live="polite">${poseResult((p?.focus || "knee") === focus ? p : null)}</div>${studioButton(txt("この位置でAI分析", "Analyze my movement"), "pose")}<small>${txt("初回のみモデルをダウンロード。映像は端末内で処理します。", "The first check downloads a model. Your footage is processed on this device.")}</small>`;
  $("#pose-focus").onchange = (e) => {
    s.focus = e.target.value;
    drawPose(s);
  };
}
function poseResult(p) {
  if (!p) return "";
  const info = meta(
    time(p.from) +
      " – " +
      time(p.to) +
      " · " +
      txt("判定可能なフレーム ", "usable frames ") +
      p.valid +
      "/" +
      p.samples,
  );
  if (p.focus && p.focus !== "knee") {
    if (!p.best)
      return (
        info +
        meta(
          txt(
            "腕を上げた場面を十分に確認できませんでした。肩、肘、手首が同時に映るように撮影してください。",
            "Too few clear views of the raised serving arm. Keep your shoulder, elbow and wrist in frame through the swing.",
          ),
        )
      );
    return (
      info +
      `<strong>${p.min}° – ${p.max}°</strong>${meta(txt("手首が肩より高い場面で推定した、画面上の肘の角度です。", "Estimated elbow angle in frames where your serving wrist is above your shoulder."))}${timestampButton(p.best.at, txt("腕が最も伸びた場面", "Inspect fullest reach"))}${meta(txt("練習：同じ位置からサーブを3本撮影し、腕が伸びるタイミングとボールの位置を比較しましょう。", "Film three serves from the same spot. At fullest reach, compare where the ball is on each serve."))}`
    );
  }
  if (!p.best)
    return (
      info +
      meta(
        txt(
          "十分なフレームで片脚を確認できませんでした。全身と足首を映して撮り直してください。",
          "Too few clear views of one leg. Refilm with the hip, knee and ankle in view.",
        ),
      )
    );
  return (
    info +
    `<strong>${p.best.angle}° – ${p.max}°</strong>${meta(txt("画面上で推定した同じ脚の膝角度。小さいほど膝が深く曲がっています。", "Estimated angle of the same knee in the image. A smaller angle means a deeper bend."))}${timestampButton(p.best.at, txt("最も深く曲げた場面", "Inspect deepest bend"))}${meta(txt("練習：同じ角度でスプリットステップを3回撮影し、着地時の膝の曲がり方を比較しましょう。", "Try three split steps from the same camera angle. Compare how your knee bends as you land."))}`
  );
}
function waitForFrame(video, event, signal, trigger) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(false), 10000);
    function finish(ok) {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener("error", bad);
      signal.removeEventListener("abort", bad);
      ok ? resolve() : reject(Error("decode"));
    }
    const ready = () => finish(true),
      bad = () => finish(false);
    video.addEventListener(event, ready, { once: true });
    video.addEventListener("error", bad, { once: true });
    signal.addEventListener("abort", bad, { once: true });
    if (signal.aborted) bad();
    else
      try {
        trigger();
      } catch {
        bad();
      }
  });
}
async function sampleFrames(s, from, to, count, callback, onProgress) {
  const decoder = document.createElement("video");
  decoder.muted = true;
  decoder.playsInline = true;
  decoder.preload = "auto";
  try {
    await waitForFrame(decoder, "loadeddata", s.abort.signal, () => {
      decoder.src = s.url;
      decoder.load();
    });
    for (let i = 0; i < count; i++) {
      const at = Math.min(
        Math.max(0, decoder.duration - 0.05),
        from + ((to - from) * i) / Math.max(1, count - 1),
      );
      if (s.abort.signal.aborted) throw Error("aborted");
      if (Math.abs(decoder.currentTime - at) > 0.003)
        await waitForFrame(
          decoder,
          "seeked",
          s.abort.signal,
          () => (decoder.currentTime = at),
        );
      callback(decoder, at);
      onProgress(i + 1, count);
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    decoder.removeAttribute("src");
    decoder.load();
  }
}
let poseModelPromise;
async function getPoseModel() {
  if (!poseModelPromise)
    poseModelPromise = (async () => {
      const root =
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21";
      const { FilesetResolver, PoseLandmarker } = await import(
        root + "/vision_bundle.mjs"
      );
      return PoseLandmarker.createFromOptions(
        await FilesetResolver.forVisionTasks(root + "/wasm"),
        {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
            delegate: "CPU",
          },
          runningMode: "IMAGE",
          numPoses: 2,
        },
      );
    })().catch((e) => {
      poseModelPromise = null;
      throw e;
    });
  return poseModelPromise;
}
function drawTrace(s) {
  const canvas = s.room.querySelector("#pose-trace"),
    mark = s.record?.pose?.best;
  if (!canvas) return;
  canvas.hidden = true;
  if (
    !mark?.line ||
    !s.player.paused ||
    Math.abs(s.player.currentTime - mark.at) > 0.09
  )
    return;
  canvas.width = s.player.videoWidth;
  canvas.height = s.player.videoHeight;
  if (!canvas.width || !canvas.height) return;
  const ctx = canvas.getContext("2d");
  const coords = mark.line.map(([x, y]) => [
    x * canvas.width,
    y * canvas.height,
  ]);
  const width = Math.max(3, canvas.height * 0.008);
  ctx.lineWidth = width;
  ctx.strokeStyle = "#ddf45b";
  ctx.beginPath();
  coords.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
  for (const [x, y] of coords) {
    ctx.beginPath();
    ctx.arc(x, y, width, 0, Math.PI * 2);
    ctx.fillStyle = "#123f32";
    ctx.fill();
    ctx.stroke();
  }
  canvas.hidden = false;
}
function jointObservation(points, indices, w, h) {
  const [first, joint, last] = indices.map((i) => points[i]);
  if (
    [first, joint, last].some(
      (p) => p.visibility < 0.72 || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1,
    )
  )
    return null;
  const ax = (first.x - joint.x) * w,
    ay = (first.y - joint.y) * h,
    bx = (last.x - joint.x) * w,
    by = (last.y - joint.y) * h;
  const a = Math.hypot(ax, ay),
    b = Math.hypot(bx, by);
  if (Math.min(a, b) < h * 0.05) return null;
  const angle = Math.round(
    (Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (a * b)))) *
      180) /
      Math.PI,
  );
  return {
    angle,
    line: [first, joint, last].map((p) => [p.x, p.y]),
    confidence: Math.min(first.visibility, joint.visibility, last.visibility),
  };
}
async function scanRecording(s, pose) {
  if (!s?.record || !s.duration || s.abort.signal.aborted) return;
  const panel = pose ? $("#pose-box") : $("#scan-box"),
    output = panel.querySelector(pose ? "#pose-results" : "#scan-results"),
    button = panel.querySelector(
      pose ? "[data-studio=pose]" : "[data-studio=scan]",
    );
  if (button.disabled) return;
  button.disabled = true;
  const focus = pose ? $("#pose-focus").value : "";
  if (pose) $("#pose-focus").disabled = true;
  const from = Math.min(s.player.currentTime, Math.max(0, s.duration - 0.1)),
    to = Math.min(s.duration, from + (pose ? 3 : 60));
  try {
    output.textContent = pose
      ? txt("AIを準備しています…", "Loading the pose model…")
      : txt("フレームを確認中…", "Reading frames…");
    const model = pose ? await getPoseModel() : null;
    if (s.abort.signal.aborted) return;
    const count = pose
      ? Math.max(2, Math.min(10, Math.ceil((to - from) * 4)))
      : Math.max(2, Math.min(61, Math.ceil(to - from) + 1));
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 54;
    const ctx = canvas.getContext("2d", { willReadFrequently: true }),
      motion = [],
      sides = [[], []];
    let previous;
    await sampleFrames(
      s,
      from,
      to,
      count,
      (video, at) => {
        if (pose) {
          const people = model.detect(video).landmarks;
          if (people.length !== 1) return;
          const joints =
            focus === "knee"
              ? [
                  [23, 25, 27],
                  [24, 26, 28],
                ]
              : [focus === "right" ? [12, 14, 16] : [11, 13, 15]];
          joints.forEach((ids, side) => {
            if (focus !== "knee" && people[0][ids[2]].y >= people[0][ids[0]].y)
              return;
            const observation = jointObservation(
              people[0],
              ids,
              video.videoWidth,
              video.videoHeight,
            );
            if (observation) sides[side].push({ at, ...observation });
          });
        } else {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          if (previous) {
            let changed = 0;
            for (let i = 0; i < data.length; i += 4)
              if (
                Math.abs(data[i] - previous[i]) +
                  Math.abs(data[i + 1] - previous[i + 1]) +
                  Math.abs(data[i + 2] - previous[i + 2]) >
                62
              )
                changed++;
            const fraction = changed / (canvas.width * canvas.height);
            if (fraction > 0.006 && fraction < 0.65)
              motion.push({ at, score: fraction });
          }
          previous = data;
        }
      },
      (i, n) =>
        (output.textContent =
          txt("フレームを確認中 ", "Reading frames ") + i + "/" + n),
    );
    if (s.abort.signal.aborted) return;
    if (pose) {
      const reliability = (arr) =>
        arr.reduce((sum, p) => sum + p.confidence, 0);
      const observations =
        reliability(sides[0]) >= reliability(sides[1]) ? sides[0] : sides[1];
      const result = {
        from,
        to,
        focus,
        valid: observations.length,
        samples: count,
      };
      if (
        observations.length >=
        (focus === "knee" ? Math.max(2, Math.ceil(count / 2)) : 2)
      ) {
        result.best = observations.reduce((a, b) =>
          (focus === "knee" ? a.angle <= b.angle : a.angle >= b.angle) ? a : b,
        );
        result.min = Math.min(...observations.map((p) => p.angle));
        result.max = Math.max(...observations.map((p) => p.angle));
      }
      s.record.pose = result;
      drawPose(s);
      drawTrace(s);
    } else {
      const peaks = [];
      for (const m of motion.sort((a, b) => b.score - a.score)) {
        if (
          peaks.every(
            (p) => Math.abs(m.at - p.at) >= Math.min(5, (to - from) / 3),
          )
        )
          peaks.push(m);
        if (peaks.length === 3) break;
      }
      s.record.scan = {
        from,
        to,
        samples: count,
        peaks: peaks.sort((a, b) => a.at - b.at),
      };
      drawScan(s);
    }
    persist();
  } catch {
    if (!s.abort.signal.aborted)
      output.textContent = pose
        ? txt(
            "AIを読み込めないか、この形式を分析できません。接続を確認し、MP4で再試行してください。",
            "Couldn’t run the pose model. Check your connection and try a browser-playable MP4.",
          )
        : txt(
            "映像を読み取れませんでした。MP4でお試しください。",
            "Couldn’t read these frames. Try an H.264 MP4.",
          );
  } finally {
    button.disabled = false;
    if (pose && !s.abort.signal.aborted) $("#pose-focus").disabled = false;
  }
}
function sharedURL(id, at = 0) {
  const u = new URL("/", location.origin);
  u.hash = "watch/" + id + (at ? "?t=" + Math.floor(at) : "");
  return u.href;
}
function drawShare(s) {
  const sh = s.record.share;
  const clip = s.record.kind==="reel";
  const duration = Number.isFinite(s.duration) ? s.duration : 0;
  const length = duration.toFixed(1)+txt("秒"," s");
  const scope = clip ? txt("この場面を共有","Share this clip") : txt("動画全体を共有","Share full recording");
  const shareable =
    s.file.size <= shareLimit &&
    ["video/webm", "video/mp4", "video/quicktime"].includes(mediaType(s.file));
  $("#share-box").innerHTML =
    `<h2>${clip ? txt("クリップのプレビュー","Clip preview") : txt("共有する範囲","Choose what to share")}</h2>
    ${!sh && !s.record.transfer ? '<div class="clip-private stack">'+txt("自分だけ · 共有するまで動画はこの端末に残ります。","Private · This stays on your device until you share.")+
      link(txt("非公開のまま動画一覧に戻る","Keep private and return to my library"),"video","link")+'</div>':""}
    ${!clip && duration ? `<details class="share-trim stack"><summary>${txt("この場面を共有","Share this clip")}</summary>
      ${meta(txt("先に端末に短い動画を作成します。元の動画や記録は共有しません。","Make a separate clip on this device. The original and its tags stay private."))}
      <div class="point-fields">
      <label>${txt("開始（秒）","Start (s)")}<input type="number" name="from" step="0.01" min="0" value="0"></label>
      <label>${txt("終了（秒）","End (s)")}<input type="number" name="to" step="0.01" min="0" value="${reelNumber(Math.min(15,duration/2))}"></label></div>
      <label class="field">${txt("残す範囲","Keep in frame")}
        <select name="crop">${options([["full",txt("画面全体","Full frame")],["bottom",txt("下側・音声なし","Bottom · muted")],["top",txt("上側・音声なし","Top · muted")],["left",txt("左側・音声なし","Left · muted")],["right",txt("右側・音声なし","Right · muted")]],"full")}</select></label>
      <div class="crop-preview" hidden>
        <label>${txt("残す割合","Keep")} <output>50%</output><input aria-label="${txt("残す割合","Percentage to keep")}" type="range" name="keep" min="15" max="85" value="50"></label>
        <canvas width="480" height="270"></canvas>
        ${meta(txt("現在のコマです。範囲は固定で、人物を追跡しません。書き出した動画を最後まで確認してください。","Current frame. The crop stays fixed and audio is removed. Check the full exported clip for other people before sharing."))}
      </div>
      <div class="actions"><button type="button" class="btn small clip-preview">${txt("区間を再生","Preview range")}</button>
      <button type="button" class="btn primary clip-create">${txt("書き出して確認","Export & review")}</button></div>
      <p role="status"></p></details>` : ""}
    ${clip && duration ? `<div class="actions"><a href="${esc(s.url)}" download="${esc(s.record.name)}" class="btn small">${txt("保存","Download clip")}</a></div>` : ""}
    ${!clip ? `<details class="share-full stack" ${sh || s.record.transfer ? "open" : ""}><summary>${scope} · ${length}</summary>` : ""}
    <div class="actions">${studioButton(txt("プレビュー","Preview")+" · "+length,"scopepreview")}</div>${sh ? `<p>${clipAudience(sh.audience)}</p><div class="actions">${link(txt("コメントを見る", "Open discussion"), "watch/" + sh.id, "btn primary")}${sh.audience==="public"?link(txt("プロフィール掲載を管理","Manage profile clips"),"share?view=videos","link"):""}${studioButton(txt("共有を停止", "Stop sharing"), "revoke")}</div><label class="field">${txt("共有リンク", "Share link")}<input readonly value="${esc(sharedURL(sh.id))}" onclick="this.select()"></label>` : ""}
    ${sh?.recovery ? '<details><summary>'+txt("非公開の管理リンク","Private removal link")+'</summary>'+meta(txt("このリンクを保存すると別の端末からも共有を停止できます。","Keep this link for yourself to stop sharing from another browser."))+'<input readonly aria-label="Private removal link" onclick="this.select()" value="'+esc(location.origin+location.pathname+"#manage-video/"+sh.id+"?key="+sh.recovery)+'"></details>' : ""}
    ${s.record.transfer ? meta(txt("未完了のアップロードがあります。共有ボタンで再開できます。","An upload is unfinished. Share again to resume."))+studioButton(txt("未完了のアップロードを破棄","Discard unfinished upload"),"discardupload") : ""}
    ${
      shareable
        ? `<form id="publish-recording" class="stack"><label class="field">${txt("表示タイトル", "Display title")}<input name="title" maxlength="120" required value="${esc(sh?.title || s.record.transfer?.title || s.record.name.slice(0, 120))}" ${sh || s.record.transfer ? "readonly" : ""}></label><label class="field">${txt("公開範囲", "Audience")}<select name="audience">${videoAudienceOptions(sh)}</select></label>${s.record.sessionId ? '<label><input type="checkbox" name="includeSession" '+(sh?.sessionId ? 'checked' : '')+'> '+txt("練習会にも掲載する。リンク限定の動画は公開募集ページには表示されません。","Attach to the session. Link-only videos won’t appear on public game pages.")+'</label>' : ''}<p class="meta audience-help"></p>
            <label><input type="checkbox" name="includeTags"> ${txt("記録したポイントも共有する","Include any point tags with this video")}</label>
            ${meta(txt("コーチング内容は非公開です。視聴者は動画にコメントできます。","Coaching stays private. Viewers can comment at a timestamp."))}
            <label hidden><input type="checkbox" name="solo"> ${txt("動画を確認し、自分以外の人が映っていないことを確認しました。","I reviewed the video. Only I appear in it.")}</label>
            <label><input required type="checkbox" name="consent"> ${txt("映っている方から、この範囲での共有に同意を得ました。", "Everyone identifiable in this recording agreed to this audience.")}</label><button class="btn" ${!s.duration ? "disabled" : ""}>${sh ? txt("共有内容を更新", "Update shared review") : scope}</button><p class="meta" role="status"></p></form>`
        : meta(
            txt(
              "4 GBまでのMP4、MOV、WebMに対応しています。大きな動画はハイライトを作成して共有できます。",
              "Share MP4, MOV or WebM up to 4 GiB, or make a shorter highlight here.",
            ),
          )
    }${clip ? "" : "</details>"}`;
  mountClipShare(s);
  const form = s.room.querySelector("#publish-recording");
  if (form) setupVideoAudience(form);
}
async function publishRecording(s, form, fd) {
  if (!s?.record || s.busy || s.reelBusy || !fd.has("consent") ||
      (form.closest(".share-full") && !form.closest(".share-full").open)) return;
  const publish = () => {
    if (!form.isConnected || s.abort.signal.aborted) return;
    if (recordings.sync(s.record)) {
      drawShare(s);
      toast(txt("共有内容が変更されました。もう一度確認してください。", "Sharing changed in another tab. Review it before submitting."));
      return;
    }
    return submitRecording(s, form, fd);
  };
  if (navigator.locks) return navigator.locks.request(recordings.managementKey(s.id), publish);
  return publish();
}
async function submitRecording(s, form, fd) {
  if (!s?.record || !s.duration || s.busy) return;
  s.busy = true;
  const submit = form.querySelector("button"),
    status = form.querySelector("[role=status]");
  submit.disabled = true;
  const audience = fd.get("audience"),
    title = String(fd.get("title")).trim(),
    consent = fd.has("consent");
  let fresh;
  try {
    status.textContent = txt(
      "共有を準備しています…",
      "Preparing shared recording…",
    );
    await liveFetch("session");
    let id = s.record.share?.id;
    if (!id) {
      fresh = s.record.transfer;
      if (!fresh) {
        fresh = await liveFetch("videos", {library:recordings.scope,title,duration:Math.ceil(s.duration),bytes:s.file.size,mime:mediaType(s.file)});
        fresh.title=title;fresh.parts=[];s.record.transfer=fresh;recordings.manage(s.record);
      }
      id=fresh.id;
      if (!fresh.ready && fresh.partSize) {
        const total=Math.ceil(s.file.size/fresh.partSize);
        for(let i=fresh.parts.length;i<total;i++) {
          if (s.abort.signal.aborted) throw Error("paused");
          status.textContent=txt("アップロード中","Uploading part")+" "+(i+1)+"/"+total;
          const chunk=s.file.slice(i*fresh.partSize,Math.min((i+1)*fresh.partSize,s.file.size));
          const res=await fetch("/api/videos/"+id+"/part?n="+(i+1),{method:"POST",body:chunk,signal:s.abort.signal});
          if(!res.ok) throw Error("upload");
          fresh.parts.push(await res.json());recordings.manage(s.record);
        }
        await liveFetch("videos/"+id+"/assemble",{parts:fresh.parts});
      } else if (!fresh.ready) {
        const res=await fetch("/api/videos/"+id+"/media",{method:"POST",headers:{"Content-Type":mediaType(s.file)},body:s.file,signal:s.abort.signal});
        if(!res.ok)throw Error("upload");
      }
      fresh.ready=true;recordings.manage(s.record);
    }
    await liveFetch("videos/" + id + "/publish", {
      audience,
      consent,
      sessionId: fd.has("includeSession") ? s.record.sessionId : null,
      solo: fd.has("solo"),
      tags: !fd.has("includeTags") ? [] : s.record.tags.map(({ kind, at, side, stroke }) => ({
        ...(strokeEligible(kind) && stroke ? { stroke } : {}),
        kind,
        at: Math.floor(at), // Shared metadata uses whole seconds. Local tags retain media time.
        side: side || "player",
      })),
    });
    s.record.share = { id, audience, sessionId:fd.has("includeSession") ? s.record.sessionId : null, title:fresh?.title ?? title, recovery:fresh?.recovery ?? s.record.share?.recovery };
    delete s.record.transfer;
    recordings.manage(s.record);
    if (!s.abort.signal.aborted) drawShare(s);
  } catch (err) {
    if (err.message === "account_changed") {
      location.reload();
      return;
    }
    if (err.message === "session_video_forbidden") {
      status.textContent = txt("練習会への掲載は主催者と参加確定者のみ可能です。参加状況を確認するか、掲載のチェックを外してください。", "Only the host and confirmed players can post to this session. Check your reservation or uncheck the session option to share separately.");
      return;
    }
    if(fresh && !s.abort.signal.aborted) {
      drawShare(s);
      const retry = s.room.querySelector("#publish-recording");
      retry.elements.audience.value = audience;
      setupVideoAudience(retry);
      if (retry.elements.includeSession) retry.elements.includeSession.checked = fd.has("includeSession");
      retry.querySelector("[role=status]").textContent = txt("アップロードが中断されました。共有範囲を確認し、もう一度共有してください。", "Upload interrupted. Check the audience and share again to resume.");
      return;
    }
    status.textContent = txt(
      "共有できませんでした。接続と動画形式を確認して再試行してください。",
      "Sharing failed. Check the connection and file format, then retry.",
    );
  } finally {
    s.busy = false;
    submit.disabled = false;
  }
}
function drawDiscussion(s) {
  const comments = s.shared.comments;
  $("#comments-box").innerHTML =
    "<h2>" +
    txt("この動画のコメント", "Timed discussion") +
    "</h2>" +
    (comments
      .map(
        (c) =>
          '<article class="momentComment">' +
          timestampButton(c.at, c.author) +
          "<p>" +
          esc(c.body) +
          "</p></article>",
      )
      .join("") ||
      meta(
        txt(
          "最初のコメントを書いてみましょう。",
          "Be the first to discuss a moment.",
        ),
      ));
  $("#reply-box").innerHTML =
    `<h2>${txt("この場面にコメント", "Discuss this moment")}</h2>${meta(txt("コメントを書き始めると、その場面の時刻が保存されます。コメントはこの動画の視聴者に表示されます。", "Start a comment at the shot you want to discuss. Everyone with access to the recording can read it."))}<form class="stack" id="video-reply"><label class="field">${txt("表示名", "Display name")}<input name="author" required maxlength="40" autocomplete="nickname" value="${esc(currentPlayer?.name || s.commentAuthor || "")}"></label><label class="field">${txt("コメント", "Comment")}<textarea name="body" required maxlength="400" rows="3"></textarea></label><div class="actions"><span class="meta" data-comment-time></span><button class="btn small" type="button" data-pin-time>${txt("今の再生位置を使う","Use current video time")}</button></div><button class="btn primary">${txt("コメントを投稿", "Post comment")}</button></form>${studioButton(txt("この時刻のリンクをコピー", "Copy link to this moment"), "momentlink")}`;
}
function pinCommentTime(form) {
  const player = reviewSession?.player;
  if (!player) return;
  player.pause();
  form.dataset.at = Math.floor(player.currentTime);
  form.querySelector("[data-comment-time]").textContent = txt("コメントの時刻", "Comment time") + " · " + time(+form.dataset.at);
}
document.addEventListener("focusin", e => {
  const form = e.target.closest("#video-reply");
  if (form && e.target.matches("textarea") && form.dataset.at === undefined) pinCommentTime(form);
});
document.addEventListener("click", e => {
  const button = e.target.closest("[data-pin-time]");
  if (button) pinCommentTime(button.form);
});
document.addEventListener("submit", async (e) => {
  const f = e.target,
    s = reviewSession;
  if (f.id === "publish-recording") {
    e.preventDefault();
    await publishRecording(s, f, new FormData(f));
  }
  if (f.id !== "video-reply" || !s?.shared) return;
  e.preventDefault();
  const submit = f.querySelector("button.primary");
  if (submit.disabled) return;
  const body = Object.fromEntries(new FormData(f));
  body.requestKey = f.dataset.requestKey ||= crypto.randomUUID();
  body.at = Number(f.dataset.at ?? Math.floor(s.player.currentTime));
  submit.disabled = true;
  try {
    await liveFetch("session");
    s.shared = await liveFetch("videos/" + s.id + "/comments", body);
    s.commentAuthor = body.author;
    if (!s.abort.signal.aborted) drawDiscussion(s);
  } catch {
    toast(
      txt("コメントを保存できませんでした。", "Couldn’t save your comment."),
    );
  } finally {
    submit.disabled = false;
  }
});
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-studio]");
  if (!el) return;
  const cmd = el.dataset.studio,
    val = el.dataset.value,
    s = reviewSession;
  if (cmd === "community") return loadCommunity();
  if (cmd === "remove-copy") return removeManagedCopy(el, val);
  if (!s) return;
  if (cmd==="discardupload" && s.record?.transfer && !s.busy) {
    const upload=s.record.transfer;
    try {await liveFetch("videos/"+upload.id+"/remove",{});}
    catch(e){if(e.message!=="not_found"){toast(txt("再試行してください。","Please retry."));return;}}
    delete s.record.transfer;recordings.manage(s.record);drawShare(s);return;
  }
  if (cmd==="scopepreview" && s.record) {
    s.stopMatchClip=null;
    s.player.currentTime=0;
    s.player.scrollIntoView({block:"nearest"});
    s.player.play().catch(()=>{});
    return;
  }
  if (cmd.startsWith("match")) return handleMatchAction(s, cmd, val);
  if (cmd === "seek") {
    s.player.pause();
    s.player.currentTime = Number(val);
    s.player.scrollIntoView({ block: "nearest" });
    return;
  }
  if (cmd === "momentlink") {
    const u = sharedURL(s.id, s.player.currentTime);
    try {
      await navigator.clipboard.writeText(u);
      toast(txt("コピーしました", "Moment link copied"));
    } catch {
      block(
        txt("この場面のリンク", "Link to moment"),
        '<input readonly value="' + esc(u) + '">',
      );
    }
    return;
  }
  if (cmd === "side") {
    s.side = val;
    s.statFilter="";
    drawStats(s);
    return;
  }
  if (!s.record) return;
  if (cmd === "tag" && s.duration && Object.hasOwn(tagNames(), val)) {
    const at = s.player.currentTime,
      side = s.side || "player";
    if (
      !duplicateContact(s.record.tags,at,val,side) &&
      s.record.tags.length < 2000
    )
      s.record.tags.push({
        at,
        kind: val,
        side,
        ...(strokeEligible(val) ? { stroke: $("#manual-stroke").value } : {}),
      });
    else
      return toast(
        txt(
          "同じタグがあるか、上限2,000件に達しました。",
          "Already tagged here or the 2,000-tag limit was reached.",
        ),
      );
    persist();
    s.statFilter="";
    drawStats(s);
  } else if (cmd === "untag") {
    const source = s.record.tags[Number(val)]?.suggestion;
    if (source && s.record.matchDecisions) {
      delete s.record.matchDecisions[source];
      drawMatchQueue(s);
    }
    s.record.tags.splice(Number(val), 1);
    s.refreshPoint?.();
    persist();
    drawStats(s);
  } else if (cmd === "pose" || cmd === "scan")
    await scanRecording(s, cmd === "pose");
  else if (
    cmd === "revoke" &&
    !s.busy &&
    confirm(
      txt(
        "共有を停止して共有先のコメントも削除しますか？",
        "Stop sharing and delete this recording’s shared discussion?",
      ),
    )
  ) {
    s.busy = true;
    el.disabled = true;
    try {
      await liveFetch("videos/" + s.record.share.id + "/remove", {});
      delete s.record.share;
      recordings.manage(s.record);
      if (!s.abort.signal.aborted) drawShare(s);
    } catch {
      toast(txt("共有を停止できませんでした。", "Couldn’t stop sharing."));
    } finally {
      s.busy = false;
      el.disabled = false;
    }
  }
});
