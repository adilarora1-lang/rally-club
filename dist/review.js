const $ = (id) => document.getElementById(id),
  v = $("video"),
  q = new URLSearchParams(location.search);
const source = (t) =>
  mode
    ? 57 + t
    : 5400 + (t < 27 ? 102 + t : t < 50 ? 35 + t - 27 : 377 + t - 50);
let zoom = false;
function zoomUI() {
  $("zoom").hidden = !!mode;
  $("zoom").textContent = tr(
    zoom ? ["Full court", "全体"] : ["Far end", "奥を拡大"],
  );
  v.parentElement.classList.toggle("zoom", zoom);
  v.controls = !zoom;
  change(zoom, $("zoom"));
  $("pause").textContent = tr(
    v.paused ? ["▶  Play", "▶  再生"] : ["Ⅱ  Pause", "Ⅱ  停止"],
  );
}
$("zoom").onclick = () => {
  zoom = !zoom;
  zoomUI();
};
$("pause").onclick = () => {
  if (v.paused) v.play();
  else v.pause();
};
v.onpause = v.onplay = zoomUI;
let ja = q.get("lang") !== "en",
  mode = location.hash === "#singles" ? 0 : 1,
  sel = 0,
  tag = -1,
  loop = false,
  slow = false,
  from = 0,
  to = 0;
const tr = (a) => (Array.isArray(a) ? a[+ja] : a);
const time = (t) =>
  [Math.floor(t / 3600) || null, Math.floor(t / 60) % 60, Math.floor(t % 60)]
    .filter((n) => n != null)
    .map((n) => ("0" + n).slice(-2))
    .join(":");
function change(on, el) {
  el.classList.toggle("on", on);
  el.setAttribute("aria-pressed", !!on);
}
function texts() {
  const d = data[mode];
  zoomUI();
  document.documentElement.lang = ja ? "ja" : "en";
  document.title = tr(d.title) + " • Rally Club";
  const root = "/?lang=" + document.documentElement.lang;
  $("home").href = root;
  $("subtitle").href = $("studio").href = root + "#video";
  $("studio").textContent = tr([
    "Analyse your own video →",
    "自分の動画を分析する →",
  ]);
  v.setAttribute("aria-label", tr(d.title));
  $("slow").setAttribute("aria-label", tr(["Half speed", "半分の速度で再生"]));
  $("failure").textContent = tr([
    "Playback failed. Check your connection and reload.",
    "動画を再生できません。通信環境を確認して再読み込みしてください。",
  ]);
  $("lang").textContent = ja ? "English" : "日本語";
  $("subtitle").textContent = tr(["Video studio", "動画一覧"]);
  $("context").innerHTML =
    "<i></i>" +
    tr(["Video demo", "動画デモ"]) +
    " &nbsp; / &nbsp; " +
    tr(d.context);
  $("title").textContent = tr(d.title);
  $("modes").innerHTML = [data[1], data[0]]
    .map((z) => "<button>" + tr(z.name) + "</button>")
    .join("");
  Array.from($("modes").children).forEach((el, index) => {
    const i = 1 - index;
    change(i === mode, el);
    el.onclick = () => {
      if (i !== mode) {
        location.hash = i ? "practice" : "singles";
      }
    };
  });
  $("stats").innerHTML = d.stats
    .map(
      ([n, en, jp]) =>
        '<div><span class="num">' +
        n +
        "</span><small>" +
        tr([en, jp]) +
        "</small></div>",
    )
    .join("");
  $("replay").textContent = tr(["↻  Replay", "↻  もう一度"]);
  $("loop").textContent = tr(["Loop", "リピート"]);
  $("pickHead").textContent = tr(["Watch these moments", "注目の場面"]);
  $("explore").textContent = tr(d.more);
  $("picks").innerHTML = d.picks
    .map(
      (it, i) =>
        '<button class="choice"><img alt="" src="assets/' +
        d.src +
        i +
        '.jpg"><div>' +
        tr(it.title) +
        "<small>" +
        time(source(it.at)) +
        "  ·  " +
        tr(it.badge) +
        "</small></div></button>",
    )
    .join("");
  Array.from($("picks").children).forEach((el, i) => {
    el.onclick = () => play(i, -1);
  });
  $("note").textContent = tr(d.note);
  $("marks").innerHTML = d.marks
    .map(
      (m, i) =>
        (!mode &&
        (!i || [27, 50].some((t) => d.marks[i - 1].at < t && m.at >= t))
          ? '<div class="group">' +
            tr(d.picks[m.at < 27 ? 0 : m.at < 50 ? 1 : 2].title) +
            "</div>"
          : "") +
        '<button class="' +
        (m.extra ? "extra" : "") +
        '">' +
        time(source(m.at)) +
        " " +
        tr(m.label) +
        "</button>",
    )
    .join("");
  Array.from($("marks").querySelectorAll("button")).forEach((el, i) => {
    el.onclick = () => play(-1, i);
  });
  $("audit").innerHTML =
    "<b>" +
    tr(["What the scanner found", "自動検出と確認結果"]) +
    "</b><p>" +
    tr(d.audit) +
    "</p>";
  $("footer").textContent = tr([
    "Opponent and bystander faces are blurred. Audio removed. Times refer to the original video.",
    "背景の人物の顔をぼかし、音声を削除しています。表示時刻は元動画のものです。",
  ]);
  highlight();
}
function highlight() {
  const d = data[mode],
    it = tag < 0 ? d.picks[sel] : d.marks[tag];
  Array.from($("picks").children).forEach((el, i) => change(i === sel, el));
  Array.from($("marks").querySelectorAll("button")).forEach((el, i) =>
    change(i === tag, el),
  );
  $("cue").innerHTML =
    '<div class="kicker">' +
    tr(["Review note", "見直しのヒント"]) +
    "</div><b>" +
    tr(it.head || d.head) +
    "</b>" +
    tr(it.copy || d.copy);
  from = Math.max(0, it.from ?? it.at - 1.5);
  to = Math.min(d.length, it.to ?? it.at + 1.5);
  change(loop, $("loop"));
  change(slow, $("slow"));
}
function start() {
  const seek = () => {
    v.currentTime = from;
    v.playbackRate = slow ? 0.5 : 1;
  };
  if (v.readyState >= 1) seek();
  else v.onloadedmetadata = seek;
  v.play().catch((e) => {
    if (e.name !== "AbortError") $("failure").hidden = false;
  });
}
function play(i, k) {
  sel = i;
  tag = k;
  highlight();
  start();
  if (v.getBoundingClientRect().top < -30)
    v.parentElement.scrollIntoView({ block: "start" });
}
v.onerror = () => {
  $("failure").hidden = false;
};
function load() {
  v.pause();
  $("failure").hidden = true;
  sel = 0;
  tag = -1;
  loop = false;
  slow = false;
  zoom = false;
  const d = data[mode];
  texts();
  v.poster = "assets/" + d.src + "0.jpg";
  v.src = "assets/" + d.src + ".mp4";
  v.onloadedmetadata = () => {
    v.currentTime = mode ? d.picks[0].at - 0.15 : 2.13;
    v.playbackRate = 1;
  };
}
v.ontimeupdate = () => {
  $("clock").textContent = time(source(v.currentTime));
  if (loop && v.currentTime >= to && !v.paused) v.currentTime = from;
  else if (
    tag >= 0 &&
    !loop &&
    v.currentTime >= to &&
    !v.paused &&
    v.currentTime < to + 0.42
  )
    v.pause();
  else if (!mode && !loop && tag < 0 && v.readyState > 1) {
    let i = v.currentTime < 27 ? 0 : v.currentTime < 50 ? 1 : 2;
    if (sel !== i) {
      sel = i;
      highlight();
    }
  }
};
v.onended = () => {
  if (loop) start();
};
$("replay").onclick = start;
$("loop").onclick = () => {
  loop = !loop;
  highlight();
  if (loop) start();
};
$("slow").onclick = () => {
  slow = !slow;
  v.playbackRate = slow ? 0.5 : 1;
  change(slow, $("slow"));
  if (v.paused) start();
};
$("lang").onclick = () => {
  ja = !ja;
  history.replaceState(null, "", "?lang=" + (ja ? "ja" : "en") + location.hash);
  texts();
};
window.onhashchange = () => {
  mode = location.hash === "#singles" ? 0 : 1;
  load();
};
load();
