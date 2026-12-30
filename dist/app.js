"use strict";
const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ],
  );
const txt = (j, e) => (lang === "ja" ? j : e);
const key = "rally-club-demo-v1";
let state = {};
try {
  state = JSON.parse(localStorage.getItem(key) || "{}");
  // Pre-account recordings were owned by the original guest browser.
  if (state.uploads) {
    recordingLibrary(localStorage, "guest").migrate(state.uploads);
    delete state.uploads;
    localStorage.setItem(key, JSON.stringify(state));
  }
} catch {
  // Keep the old snapshot intact if the library could not be migrated.
}
const migrationPending = !!state.uploads;
Object.defineProperty(state, "uploads", { value: [], writable: true, enumerable: false });
const linkLanguage = new URLSearchParams(location.search).get("lang");
let lang = ["ja", "en"].includes(linkLanguage) ? linkLanguage : state.lang === "en" ? "en" : "ja",
  tab = "season",
  filter = "all",
  selected = 0,
  edits = [],
  matchTime = 0,
  editPrompt = "",
  gameFilters = {},
  pendingLeague = null,
  uploadedURL = "",
  practiceURL = "";
const people = ["Adil", "Hana", "Miki", "Ren", "Kenji", "Sora", "Nao", "Yui"];
const lengths = [12, 5, 8, 5, 10, 5, 7, 5],
  types = [
    "rally",
    "fault",
    "winner",
    "fault",
    "rally",
    "fault",
    "winner",
    "fault",
  ];
const start = (i) => lengths.slice(0, i).reduce((a, b) => a + b, 0);
const pointName = (i) =>
  types[i] === "fault"
    ? txt("ダブルフォルト", "Double fault")
    : types[i] === "winner"
      ? txt("ウィナー", "Winner")
      : txt("ラリー", "Rally");
const time = (s) =>
  Math.floor(s / 60) + ":" + String(Math.floor(s) % 60).padStart(2, "0");
const route = () => location.hash.slice(1).split("?")[0] || "welcome";
const qs = () => new URLSearchParams(location.hash.split("?")[1] || "");
function persist() {
  state.lang = lang;
  try {
    if (migrationPending) throw Error("migration_pending");
    recordings?.save(state.uploads);
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    toast(txt("この端末に保存できません", "Device storage unavailable"));
  }
}
function go(id) {
  if (location.hash === "#" + id) render();
  else location.hash = id;
}
function toast(v) {
  $("#toast").textContent = v;
  $("#toast").classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("#toast").classList.remove("show"), 3500);
}
function block(title, html) {
  $("#modal").innerHTML =
    '<div class="sectionhead"><h2 id="modal-title">' +
    title +
    '</h2><button class="x" data-a="close" aria-label="' +
    txt("閉じる", "Close") +
    '">×</button></div>' +
    html;
  $("#dialog").setAttribute("aria-labelledby", "modal-title");
  if (!$("#dialog").open) $("#dialog").showModal();
}
function closeModal() {
  if ($("#dialog").open) $("#dialog").close();
}
const btn = (label, a, cls = "", arg = "") =>
  '<button type="button" class="btn ' +
  cls +
  '" data-a="' +
  a +
  '" data-v="' +
  esc(arg) +
  '">' +
  label +
  "</button>";
const action = (label, a, v = "") =>
  '<button type="button" class="link" data-a="' +
  a +
  '" data-v="' +
  esc(v) +
  '">' +
  label +
  "</button>";
function scopedRoute(to) {
  if (!to.startsWith("match/") || to.includes("?")) return to;
  const l = season();
  if (l.online) return "season/" + l.id + "/" + to;
  return to + "?season=" + (l.id === demoId ? "demo" : enc(leaguePayload(l)));
}
const link = (label, to, cls = "btn") =>
  '<a class="' +
  cls +
  '" href="#' +
  esc(scopedRoute(to)) +
  '">' +
  label +
  "</a>";
const meta = (s) => '<p class="meta">' + s + "</p>";
const enc = (obj) =>
  btoa(
    Array.from(new TextEncoder().encode(JSON.stringify(obj)), (c) =>
      String.fromCharCode(c),
    ).join(""),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
function decode(s) {
  try {
    if (!s || s.length > 12000) return null;
    return JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(
          atob(s.replaceAll("-", "+").replaceAll("_", "/")),
          (c) => c.charCodeAt(0),
        ),
      ),
    );
  } catch {
    return null;
  }
}
function validLeague(v) {
  return (
    v &&
    typeof v.name === "string" &&
    v.name.length <= 60 &&
    typeof v.club === "string" &&
    v.club.length <= 60 &&
    Array.isArray(v.people) &&
    v.people.length === 8 &&
    v.people.every(
      (n) => typeof n === "string" && n.length > 0 && n.length <= 25,
    ) &&
    new Set(v.people).size === 8 &&
    [
      ["venue", 80],
      ["court", 30],
      ["meeting", 160],
      ["details", 500],
    ].every(
      ([key, limit]) =>
        v[key] === undefined ||
        (typeof v[key] === "string" && v[key].length <= limit),
    ) &&
    /^\d{4}-\d{2}-\d{2}$/.test(v.date) &&
    Number.isFinite(Date.parse(v.date))
  );
}
function localDate(date, days = 0) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function dayLabel(date) {
  return new Intl.DateTimeFormat(lang === "ja" ? "ja-JP" : "en-GB", {
    month: "short",
    day: "numeric",
    weekday: "short",
    timeZone: "Asia/Tokyo",
  }).format(new Date(date + "T02:00:00Z"));
}
const demoId = "setagaya";
function season() {
  const sample = route().startsWith("match/") && qs().get("season") === "demo";
  const id = sample ? demoId : state.activeLeague || demoId;
  return (
    state.leagues?.[id] || {
      name: txt("世田谷シングルス", "Setagaya Singles"),
      club: txt("世田谷テニスサークル", "Setagaya Tennis Circle"),
      people,
      date: "2026-04-04",
      id: demoId,
    }
  );
}
function clubKey() {
  return state.currentClub || (season().id === demoId ? demoId : season().club);
}
function fixtures(l = season()) {
  return leaguePairs(l.people).map(({id, a, b, r}) => {
      let entry = state.results?.[l.id + "/" + id];
      if (!entry && l.id === demoId && r <= 3) {
        let order = [
          "Yui",
          "Adil",
          "Kenji",
          "Hana",
          "Ren",
          "Miki",
          "Sora",
          "Nao",
        ];
        let aWins = order.indexOf(a) < order.indexOf(b);
        entry = {
          confirmed: true,
          sets: aWins ? "6-4 6-3" : "4-6 3-6",
          winner: aWins ? a : b,
        };
      }
      return {id, a, b, r, date: localDate(l.date, (r - 1) * 7), entry};
  });
}
function standings(l = season()) {
  return leagueRanks(l.people, fixtures(l));
}
function finals(l) {
  return leagueFinals(l.people, fixtures(l)).map(f => ({
    ...f, date: localDate(l.date, 35), entry: state.results?.[l.id + "/" + f.id],
  }));
}
function nextFixture(l, player) {
  return [...fixtures(l), ...finals(l)].find(
    f => !f.entry?.confirmed && (f.a === player || f.b === player),
  );
}
const demoTag = () =>
  '<span class="demoTag">' + txt("デモシーズン", "Demo season") + "</span>";
function nav(mobile = false) {
  const page = route().split("/")[0];
  const items = [
    ["home", "⌂", txt("ホーム", "Home"), ["welcome"]],
    ["play", "◎", txt("プレー", "Play"), ["live","session","alerts","clubs","club","league","league-preview","season","invite"]],
    ["improve", "▷", txt("上達", "Improve"), ["recording","video","technique"]],
    ["share", "♧", txt("仲間", "Share"), ["watch","players","player","friends","groups"]],
    ["profile", "◴", txt("マイ記録", "My game"), ["account"]],
  ];
  return items.map(([id, icon, label, related]) => {
    const current = page === id || related.includes(page);
    return `<a href="#${id}"${current ? ' class="on" aria-current="page"' : ""}>${mobile ? `<span class="navicon" aria-hidden="true">${icon}</span>` : ""}${label}</a>`;
  }).join("");
}
let afterNavigate = null;
function chrome() {
  document.documentElement.lang = lang;
  const description = $('meta[name="description"]');
  if (description) description.content = txt(
    "東京でレベルの合うテニス仲間を探して、試合を企画。動画とスタッツでプレーを振り返ろう。",
    "Find tennis partners at your level in Tokyo, organise games with friends and replay your shots alongside your match stats."
  );
  $(".skip").textContent = txt("本文へ移動", "Skip to content");
  $("#mobile").setAttribute("aria-label", txt("メインメニュー", "Main navigation"));
  $("#header").innerHTML = `<div class="shell top">
    <a class="brand" href="#welcome" aria-label="Rally Club"><img src="assets/mark.svg" alt=""><span>RALLY CLUB</span></a>
    <nav>${nav()}</nav>
    <div class="tools">
      <div class="langs">
        <button data-a="lang" data-v="ja" lang="ja" aria-pressed="${lang === "ja"}" aria-label="日本語">JP</button>
        <button data-a="lang" data-v="en" lang="en" aria-pressed="${lang === "en"}" aria-label="English">EN</button>
      </div>
      ${link(accountLabel(), "account", "link accountNav")}
      ${btn(txt("募集する", "Organise"), "postoptions", "primary small")}
    </div></div>`;
  $("#mobile").innerHTML = '<div class="bottom">' + nav(true) + "</div>";
  $("#footer").innerHTML =
    '<div class="shell footer"><a class="brand" href="#welcome"><img src="assets/mark.svg" alt="">RALLY CLUB</a><div class="actions">' +
    action(txt("Rally Clubについて", "About Rally Club"), "about") +
    link(txt("リーグ", "Leagues"),"clubs","link") +
    link(txt("動画を分析", "Analyse a video"), "video", "link") +
    "</div></div>";
}
function courtArt() {
  return '<div class="courtart" aria-hidden="true"><svg viewBox="0 0 200 150"><g stroke="#e3eacd" fill="none" stroke-width="2"><path d="M13 20h174v110H13zM13 33h174M13 117h174M100 15v120M55 33v84M145 33v84M55 75h90"/></g><circle cx="75" cy="55" r="5" fill="#ddf45b"/></svg></div>';
}
function table(l = season(), short = false) {
  return (
    '<table class="table"><thead><tr><th>#</th><th>' +
    txt("選手", "Player") +
    "</th><th>" +
    txt("勝", "W") +
    "</th><th>" +
    txt("敗", "L") +
    "</th></tr></thead><tbody>" +
    standings(l)
      .slice(0, short ? 4 : 8)
      .map(
        (r, i) =>
          '<tr class="' +
          (r.n === (state.person || "Adil") ? "you" : "") +
          '"><td>' +
          (i + 1) +
          "</td><td>" +
          esc(r.n) +
          "</td><td>" +
          r.w +
          "</td><td>" +
          r.l +
          "</td></tr>",
      )
      .join("") +
    "</tbody></table>"
  );
}
function heading(label, body = "") {
  return '<div class="pageTop"><h1>' + label + "</h1>" + body + "</div>";
}
function leagueCard() {
  return (
    '<div class="card leaguecard"><div class="pad">' +
    demoTag() +
    '<h2 class="marg">' +
    txt("世田谷シングルス", "Setagaya Singles") +
    "</h2>" +
    meta(txt("春リーグ · 8人 · 全6週", "Spring league · 8 players · 6 weeks")) +
    '<div class="actions">' +
    action(txt("デモリーグを見る", "Explore a demo league"), "demo") +
    "</div></div>" +
    courtArt() +
    "</div>"
  );
}
function videoDemoLinks(primary="primary") {
  return `<a class="btn ${primary}" href="review.html?lang=${lang}#practice">${txt("練習デモを見る","Practice demo")}</a>
  <a class="btn ${primary==="ghost"?"ghost":""}" href="review.html?lang=${lang}#singles">${txt("試合デモを見る","Singles demo")}</a>`;
}
function replayCard() {
  return `<div class="card pad stack"><h3>${txt("動画で振り返る","Video review")}</h3>
    <div class="actions">${videoDemoLinks()}</div></div>`;
}
let finderOwner = "";
function recentFinderFilters() {
  if (finderOwner==="guest") return state.prefs;
  if (finderOwner) {
    try { return JSON.parse(sessionStorage.getItem("finder:"+finderOwner)); } catch {}
  }
}
function currentFinderFilters() {
  const today=tokyoToday(), weekend=weekendDates(today);
  if (!Object.keys(gameFilters).length) {
    gameFilters = {area:"",level:"",when:"",...(recentFinderFilters() || {})};
    gameFilters.weekend = gameFilters.weekend === weekend[1];
  }
  gameFilters.level = tennisLevel(gameFilters.level);
  if (gameFilters.date && gameFilters.date < today) gameFilters.date = "";
  return gameFilters;
}
function saveFinderFilters() {
  const recent = {...gameFilters, weekend:gameFilters.weekend && weekendDates(tokyoToday())[1]};
  if (finderOwner==="guest") {
    state.prefs=recent;
    persist();
  } else if (finderOwner) {
    try { sessionStorage.setItem("finder:"+finderOwner, JSON.stringify(recent)); } catch {}
  }
}
function finderTimeOptions() {
  return [["",txt("いつでも","Any time")],["am",txt("午前","Morning")],
    ["afternoon",txt("午後 12〜18時","Afternoon")],["evening",txt("夜 18時〜","Evening")]];
}
function homeFilterSummary() {
  return filterDescription() ? meta(esc(filterDescription())) + action(txt("条件をクリア","Clear filters"),"broaden","all") : "";
}
function gameShelf() {
  const featuredFormat=currentFinderFilters().format || "all";
  const choices = [
    ["all", txt("全種目", "All formats")],
    ["practice",sessionFormat("practice")],
    ["singles", fmt("singles")],
    ["doubles", fmt("doubles")],
  ];
  return `<section class="section homeShelf" aria-labelledby="nearby-title">
    <div class="sectionhead wrap">
      <h2 id="nearby-title">${txt("東京のテニス募集", "Upcoming games in Tokyo")}</h2>
      <div class="actions">${link(txt("条件で探す", "All filters"), "play", "link")}${link(txt("練習相手を探す", "Find a hitting partner"), "players", "link")}</div>
    </div>
    <div class="chips shelfchips">${choices.map(([v, label]) => `<button type="button" class="chip ${featuredFormat === v ? "on" : ""}" data-a="featured" data-v="${v}" aria-pressed="${featuredFormat === v}">${label}</button>`).join("")}</div>
    <div id="home-filter-summary">${homeFilterSummary()}</div>
    ${publicGameList("preview")}
  </section>`;
}
function refreshShelf() {
  for (const chip of document.querySelectorAll(".shelfchips button")) {
    const selected = chip.dataset.v === (gameFilters.format||"all");
    chip.classList.toggle("on", selected);
    chip.setAttribute("aria-pressed",String(selected));
  }
  if ($("#home-filter-summary")) $("#home-filter-summary").innerHTML=homeFilterSummary();
  loadPublicGames();
}
function homeHero() {
  return `<section class="hero"><div class="heroText">
    <div class="purpose-switch" role="group" aria-label="${txt("楽しみ方","Explore Rally Club")}">
      ${[txt("プレー","Play"),txt("上達","Improve"),txt("仲間","Share")].map((name,i)=>`<button type="button" data-purpose="${i}" aria-pressed="${!i}">${name}</button>`).join("")}
    </div>
    <div data-purpose-panel="0">
    <h1 class="heroTitle">${txt("東京でテニス。","Tennis in Tokyo,")} <span>${txt("レベルの合う人と。","at your level.")}</span></h1>
    <p>${txt("仕事帰りに一人で参加。週末は友だちとダブルス。試合の動画を見返せば、次に練習したいことが見えてくる。","Join a game after work or organise weekend doubles with friends. Replay your rallies to see what to practise next.")}</p>
    <div class="heroActions">
      ${link(txt("募集を探す", "Find a game") + '<small id="finder-home-count" aria-live="polite"></small><span aria-hidden="true">→</span>', "play", "btn lime")}
      ${btn(txt("参加者を募集する", "Organise a game"), "postoptions", "ghost")}
      ${link(txt("動画で振り返る", "Analyse my game"), "video", "btn ghost")}
    </div>
    </div>
    <div data-purpose-panel="1" hidden>
      <h1 class="heroTitle">${txt("どのショットで","Which shots")} <span>${txt("失点してる？","cost you points?")}</span></h1>
      <p>${txt("試合動画からラリーの候補を見つけます。ミスやウィナーを記録したら、スタッツからその一球を再生。動画は共有するまで非公開です。","Review the rallies we find in your video. Mark winners and errors, then replay them from your stats. Videos are private until shared.")}</p>
      <div class="heroActions">${link(txt("自分のプレーを振り返る","Review my game"),"improve","btn lime")}${videoDemoLinks("ghost")}</div>
    </div>
    <div data-purpose-panel="2" hidden>
      <h1 class="heroTitle">${txt("来週も一緒に","Same time")} <span>${txt("打ちませんか？","next week?")}</span></h1>
      <p>${txt("友だちとチームを作って、次の試合を企画しよう。スコアをシェアしたり、動画でフォームの相談もできます。","Start a team with friends and plan your next game. Post a score or share a clip of your swing for feedback.")}</p>
      <div class="heroActions">${link(txt("仲間とシェア","Share with friends"),"share","btn lime")}${link(txt("選手を探す","Find players"),"players","btn ghost")}${link(txt("友だち","My friends"),"friends","btn ghost")}</div>
    </div>
  </div><div class="photo" role="img" aria-label="${txt("東京スカイツリーを背景に、男子ダブルスでサーブを打つ選手とリターンを待つ相手ペア", "A player serves in a men's doubles match with Tokyo Skytree beyond the court.")}"></div></section>`;
}

function mountPurposeSwitch() {
  const hero=$(".hero");
  if(!hero)return;
  let active=0,down;
  const photo=hero.querySelector(".photo"),original=photo.getAttribute("aria-label");
  function show(i){
    active=i;
    hero.dataset.purposeView=i;
    hero.querySelectorAll("[data-purpose-panel]").forEach(el=>el.hidden=+el.dataset.purposePanel!==i);
    hero.querySelectorAll("[data-purpose]").forEach(el=>el.setAttribute("aria-pressed",String(+el.dataset.purpose===i)));
    photo.setAttribute("aria-label",[original,txt("練習動画のレビュー","Reviewing a practice recording"),txt("テニス仲間","Tennis friends")][i]);
  }
  hero.querySelectorAll("[data-purpose]").forEach(b=>b.onclick=()=>show(+b.dataset.purpose));
  hero.ontouchstart=e=>{down=e.touches.length===1?e.touches[0]:null};
  hero.ontouchend=e=>{
    if(!down)return;
    const dx=e.changedTouches[0].clientX-down.clientX,dy=e.changedTouches[0].clientY-down.clientY;
    down=null;
    if(Math.abs(dx)>60 && Math.abs(dx)>Math.abs(dy)*2)show((active+(dx<0?1:2))%3);
  };
}

// Use the practice invitation's tab-only state and actions. No live session ID or request.
function waitlistPreview() {
  const step = {
    full: [txt("満員です。キャンセル待ちに登録してみましょう。", "Court A is full. Join the waitlist to try it out."), "join", txt("キャンセル待ちに登録", "Join waitlist")],
    waiting: [txt("あなたは1番目です。1人がキャンセルしたら？", "You’re first in line. What if a player drops out?"), "release", txt("キャンセルを試す", "Simulate a cancellation")],
    offered: [txt("空いた枠を確保中です。参加するか選んでください。", "A place is held for you. Accept it or pass it on."), "accept", txt("参加を確定", "Accept place")],
    confirmed: [txt("参加が確定しました。実際の予約はありません。", "You’re in. This demo made no real booking."), "restart", txt("最初から試す", "Start again")],
    open: [txt("1枠空いています。", "One place is open."), "join", txt("この枠に参加", "Reserve a place")],
  }[demoBooking];
  return `<div class="homeWait card pad stack" id="session-demo">
    <span class="demoTag">${txt("デモ · 予約は行いません", "Demo · No real booking")}</span>
    <h3>${txt("用賀 · コートA", "Yoga · Court A")} · 09:00–10:00</h3>
    <p id="demo-status" tabindex="-1" role="status">${step[0]}</p>
    <div class="actions">${sessionAction(step[1],step[2],"primary")}
      ${demoBooking === "offered" ? sessionAction("leave",txt("辞退する","Decline")) : ""}
      ${demoBooking === "waiting" ? sessionAction("leave",txt("キャンセル待ちをやめる","Leave waitlist")) : ""}
    </div>
  </div>`;
}
function organisePreview() {
  return `<section class="section homeStory"><div class="stack">
    <h2>${txt("コートが取れたら、LINEで招待", "Got a court? Invite friends on LINE.")}</h2>
    <p>${txt("リンクひとつで参加もキャンセル待ちも。空きが出たら、順番待ちの先頭の人が参加を決めるまで、最長30分間その枠を確保します。", "Send one link to your group. Friends can join or get on the waitlist if it’s full. When someone cancels, the first person in line gets up to 30 minutes to take the spot.")}</p>
    <div class="actions">${link(txt("キャンセル待ちを試す", "Try the waitlist"),"session/demo")}${link(txt("リーグに参加・作成", "Join or start a league"),"clubs","link")}</div>
  </div>${waitlistPreview()}</section>`;
}
const practiceJumps = [0, 12, 17];
const practiceLabel = i => [txt("1本目","First swing"),txt("低い打点","Low ball"),txt("ワイド","Wide ball")][i];
function analysisPreview() {
  return `<section class="section homeStory">
    <div class="stack">
      <h2>${txt("低い球、打点はどこ？","Where do you make contact on a low backhand?")}</h2>
      <p>${txt("練習デモでは、バックハンド30本から見たい一球を選べます。低い球と外に振られたときの打点を、スローで見比べてみよう。","The practice demo lets you replay any of 30 backhands. Compare a low ball and a wide one at half speed. How far in front does the player make contact?")}</p>
      <div class="actions">${videoDemoLinks()}</div>
    </div>
    <div class="exampleReplay card">
      <video controls playsinline muted preload="none" poster="assets/backhands0.jpg" aria-label="${txt("バックハンドの練習動画","Backhand practice")}" src="assets/backhands.mp4"></video>
      <div class="pad stack"><h3>${txt("練習デモ · バックハンド","Practice demo · Backhands")}</h3>
        <div class="actions">${practiceJumps.map((t,i)=>btn(time(t)+" · "+practiceLabel(i),"previewpoint","small",i)).join("")}</div>
        <p class="meta" role="status">${txt("場面を選んで再生。音声はありません。","Pick a moment to replay. Video has no sound.")}</p>
      </div>
    </div></section>`;
}
function playExamplePoint(i) {
  const player = $(".exampleReplay video");
  if (!player || ![0,1,2].includes(i)) return;
  player.currentTime = practiceJumps[i];
  const status = $(".exampleReplay [role=status]");
  status.textContent = practiceLabel(i) + " · " + time(practiceJumps[i]);
  player.play().catch(() => {
    status.textContent = txt("動画の再生ボタンを押してください。", "Use the video’s play button to start.");
  });
}
function welcome() {
  const joined = allGames().filter(g => g.date >= tokyoToday() && state.joined?.[g.id]);
  return homeHero() + gameShelf() + analysisPreview() + organisePreview() + `
    <section class="section stack moreDemos"><h2>${txt("リーグ戦のデモ","Explore a sample league")}</h2>
      <div class="actions">${action(txt("参加者のホーム画面", "View a player’s home page"),"member")}${action(txt("リーグ順位・日程","League standings and fixtures"),"demo")}</div>
      ${joined.length ? `<details class="sampleGames"><summary>${txt("参加予定のデモ","Your demo games")}</summary>${gameRows(joined)}</details>` : ""}
    </section>`;
}
function home() {
  if (!state.viewMemberDemo || season().id !== demoId) return welcome();
  const l = season(),
    player = l.online ? (sharedSeason?.league.id === l.id ? sharedSeason.player : null) : state.person || "Adil",
    f = nextFixture(l, player),
    ready = f && (!state.currentClub || state.currentClub === l.club);
  return (
    heading(txt("ホーム", "Home"), meta(esc(l.club))) +
    '<div class="twocol"><div class="card pad softcard stack"><div class="label">' +
    txt("デモ · 次の試合", "DEMO · NEXT MATCH") +
    "</div><h2>" +
    (ready
      ? esc(f.a) + " vs " + esc(f.b)
      : txt("次の対戦は未定です", "No upcoming fixture")) +
    "</h2>" +
    meta(
      ready
        ? dayLabel(f.date) +
            (l.id === demoId
              ? " · 09:00 · " + txt("用賀", "Yoga")
              : l.venue
                ? " · " + esc(l.venue)
                : "")
        : "",
    ) +
    (ready
      ? link(txt("試合を開く", "Open match"), "match/" + f.id, "btn primary")
      : link(txt("ゲームを探す", "Find a game"), "play", "btn primary")) +
    '</div><div class="card pad"><div class="sectionhead"><h3>' +
    esc(l.name) +
    "</h3>" +
    link(txt("全順位", "Standings"), "club", "link") +
    "</div>" +
    table(l, true) +
    '</div></div><section class="section"><div class="sectionhead"><h2>' +
    txt("クラブの新着", "From your club") +
    "</h2></div>" +
    replayCard() +
    '</section><section class="section"><div class="sectionhead"><h2>' +
    txt("近くのゲーム", "Open games near you") +
    "</h2>" +
    link(txt("すべて見る", "View all"), "play", "link") +
    "</div>" +
    publicGameList("nearby") +
    "</section>"
  );
}
function clubs() {
  const saved = Object.values(state.leagues || {}).filter(l => l.online);
  return heading(txt("リーグ", "Leagues")) + `
    <div class="twocol leagueLanding">
      <section class="card pad stack invitePanel">
        <h2>${txt("招待リンクで参加", "Join with an invitation")}</h2>
        <p>${txt("主催者から届いた自分専用のリンクを開くか、下に貼り付けてください。順位表のリンクは観戦用です。", "Open your personal link from the organiser or paste it below. A standings link is for viewing only.")}</p>
        <form id="league-invite" class="stack">
          <label class="field">${txt("選手用の招待リンク", "Player invitation link")}
            <input required name="invitation" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="invite-error" placeholder="https://…">
          </label>
          <p id="invite-error" role="alert"></p>
          <button class="btn primary">${txt("招待内容を確認", "Review invitation")}</button>
        </form>
      </section>
      <div class="stack"><section class="card pad">
        <h2>${txt("リーグを主催", "Run a league")}</h2>
        ${meta(txt("8人で6週間。日程を作成し、各選手に招待リンクを送ります。", "Eight players, six weeks. Create fixtures and invite each player individually."))}
        ${btn(txt("リーグを作成", "Create a league"), "league")}
      </section>${leagueCard()}</div>
    </div>
    <section class="section stack">
      <h2>${txt("マイリーグとクラブ", "Your leagues and clubs")}</h2>
      ${saved.map(l => `<div class="listrow">${link(esc(l.name), "season/" + l.id, "link")}</div>`).join("")}
      ${(state.clubs || []).map(c => `<div class="listrow">${action(esc(c), "openclub", c)}</div>`).join("")}
      ${btn(txt("クラブを作成", "Create a club"), "newclub", "small")}
    </section>`;
}

function fixtureRow(f) {
  return (
    '<div class="row listrow"><div><strong>' +
    esc(f.a) +
    " · " +
    esc(f.b) +
    "</strong>" +
    meta(
      dayLabel(f.date) +
        " · " +
        (f.entry?.confirmed
          ? esc(f.entry.sets)
          : f.entry
            ? txt("確認待ち", "Pending confirmation")
            : txt("予定", "Scheduled")),
    ) +
    "</div>" +
    link(txt("試合", "Match"), "match/" + f.id, "btn small") +
    "</div>"
  );
}
function club() {
  const l = season(),
    current = state.currentClub || l.club,
    hasSeason = current === l.club || (!state.currentClub && l.id === demoId);
  let body = "";
  if (tab === "season")
    body = hasSeason
      ? '<div class="twocol"><div class="card pad"><div class="sectionhead"><h2>' +
        esc(l.name) +
        "</h2>" +
        action(txt("招待リンク", "Invite link"), "invite") +
        (l.id!==demoId && !l.online ? btn(txt("共有リーグに移行","Create shared copy"),"migrateleague","small") : "") +
        "</div>" +
        table(l) +
        '</div><div class="card pad stack"><h2>' +
        txt("試合日程", "Fixtures") +
        "</h2>" +
        fixtures(l)
          .filter((f) => f.r === Number(state.round || 4))
          .map(fixtureRow)
          .join("") +
        '<label class="field">' +
        txt("ラウンド", "Round") +
        '<select id="round">' +
        [1, 2, 3, 4, 5]
          .map(
            (r) =>
              "<option " +
              (r === Number(state.round || 4) ? "selected" : "") +
              ">" +
              r +
              "</option>",
          )
          .join("") +
        "</select></label><h3>" +
        txt("順位決定戦", "Finals day") +
        "</h3>" +
        meta(
          dayLabel(localDate(l.date, 35)) +
            " · " +
            txt(
              "上位2名が決勝へ。他の選手も順位決定戦に参加。",
              "The top two play the final. Remaining players play placement matches.",
            ),
        ) +
        finals(l).map(fixtureRow).join("") +
        "</div></div>"
      : '<div class="card pad stack"><h2>' +
        txt("最初のリーグを作ろう", "Start your first league") +
        "</h2>" +
        btn(txt("リーグを作成", "Create league"), "league", "primary") +
        "</div>";
  if (tab === "games")
    body =
      '<div class="card pad"><div class="sectionhead"><h2>' +
      txt("クラブゲーム", "Club games") +
      "</h2>" +
      btn(txt("参加者を募集する", "Organise a game"), "postgame", "small") +
      "</div>" +
      gameRows(
        allGames().filter(
          (g) =>
            g.club === clubKey() || (!g.club && hasSeason && l.id === demoId),
        ),
      ) +
      "</div>";
  if (tab === "video")
    body =
      '<div class="stack">' +
      (hasSeason && l.id === demoId ? replayCard() : "") +
      (state.shares || [])
        .filter((s) => s.audience === "club" && s.club === clubKey())
        .map(
          (s) =>
            '<div class="card pad">' +
            action(esc(s.title), "savedreel", s.id) +
            "</div>",
        )
        .join("") +
      btn(txt("試合動画を選ぶ", "Choose a match video"), "upload") +
      "</div>";
  if (tab === "members")
    body =
      '<div class="card pad"><h2>' +
      txt("メンバー", "Members") +
      '</h2><div class="memberlist marg">' +
      (hasSeason ? l.people : [state.person || "Adil"])
        .map(
          (n, i) =>
            '<span class="pill">' +
            (hasSeason && l.id === demoId
              ? '<img class="avatar" alt="" src="assets/member-' + i + '.jpg">'
              : '<b class="avatar av' +
                (i % 4) +
                '">' +
                esc(n.slice(0, 1)) +
                "</b>") +
            esc(n) +
            "</span>",
        )
        .join("") +
      "</div></div>";
  return (
    '<div class="pageTop"><div class="cover"><div><span class="demoTag">' +
    txt("デモクラブ", "Demo club") +
    '</span><h1 class="marg">' +
    esc(current) +
    "</h1>" +
    meta("") +
    "</div>" +
    btn(txt("リーグを作成", "Create league"), "league", "lime") +
    '</div></div><div class="tabs" role="navigation">' +
    [
      ["season", "シーズン", "Season"],
      ["games", "ゲーム", "Games"],
      ["video", "動画", "Video"],
      ["members", "メンバー", "Members"],
    ]
      .map(
        ([id, j, e]) =>
          '<button class="' +
          (tab === id ? "on" : "") +
          '" data-a="tab" data-v="' +
          id +
          '">' +
          txt(j, e) +
          "</button>",
      )
      .join("") +
    "</div>" +
    body
  );
}
function createClub() {
  block(
    txt("クラブを作成", "Create a club"),
    '<form id="clubform" class="stack"><label class="field">' +
      txt("クラブ名", "Club name") +
      '<input name="club" maxlength="60" required placeholder="' +
      txt("例：用賀テニスサークル", "e.g. Yoga Tennis Circle") +
      '"></label><label class="field">' +
      txt("あなたの名前", "Your name") +
      '<input name="person" maxlength="25" value="' +
      esc(state.person || "Adil") +
      '" required></label><p class="notice">' +
      txt(
        "デモの変更はこのブラウザに保存されます。",
        "Demo changes are saved in this browser.",
      ) +
      '</p><button class="btn primary">' +
      txt("作成", "Create club") +
      "</button></form>",
  );
}
function leagueForm() {
  const member = currentPlayer?.name || state.person || "";
  return (
    heading(
      txt("リーグを作成", "Create a league"),
      meta(txt("シングルス · 8人 · 6週間", "Singles · 8 players · 6 weeks")),
    ) +
    '<form id="leagueform" class="card pad stack"><label class="field">' +
    txt("クラブ名", "Club name") +
    '<input name="club" required maxlength="60" value="' + esc(state.currentClub || "") +
    '" placeholder="' + txt("例：用賀テニスサークル", "e.g. Yoga Tennis Circle") +
    '"></label><div class="grid2"><label class="field">' +
    txt("リーグ名", "League name") +
    '<input name="name" maxlength="60" value="' +
    txt("春のシングルス", "Spring Singles") +
    '" required></label><label class="field">' +
    txt("開始日", "Start date") +
    '<input name="date" type="date" value="' +
    tokyoToday() +
    '" required></label></div><label class="field">' +
    txt("選手8名（1行に1名）", "Eight players, one per line") +
    '<textarea name="people" rows="8" required>' + esc(member) +
    '</textarea></label><label class="field">'+txt("自分の選手名（主催のみなら空欄）","Your roster name (leave blank if only organizing)")+
    '<input name="player" maxlength="25" value="'+esc(member)+'"></label>' +
    eventFields() +
    '<p class="tone">' +
    txt(
      "5週間で5人と対戦。6週目は順位決定戦です。同勝敗なら最初のシード順を使用します。",
      "Five different opponents over five weeks, then finals in week six. Equal records use the original seed order.",
    ) +
    '</p><button class="btn primary">' +
    txt("日程をプレビュー", "Preview fixtures") +
    "</button></form>"
  );
}
function previewLeague() {
  const l = pendingLeague;
  if (!l) {
    go("league");
    return "";
  }
  return (
    heading(txt("日程のプレビュー", "Fixture preview"), meta(esc(l.name))) +
    '<div class="card pad stack">' +
    eventInfo(l) +
    (l.prior ? meta(txt("元の端末内リーグは保存されます。引き継ぐスコアは対戦した2人の確認後に反映されます。","Your device copy stays available. Imported scores count after both players confirm them. Share the new invitations with your players.")) : "")+
    [1, 2, 3, 4, 5]
      .map(
        (r) =>
          "<details " +
          (r === 1 ? "open" : "") +
          "><summary><strong>" +
          txt("第", "Week ") +
          r +
          txt("週", "") +
          " · " +
          dayLabel(localDate(l.date, (r - 1) * 7)) +
          "</strong></summary>" +
          fixtures(l)
            .filter((f) => f.r === r)
            .map((f) => "<p>" + esc(f.a) + " vs " + esc(f.b) + "</p>")
            .join("") +
          "</details>",
      )
      .join("") +
    "<p>" +
    dayLabel(localDate(l.date, 35)) +
    " · " +
    txt("決勝と順位決定戦", "Final and placement matches") +
    "</p>" +
    btn(txt("リーグを公開", "Publish league"), "publishleague", "primary") +
    "</div>"
  );
}
function shareModal(title, url) {
  const href = location.href.split("#")[0] + "#" + url;
  block(
    title,
    '<div class="stack"><label class="field">' +
      txt("共有リンク", "Share link") +
      '<input id="shareurl" readonly value="' +
      esc(href) +
      '"></label><div class="actions">' +
      btn(txt("リンクをコピー", "Copy link"), "copy", "primary") +
      '<a class="btn" target="_blank" rel="noopener" href="https://social-plugins.line.me/lineit/share?url=' +
      encodeURIComponent(href) +
      '">LINE</a>' +
      link(txt("プレビュー", "Preview"), url) +
      '</div><p class="notice">' +
      txt(
        "デモリンク。公開先サイトの閲覧権限が必要です。",
        "Demo link. Viewers need access to the hosted site.",
      ) +
      "</p></div>",
  );
}
function tokyoToday() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
let sampleAnchor = state.gameAnchor || tokyoToday();
if (localDate(sampleAnchor, 6) < tokyoToday()) {
  // Keep reservations for earlier dates separate from the new sample week.
  for (const id of ["g1", "g2", "g3", "g4", "g5", "g6"])
    delete state.joined?.[id];
  sampleAnchor = tokyoToday();
}
if (state.gameAnchor !== sampleAnchor) {
  state.gameAnchor = sampleAnchor;
  persist();
}
const seeds = [
  ["g1", "Yoga", "用賀", "19:00", "doubles", "intermediate", 1, 1, 1500],
  [
    "g2",
    "Futako-Tamagawa",
    "二子玉川",
    "09:00",
    "singles",
    "intermediate",
    2,
    1,
    1800,
  ],
  ["g3", "Sangenjaya", "三軒茶屋", "18:00", "doubles", "advanced", 3, 2, 1600],
  ["g4", "Komazawa", "駒沢", "10:00", "doubles", "beginner", 4, 2, 1200],
  ["g5", "Jiyugaoka", "自由が丘", "08:00", "singles", "advanced", 5, 1, 1700],
  [
    "g6",
    "Shimokitazawa",
    "下北沢",
    "12:00",
    "doubles",
    "intermediate",
    6,
    1,
    1500,
  ],
];
const fmt = (f) =>
  f === "singles" ? txt("シングルス", "Singles") : txt("ダブルス", "Doubles");
function allGames() {
  return [
    ...seeds.map(([id, en, ja, hour, format, level, offset, open, fee]) => ({
      id,
      station: txt(ja, en),
      venue: txt(ja + "テニスコート（デモ）", en + " tennis courts (demo)"),
      court: "2",
      meeting: txt(
        "開始5分前にクラブハウス入口で集合。",
        "Meet at the clubhouse entrance five minutes before play.",
      ),
      details: txt(
        "ウォームアップ後に試合。ラケットを持参してください。ボールは主催者が用意します。",
        "Warm-up followed by match play. Bring your racket. The host supplies balls.",
      ),
      area: en,
      ja,
      hour,
      format,
      level,
      date: localDate(sampleAnchor, offset),
      open,
      booked: true,
      scope: "local",
      fee,
    })),
    ...(state.games || []),
  ].sort((a, b) => (a.date + a.hour).localeCompare(b.date + b.hour));
}
function demoGameButton(g) {
  return btn(state.joined?.[g.id] ? txt("参加中", "Joined") :
    txt("残り" + g.open + "枠", g.open === 1 ? "1 spot" : g.open + " spots"), "game", "small", g.id);
}
function gameRows(games) {
  return (
    '<div class="games">' +
    (games.length
      ? games
          .map(
            (g) =>
              '<div class="row"><div><span class="demoTag">' + txt("デモ", "Demo") +
              '</span><div class="gameTitle">' + dayLabel(g.date) + " · " + esc(g.hour) + " · " + esc(g.station) +
              "</div>" + meta([fmt(g.format),lvl(g.level),g.booked ? txt("コート確保済","Court booked") : txt("コート未定","Court pending"),"¥" + Number(g.fee).toLocaleString()].join(" · ")) +
              "</div>" + demoGameButton(g) +
              "</div>",
          )
          .join("")
      : meta(
          txt(
            "条件に合うゲームはありません。",
            "No games match these filters.",
          ),
        )) +
    "</div>"
  );
}
function weekendDates(today) {
  const day = new Date(today + "T12:00:00Z").getUTCDay() || 7;
  return [localDate(today, 6-day), localDate(today, 7-day)];
}
function finderDayLabels() {
  return txt(["日","月","火","水","木","金","土"],["Sun","Mon","Tue","Wed","Thu","Fri","Sat"]);
}
function finderWindowLabels(windows) {
  const labels=finderDayLabels();
  return windows.map(parseFinderWindow).filter(Boolean).map(({days,time,from,until})=>{
    const week=days.split("").map(day=>labels[day]).join(txt("・",", "));
    return [week,time && from+"–"+until].filter(Boolean).join(" ");
  }).join(txt(" または "," or "));
}
function filterDescription() {
  const {level, format, date, weekend,flex} = gameFilters;
  const area = finderPlaceLabels(finderAreas(gameFilters)).join(txt(" または "," or "));
  return [area,level && lvl(level)+(Number(flex)?" ±"+flex:""),format && sessionFormat(format),
    weekend ? txt("今週末","This weekend") : date && dayLabel(date),
    finderWindowLabels(finderWindows(gameFilters))].filter(Boolean).join(" · ");
}
function finderWindows(filters) {
  return filters.when ? [","+filters.when] : filters.windows || [];
}
function scheduleFilters(windows) {
  // Keep simple time searches compatible with the existing quick filters.
  if (windows.length===1 && /^,[a-z]+$/.test(windows[0])) return {when:windows[0].slice(1),windows:[]};
  return {when:"",windows};
}
function finderValues(fd) {
  const {area,...rest}=Object.fromEntries(fd);
  delete rest.place;
  const windows=$("#filters").readSchedule().map(({days,time,from,until})=>
    days+","+(time==="custom" ? from+"-"+until : time)).filter(value=>value!==",");
  return {...rest,areas:finderPlaceLabels([...fd.getAll("place"),area]),...scheduleFilters([...new Set(windows)])};
}
function bindFinderSchedule(form) {
  const list=form.querySelector("#finder-weekly");
  const labels=finderDayLabels();
  const rows=()=>Array.from(list.children);
  form.readSchedule=()=>rows().map(row=>({
    days:Array.from(row.querySelectorAll('[data-weekday][aria-pressed="true"]'),button=>button.dataset.weekday).join(""),
    time:row.querySelector("select").value,
    from:row.querySelector("[data-from]").value, until:row.querySelector("[data-until]").value
  }));
  function add({days="",time="",from="09:00",until="12:00"}={}) {
    const row=document.createElement("div");
    row.className="weeklyRow";
    const choices=[...finderTimeOptions(),["custom",txt("時間を指定","Custom hours")]];
    if (time==="pm") choices.push(["pm",txt("午後全体","All PM")]);
    row.innerHTML=`<div class="weekdays" role="group" aria-label="${txt("曜日","Days")}">
      ${[1,2,3,4,5,6,0].map(d=>`<button type="button" data-weekday="${d}" aria-pressed="${days.includes(d)}">${labels[d]}</button>`).join("")}
      </div>
      <label class="field"><span>${txt("開始時間","Start time")}</span>
        <select>${options(choices,time.includes("-")?"custom":time)}</select></label>
      <div class="customHours">
        <label class="field">${txt("開始","From")}<input type="time" data-from value="${esc(from)}"></label>
        <label class="field">${txt("この時刻より前","Before")}<input type="time" data-until value="${esc(until)}"></label>
      </div>
      <button type="button" class="link" data-remove-window>${txt("削除","Remove")}</button>`;
    const period=row.querySelector("select"), start=row.querySelector("[data-from]"), end=row.querySelector("[data-until]");
    function validate() {
      const custom=period.value==="custom";
      row.querySelector(".customHours").hidden=!custom;
      start.disabled=end.disabled=!custom;
      start.required=end.required=custom;
      end.setCustomValidity(custom && start.value && end.value && start.value>=end.value ?
        txt("同じ日の開始時刻より後の時刻を指定してください。","Choose a later end time on the same day.") : "");
    }
    row.oninput=row.onchange=validate;
    validate();
    for (const button of row.querySelectorAll("[data-weekday]")) button.onclick=()=>{
      button.setAttribute("aria-pressed",String(button.getAttribute("aria-pressed")!=="true"));
    };
    row.querySelector("[data-remove-window]").onclick=()=>{
      row.remove();
      if (!list.children.length) add();
      updateRows();
      list.querySelector("button").focus();
    };
    list.append(row);
    updateRows();
    return row;
  }
  function updateRows() {
    list.querySelector("select").name="when";
    list.querySelector("[data-remove-window]").textContent=list.children.length===1 ? txt("クリア","Clear") : txt("削除","Remove");
  }
  form.restoreSchedule=entries=>{
    list.replaceChildren();
    if (!entries.length) add();
    else entries.forEach(add);
  };
  form.restoreSchedule(finderWindows(gameFilters).map(parseFinderWindow).filter(Boolean).map(w=>
    w.time.includes("-") ? w : {days:w.days,time:w.time}));
  form.querySelector("[data-add-window]").onclick=()=>add().querySelector("button").focus();
}
function applyFilters(values, quick = "") {
  const today = tokyoToday();
  const {areas, level, format, when,flex} = values;
  let date = values.date;
  let weekend = !date && gameFilters.weekend;
  if (quick) {
    date = quick === "weekend" ? "" : localDate(today, quick==="today" ? 0 : 1);
    const toggleOff = quick === "weekend" ? gameFilters.weekend : date === gameFilters.date;
    if (toggleOff) date = "";
    weekend = quick === "weekend" && !toggleOff;
  }
  gameFilters = {areas,level,format,when,windows:values.windows,flex,date,weekend:!!weekend};
  saveFinderFilters();
  updateFinder();
  if (quick) $('#filters [data-v="'+quick+'"]').focus({preventScroll:true});
  else {
    const heading=$("#resultsTitle");
    heading.focus({preventScroll:true});
    heading.scrollIntoView({block:"nearest",behavior:"instant"});
  }
}
function play() {
  const {search,demos} = finderContent();
  return `<div class="pageTop playHeading"><h1>${txt("募集を探す","Find a game")}</h1>
      ${btn(txt("参加者を募集する","Organise a game"),"postoptions","small")}
    </div>
    <div id="finder-search">${search}</div>
    <div id="player-discovery" tabindex="-1"></div>
    <div class="actions finder-directory">${link(txt("名前で選手を探す","Look up a player by name"),"players","link")}</div>
    <details class="sampleGames"><summary>${txt("デモで参加を試す","Try a demo game")}</summary>
      ${meta(txt("この端末で試せます。実際の予約は行いません。","See how joining works without taking a real spot."))}
      ${btn(txt("募集の作成を試す","Try organising a game"),"demopost","small")}
      <div id="finder-demos">${demos}</div>
    </details>`;
}
// Build the bilingual search index once, independently of the UI language.
// Choosing a station or ward keeps its suffix so the search stays specific.
let finderLocations;
function finderKey(term) {
  return term.normalize("NFKC").toLowerCase().replace(/ō/g,"o").replace(/ū/g,"u").replace(/[\s-]/g,"");
}
const finderByLabel = new Map();
function finderDirectory() {
  if (!finderLocations) {
    finderLocations=[];
    function add(kind,ja,en,aliases=[]) {
      const keys=[...new Set([ja,en,...aliases].map(finderKey))];
      const option={kind,ja:ja.trim(),en,keys};
      finderLocations.push(option);
      for (const label of [ja,en]) finderByLabel.set(finderKey(label),option);
    }
    for (const [ja,en,...aliases] of tokyoWards)
      add("area",ja.endsWith("区")?ja:ja+"区",en+" Ward",[ja,en,en+"-ku",...aliases]);
    const stops=new Map();
    for (const [,,ja,en,stop,roman] of tokyoCourts) {
      add("venue",ja,en);
      if (stop) stops.set(stop,roman);
    }
    for (const [ja,en,...aliases] of tokyoNeighborhoods) add("area",ja,en,aliases);
    // Common alternatives hosts may enter instead of a facility's default.
    for (const [ja,en] of [...tokyoWards,...tokyoNeighborhoods]) {
      if (["新宿","中野","世田谷","板橋","有明","東京","原宿","上野","池袋"].includes(ja) && !stops.has(ja)) stops.set(ja,en);
    }
    for (const [ja,en] of stops) {
      const aliases=areaKeys(ja).filter(key=>!/(ward|区|-ku)$/.test(key));
      const full=aliases.map(key=>key+(/[a-z]$/i.test(key)?" Station":"駅"));
      add("station",ja+"駅",en+" Station",[ja,en,...aliases,...full]);
    }
  }
  return finderLocations;
}
// Translate only full directory labels. Bare names and custom searches keep
// their original meaning, e.g. Shibuya versus Shibuya Ward or Shibuya Station.
function finderPlaceLabels(values) {
  const labels=new Map();
  for (const raw of values) {
    if (typeof raw!=="string" || !raw.trim()) continue;
    const value=raw.trim(), key=finderKey(value);
    if (!finderLocations) finderDirectory();
    const option=finderByLabel.get(key);
    const label=option ? txt(option.ja,option.en) : value;
    labels.set(finderKey(label),label);
  }
  return [...labels.values()];
}
function finderSuggestions(value) {
  const query=finderKey(value);
  if (!query) return [];
  const matches=[];
  for (const option of finderDirectory()) {
    const rank=Math.min(...option.keys.map(key=>key===query?0:key.startsWith(query)?1:key.includes(query)?2:3));
    if (rank<3) matches.push({option,rank});
  }
  return matches.sort((a,b)=>a.rank-b.rank).slice(0,12).map(m=>m.option);
}
function bindFinderLocation() {
  const input=$("#finder-location"), list=$("#finder-areas");
  if (!input) return;
  const labels={venue:txt("会場","Venue"),area:txt("エリア","Area"),station:txt("最寄り駅","Station")};
  const close=bindLocationPicker(input,list,suggest,select,true);
  const selected=$("#finder-selected"), add=$("#finder-add"), clear=$("#finder-clear");
  let shown=[], places=[];
  function display(names) {
    places=finderPlaceLabels(names);
    selected.innerHTML=places.map((name,i)=>`<input type="hidden" name="place" value="${esc(name)}">
      <button type="button" class="placeChip" data-remove-place="${i}" aria-label="${esc(txt(name+"を外す","Remove "+name))}"><span>${esc(name)}</span><span aria-hidden="true">×</span></button>`).join("");
    clear.hidden=!places.length;
    input.placeholder=places.length ? txt("場所を追加","Add another place") : txt("例：有明、Koto、用賀駅","Try Ariake, 江東区 or Yoga");
    add.disabled=!input.value.trim();
  }
  function addPlace(name) {
    input.value="";
    close();
    display([...places,name]);
    input.focus();
  }
  selected.addEventListener("click",event=>{
    const button=event.target.closest("[data-remove-place]");
    if (!button) return;
    const index=Number(button.dataset.removePlace);
    display(places.filter((_,i)=>i!==index));
    (selected.querySelectorAll("button")[index] || input).focus();
  });
  clear.onclick=()=>{input.value="";close();display([]);input.focus();};
  add.onclick=()=>addPlace(input.value);
  function suggest() {
    close();
    add.disabled=!input.value.trim();
    shown=finderSuggestions(input.value).filter(o=>!places.includes(txt(o.ja,o.en)));
    if (!shown.length) return;
    list.innerHTML=shown.map(({kind,ja,en},i)=>`<div role="option" id="finder-place-${i}" aria-selected="false" data-kind="${kind}" data-choice="${i}">
      <strong>${esc(txt(ja,en))}</strong><small>${labels[kind]} · ${esc(txt(en,ja))}</small></div>`).join("");
    list.hidden=false;
    list.scrollTop=0;
    input.setAttribute("aria-expanded","true");
  }
  function select(index) {
    const {ja,en}=shown[index];
    addPlace(txt(ja,en));
  }
  input.addEventListener("input",suggest);
  input.form.restorePlaces=display;
  display(finderAreas(gameFilters));
  bindFinderSchedule(input.form);
  bindSavedPlaces(input.form,display);
}
function mountFinderExtras() {
  bindFinderLocation();
  if (typeof mountPlayTools==="function") mountPlayTools();
  const root = $("#player-discovery");
  if (!root || typeof mountPlayerDiscovery!=="function") return;
  Promise.resolve().then(()=>root.isConnected && mountPlayerDiscovery(root)).then(()=>{
    if (!root.isConnected || qs().get("availability")!=="1") return;
    const editor = root.querySelector(".hit-editor");
    if (editor) editor.open = true;
    root.focus({preventScroll:true});
    root.scrollIntoView({block:"start"});
  }).catch(()=>{
    if (root.isConnected) root.textContent=txt("選手情報を読み込めませんでした。","Couldn’t load player availability.");
  });
}
function refreshDemoGames() {
  if (route() === "play") {
    $("#finder-demos").innerHTML = finderContent().demos;
    return;
  }
  refresh();
}
function updateFinder() {
  // Refresh the game results without discarding another module's draft or active request.
  const {search,demos} = finderContent();
  $("#finder-search").innerHTML = search;
  bindFinderLocation();
  $("#finder-demos").innerHTML = demos;
  loadPublicGames();
}
function finderContent() {
  const today = tokyoToday();
  const {level,format,date,flex} = currentFinderFilters();
  const applied = filterDescription(), params = finderParams(gameFilters);
  const games = allGames().filter(g =>
    g.date >= today && (g.scope !== "club" || g.club === clubKey()) && publicSessionMatches(g,params));
  const all = ["",txt("すべて","All")];
  const choices = [
    ["today",txt("今日","Today"),date===today],
    ["tomorrow",txt("明日","Tomorrow"),date===localDate(today,1)],
    ["weekend",txt("今週末","This weekend"),gameFilters.weekend],
  ];
  const search = `
    <form id="filters" class="card pad stack">
      <div class="chips">${choices.map(([key,label,active])=>`<button type="button" class="chip ${active?"on":""}" aria-pressed="${!!active}" data-a="quickdate" data-v="${key}">${label}</button>`).join("")}</div>
      <div class="finderPlaces">
        <div class="placeHeading"><label for="finder-location">${txt("会場・エリア・最寄り駅","Venue, area or nearest station")}</label>
          <button type="button" id="finder-clear" class="link" hidden>${txt("クリア","Clear")}</button>
        </div>
        <small id="finder-hint">${txt("複数選択可。いずれかの場所で検索します。","Games can match any selected place.")}</small>
        <div id="finder-selected" aria-live="polite"></div>
        <div class="venueSearch field">
          <div class="placeEntry">
            <input id="finder-location" name="area" type="search" role="combobox" autocomplete="off" aria-autocomplete="list"
              aria-expanded="false" aria-controls="finder-areas" aria-describedby="finder-hint" enterkeyhint="search" maxlength="80">
            <button type="button" class="btn small" id="finder-add" disabled>${txt("追加","Add")}</button>
          </div>
          <div id="finder-areas" role="listbox" aria-label="${txt("場所の候補","Location suggestions")}" hidden></div>
        </div>
      </div>
      <div class="filterGrid">
        <label class="field">${txt("レベル","Level")}<select name="level">${options([all,...levelOptions().map(([n,label])=>[n,txt(label,"Level "+n)])],level)}</select></label>
        <label class="field">${txt("レベルの幅","Level range")}<select name="flex">${options([["0",txt("同じレベル","Exact")],["1","±1"],["2","±2"]],flex||"0")}</select></label>
        <label class="field">${txt("種目","Format")}<select name="format">${options([all,["practice",sessionFormat("practice")],["singles",fmt("singles")],["doubles",fmt("doubles")]],format)}</select></label>
        <label class="field">${txt("日付","Date")}<input type="date" name="date" min="${today}" value="${esc(date)}"></label>
      </div>
      <div class="weeklyFilter">
        <div class="placeHeading">${txt("曜日・時間帯","Days & times")}
          <button class="link" data-add-window type="button">${txt("＋ 時間帯を追加","+ Add another time")}</button>
        </div>
        <small>${txt("東京での開始時刻。曜日未選択なら毎日が対象です。","Tokyo start times. Leave days blank for any day.")}</small>
        <div id="finder-weekly"></div>
      </div>
      <div id="finder-saved"></div>
      <div class="finder-tools">${levelGuide()}<button class="btn primary">${txt("検索","Search")}</button></div>
    </form>
    <section class="section results">
      <div class="sectionhead wrap"><h2 id="resultsTitle" tabindex="-1">${txt("募集一覧","Games and practice")}</h2>${applied ? btn(txt("条件をクリア","Clear filters"),"resetfilters","small") : ""}</div>
      ${applied ? meta(esc(applied)) : ""}
      ${publicGameList("finder")}
    </section>`;
  return {search,demos:gameRows(games)};
}
function options(items, value) {
  return items
    .map(
      ([v, l]) =>
        '<option value="' +
        esc(v) +
        '" ' +
        (v === value ? "selected" : "") +
        ">" +
        esc(l) +
        "</option>",
    )
    .join("");
}
function courtOptions(ward) {
  return tokyoCourts.filter(([name]) => !ward || name === ward)
    .map(([name, roman, venue, english]) => {
      const area = roman[0].toUpperCase() + roman.slice(1);
      const label = lang === "ja" ? name + " · " + area : (english || venue) + " · " + area;
      return '<option value="'+esc(venue)+'" label="'+esc(label)+'">'+esc(label)+'</option>';
    }).join("");
}
document.addEventListener("change", e => {
  if (e.target.id === "court-ward")
    e.target.form.querySelector("#court-options").innerHTML = courtOptions(e.target.value);
});
function eventFields(game=false) {
  const wards = [...new Map(tokyoCourts.map(([name, roman]) => [name, roman])).entries()];
  const facility=game ? sessionField(txt("コート番号","Court number"),'<input name="court" maxlength="30">') : `<label class="field">${txt("区で施設を絞る","Filter venues by ward")}<select id="court-ward"><option value="">${txt("東京23区すべて","All 23 Tokyo wards")}</option>${wards.map(([n,r])=>'<option value="'+esc(n)+'">'+esc(lang==="ja"?n:r+' · '+n)+'</option>').join("")}</select></label><div class="grid2"><label class="field">${txt("施設・コート名", "Venue or court name")}<input name="venue" list="court-options" maxlength="80" placeholder="${txt("候補から選択、または施設名を入力","Choose or type a venue")}"><datalist id="court-options">${courtOptions("")}</datalist></label><label class="field">${txt("コート番号", "Court number")}<input name="court" maxlength="30"></label></div>`;
  return facility+`<small><a href="https://tennisnavi.jp/place/tokyo/" target="_blank" rel="noopener">${txt("施設一覧の出典：テニスナビ","Venue directory · Tennis Navi")}</a></small><label class="field">${txt("住所・集合場所", "Address or meeting point")}<input name="meeting" maxlength="160"></label>
  <label class="field">${txt("当日の内容・持ち物など", "Event details and what to bring")}<textarea name="details" maxlength="500" rows="3"></textarea></label>`;
}
function eventInfo(event) {
  const fields = [
    [txt("会場", "Venue"), event.venue],
    [txt("コート番号", "Court number"), event.court],
    [txt("集合場所", "Meeting point"), event.meeting],
    [txt("イベント内容", "Event details"), event.details],
  ].filter(([, value]) => typeof value === "string" && value.trim());
  return fields.length
    ? '<dl class="eventdetails">' +
        fields
          .map(
            ([label, value]) =>
              "<dt>" + label + "</dt><dd>" + esc(value) + "</dd>",
          )
          .join("") +
        "</dl>"
    : "";
}
function leaguePayload(l) {
  const { id, name, club, date, people, venue, court, meeting, details } = l;
  return { id, name, club, date, people, venue, court, meeting, details };
}
function defaultGameDate() {
  const today = tokyoToday();
  return Date.parse(today + "T19:00:00+09:00") > Date.now() ? today : localDate(today, 1);
}
// Legacy hosts can repeat their original game. The only blank legacy form is a local demo.
function postGame(source, demo=false) {
  if (!source && !demo) return closeAndGo("session/new");
  block(
    source ? txt("ゲームを再募集", "Repeat game") : txt("募集のデモ", "Practice game"),
    '<form id="gameform" class="stack">' + hostVenueFields("game") + '<div class="grid2">' +
      [
        [
          "date",
          txt("開催日", "Date"),
          "date",
          defaultGameDate(),
        ],
        ["hour", txt("開始", "Start"), "time", "19:00"],
        ["fee", txt("参加費（円）", "Fee (¥)"), "number", "1500"],
      ]
        .map(
          ([n, label, type, v]) =>
            '<label class="field">' +
            label +
            '<input name="' +
            n +
            '" type="' +
            type +
            '" value="' +
            v +
            '" ' +
            (n === "fee" ? 'min="0" max="100000"' : n === "date" ? 'min="' + tokyoToday() + '"' : "") +
            ' maxlength="80" required></label>',
        )
        .join("") +
      "</div>" +
      eventFields(true) +
      livePostFields() +
      '<div class="grid2"><label class="field">' +
      txt("種目", "Format") +
      '<select name="format">' +
      options(
        ["singles", "doubles"].map((v) => [v, fmt(v)]),
        "doubles",
      ) +
      '</select></label><label class="field">' +
      txt("レベル", "Level") +
      '<select name="level">' +
      options(
        levelOptions(),
        tennisLevel(currentPlayer?.level) || "5",
      ) +
      '</select></label></div>' +
      (source ? "" : '<label><input type="checkbox" name="booked"> ' + txt("コート確保済み", "Court booked") + '</label>') +
      '<label class="field">' +
      txt("残り枠", "Open places") +
      '<input name="open" type="number" min="1" max="3" value="1" required></label><label class="field">' +
      txt("誰が参加できますか？", "Who can find and join this game?") +
      '<select name="scope" aria-describedby="scope-hint">' +
      (source ? options([
        ["live", txt("リンク限定", "Link only")],
        ["public", txt("一般公開", "Public on Rally Club")],
      ], "live") : options([
        ["club", txt("クラブ内（デモ）", "Club first (demo)")],
        ["local", txt("地域に公開（デモ）", "Local players (demo)")],
      ], "local")) +
      '</select></label><p class="meta" id="scope-hint" aria-live="polite"></p>' +
      (source ? repeatChecks(false) : "") + '<button class="btn primary">' +
      (source ? txt("新しい招待リンクを作成", "Create new invitation") : txt("デモを保存", "Save demo")) +
      "</button></form>",
  );
  if (source) {
    const form = $("#gameform");
    fillRepeat(form, {...source,level:tennisLevel(source.level)}, ["station","hour","fee","venue","court","meeting","details","hostName","duration","format","level","open"]);
    form.elements.scope.value = source.visibility === "public" ? "public" : "live";
  }
  bindHostVenue($("#gameform"));
  syncPostFields();
}
function gameDetail(id) {
  const g = allGames().find((g) => g.id === id);
  if (!g) return;
  const joined = !!state.joined?.[id];
  block(
    txt("デモゲーム詳細", "Demo game details"),
    '<div class="stack"><h3>' +
      esc(g.station) +
      " · " +
      fmt(g.format) +
      "</h3><p>" +
      dayLabel(g.date) +
      " · " +
      esc(g.hour) +
      " · " +
      lvl(g.level) +
      "</p><p>" +
      txt("参加費", "Entry") +
      " ¥" +
      Number(g.fee).toLocaleString() +
      " · " +
      (g.booked
        ? txt("コート確保済", "Court booked")
        : txt("コート未定", "Court pending")) +
      "</p>" +
      meta(txt("デモのため、実際の予約は行いません。","Demo only. No real booking will be made.")) +
      eventInfo(g) +
      (g.scope === "local"
        ? meta(
            txt(
              "個人参加OK · この1回だけ参加できます。",
              "Solo entry · Join just this session.",
            ),
          )
        : "") +
      btn(
        joined
          ? txt("参加を取り消す", "Leave game")
          : txt("デモに参加", "Join demo game"),
        joined ? "leave" : "join",
        "primary",
        id,
      ) +
      (g.scope === "club"
        ? btn(txt("地域に公開", "Release locally"), "release", "", id)
        : "") +
      "</div>",
  );
}

const isSample = (f) => season().id === demoId && f.id === "r1p1";
function trackVideo() {
  const v = $("#replay");
  if (v) {
    matchTime = v.currentTime || 0;
    selected = lengths.findLastIndex((_, i) => start(i) <= matchTime);
  }
}
function matchPage(id) {
  const l = season(),
    f = [...fixtures(l), ...finals(l)].find((f) => f.id === id);
  if (!f) return emptyPage();
  const ex = isSample(f);
  return (
    heading(
      esc(f.a) + " vs " + esc(f.b),
      meta(
        esc(l.name) +
          " · " +
          dayLabel(f.date) +
          " · " +
          (l.id === demoId
            ? txt("用賀 · シングルス", "Yoga · Singles")
            : [esc(l.venue), fmt("singles")].filter(Boolean).join(" · ")),
      ),
    ) +
    '<div class="spread wrap marg"><div class="score">' +
    (f.entry
      ? esc(f.entry.sets.replaceAll("-", "–"))
      : l.id === demoId
        ? "09:00"
        : txt("時間未定", "Time TBD")) +
    "</div>" +
    (l.online ? sharedScoreControls(f) : f.entry?.confirmed
      ? '<span class="demoTag">' +
        txt("結果確定", "Confirmed result") +
        "</span>"
      : btn(
          f.entry
            ? txt("相手として確認（デモ）", "Confirm as opponent (demo)")
            : txt("スコアを入力", "Enter score"),
          f.entry ? "confirm" : "score",
          "primary",
          id,
        )) +
    "</div>" +
    (ex
      ? review()
      : '<section class="card pad stack"><h2>' +
        txt("試合の詳細", "Match details") +
        "</h2>" +
        (l.id === demoId
          ? meta(txt("集合：用賀コート入口", "Meet at the Yoga court entrance"))
          : eventInfo(l) ||
            meta(txt("会場は後日決定", "Venue to be arranged"))) +
        (l.online ? "" : meta(
          txt(
            "デモの日程 · コート予約は別途",
            "Demo fixture · Court arranged separately",
          ),
        )) +
        link(txt("クラブへ", "Back to club"), l.online ? "season/"+l.id : "club") +
        "</section>")
  );
}
function review() {
  const visible = lengths
    .map((_, i) => i)
    .filter(
      (i) =>
        filter === "all" || (filter === "long" ? i === 0 : types[i] === filter),
    );
  return (
    '<div class="actions">' + videoDemoLinks() + '</div><div class="review"><section class="stack"><video id="replay" class="player" controls playsinline preload="metadata" src="assets/sample.webm"></video><p class="notice">' +
    txt(
      "サンプル映像：ポイント再現アニメーション。AIによる選択と統計はデモ例です。",
      "Sample recording: animated point reconstruction. AI selections and statistics are demo examples.",
    ) +
    '</p><div class="actions">' +
    btn(txt("ポイントを保存", "Save point"), "savepoint") +
    btn(txt("コメント", "Discuss"), "discuss") +
    btn(txt("編集に追加", "Add to edit"), "addedit") +
    '</div><div class="card pad stack"><h3>' +
    txt("タイムラインのコメント", "Timestamped discussion") +
    "</h3>" +
    commentsHtml() +
    '</div></section><aside class="card pad stack"><h2>' +
    txt("ポイント", "Points") +
    '</h2><div class="chips">' +
    [
      ["all", txt("全て", "All")],
      ["long", txt("最長ラリー", "Longest rally")],
      ["winner", txt("ウィナー 2", "2 winners")],
      ["fault", txt("ダブルフォルト 4", "4 double faults")],
    ]
      .map(
        ([v, s]) =>
          '<button class="chip ' +
          (filter === v ? "on" : "") +
          '" data-a="filter" data-v="' +
          v +
          '">' +
          s +
          "</button>",
      )
      .join("") +
    "</div><div>" +
    visible
      .map(
        (i) =>
          '<button class="point ' +
          (i === selected ? "on" : "") +
          '" data-a="point" data-v="' +
          i +
          '"><span>' +
          pointName(i) +
          " <small>· " +
          lengths[i] +
          's</small></span><span class="clock">' +
          time(start(i)) +
          "</span></button>",
      )
      .join("") +
    '</div><div class="actions">' +
    btn(txt("ハイライト作成", "Make a highlight"), "edit", "primary") +
    btn(txt("コーチに聞く", "Ask a coach"), "ask") +
    "</div></aside></div>"
  );
}
function commentsHtml() {
  const notes = [
    {
      t: 7,
      n: "Yui",
      j: "このリターンの後、前に出るべき？",
      e: "Should I move forward after this return?",
    },
    ...(state.notes || []),
  ];
  return notes
    .map(
      (n) =>
        '<div class="note"><strong>' +
        esc(n.n) +
        "</strong> · " +
        action(time(n.t), "seek", n.t) +
        "<p>" +
        esc(n.body || txt(n.j, n.e)) +
        "</p></div>",
    )
    .join("");
}
function scoreForm(id) {
  const f = [...fixtures(), ...finals(season())].find((x) => x.id === id);
  block(
    txt("スコアを入力", "Enter score"),
    '<form id="scoreform" class="stack"><p>' +
      esc(f.a) +
      " vs " +
      esc(f.b) +
      '</p><label class="field">' +
      txt("セットスコア（左の選手を先に）", "Set scores, left player first") +
      '<input name="sets" value="6-4 6-3" required></label><p class="notice">' +
      txt(
        "例：6-4 3-6 7-5。相手が確認すると順位に反映します。",
        "Example: 6-4 3-6 7-5. The opponent confirms before standings change.",
      ) +
      '</p><input type="hidden" name="id" value="' +
      esc(id) +
      '"><button class="btn primary">' +
      txt("確認を依頼", "Request confirmation") +
      "</button></form>",
  );
}
function reviewDialog() {
  trackVideo();
  block(
    txt("ポイントを話し合う", "Discuss this point"),
    '<form id="noteform" class="stack"><p>' +
      time(matchTime) +
      " · " +
      pointName(selected) +
      '</p><label class="field">' +
      txt("クラブへのコメント", "Comment for the club") +
      '<textarea name="body" required maxlength="500"></textarea></label><button class="btn primary">' +
      txt("コメントを追加", "Add comment") +
      "</button></form>",
  );
}
function editModal() {
  block(
    txt("ハイライトを編集", "Edit a highlight"),
    '<div class="stack"><label class="field">' +
      txt("編集リクエスト（サンプルAI）", "Editing request (sample AI)") +
      '<textarea id="prompt" maxlength="160" placeholder="' +
      txt(
        "長いラリーを3つ、45秒以内で",
        "Three longest points under 45 seconds",
      ) +
      '">' +
      esc(editPrompt) +
      '</textarea></label><div class="actions">' +
      btn(txt("長いポイント", "Longest points"), "suggest", "", "long") +
      btn(txt("ウィナー", "Winners"), "suggest", "", "winner") +
      btn(
        txt("リクエストを適用", "Apply request"),
        "suggest",
        "primary",
        "prompt",
      ) +
      "</div><p>" +
      txt("選んだポイント", "Selected points") +
      " · " +
      edits.reduce((a, i) => a + lengths[i], 0) +
      "s</p>" +
      edits
        .map(
          (i, k) =>
            '<div class="spread"><span>' +
            time(start(i)) +
            " · " +
            pointName(i) +
            "</span><div>" +
            action(txt("変更", "Swap"), "swap", k) +
            " · " +
            action(txt("削除", "Remove"), "remove", k) +
            "</div></div>",
        )
        .join("") +
      '<label class="field">' +
      txt("追加するポイント", "Add a point") +
      '<select id="pick">' +
      lengths
        .map(
          (_, i) =>
            '<option value="' +
            i +
            '">' +
            time(start(i)) +
            " · " +
            pointName(i) +
            "</option>",
        )
        .join("") +
      "</select></label>" +
      btn(txt("追加", "Add selected point"), "picked") +
      '<div class="actions">' +
      (edits.length
        ? btn(txt("プレビュー", "Preview edit"), "previewedit", "primary") +
          btn(txt("共有設定", "Sharing options"), "audience")
        : "") +
      "</div></div>",
  );
}
function clipVideo(ids) {
  return (
    '<video class="player" id="clipvideo" controls playsinline preload="auto" src="assets/point-' +
    ids[0] +
    '.webm" data-ids="' +
    ids.join(",") +
    '" data-index="0"></video><div class="chips marg">' +
    ids
      .map(
        (i, k) =>
          '<button class="chip" data-a="clipseek" data-v="' +
          k +
          '">' +
          (k + 1) +
          " · " +
          pointName(i) +
          "</button>",
      )
      .join("") +
    "</div>"
  );
}
function audience() {
  block(
    txt("共有設定", "Sharing options"),
    '<form id="pubform" class="stack"><label class="field">' +
      txt("タイトル", "Title") +
      '<input name="title" maxlength="70" value="' +
      txt("試合のハイライト", "Match highlights") +
      '" required></label><label class="field">' +
      txt("公開範囲", "Audience") +
      '<select name="audience" id="audience">' +
      options(
        [
          ["private", txt("自分のみ", "Just me")],
          ["club", txt("クラブ", "Club")],
          ["public", txt("一般公開", "Public")],
        ],
        "private",
      ) +
      '</select></label><label id="consentrow" hidden><input type="checkbox" name="consent"> ' +
      txt(
        "映っている全員がこのクリップの公開に同意しました。",
        "Every identifiable player agreed to publish this clip.",
      ) +
      '</label><p class="notice">' +
      txt(
        "公開リンクには選んだサンプルポイントだけが含まれます。",
        "Public links contain only the selected sample points.",
      ) +
      '</p><button class="btn primary">' +
      txt("保存", "Save edit") +
      "</button></form>",
  );
}
function coachAsk() {
  trackVideo();
  const ids = (state.points || []).length
    ? state.points
    : [Math.max(0, selected)];
  block(
    txt("コーチに聞く", "Ask a coach"),
    '<form id="askform" class="stack"><p>' +
      txt(
        "相手に共有するサンプルポイントを選択",
        "Choose the sample points to share with the recipient",
      ) +
      "</p>" +
      lengths
        .map(
          (_, i) =>
            '<label class="pill"><input type="checkbox" name="p" value="' +
            i +
            '" ' +
            (ids.includes(i) ? "checked" : "") +
            "> " +
            time(start(i)) +
            " · " +
            pointName(i) +
            "</label>",
        )
        .join(" ") +
      '<label class="field">' +
      txt("コーチへの質問", "Question for your coach") +
      '<textarea name="question" maxlength="400" required></textarea></label><p class="notice">' +
      txt(
        "リンクを受け取った人が選択したクリップと質問を閲覧できます。",
        "Anyone you give the review link to can view the selected clips and question.",
      ) +
      '</p><button class="btn primary">' +
      txt("レビューリンクを作成", "Create review link") +
      "</button></form>",
  );
}
function sharePage(kind) {
  const s = decode(qs().get("s"));
  if (
    !s ||
    !Array.isArray(s.ids) ||
    s.ids.length < 1 ||
    s.ids.length > 8 ||
    !s.ids.every((i) => Number.isInteger(i) && i >= 0 && i < 8)
  )
    return emptyPage();
  const coach = kind === "coach",
    headline = coach
      ? txt("コーチへの質問", "Coach review")
      : String(s.title || txt("ハイライト", "Highlight")).slice(0, 70);
  return (
    heading(
      esc(headline),
      meta(
        txt("選択したサンプルクリップ", "Selected sample clips") +
          " · " +
          (coach
            ? txt("リンク限定", "Link access")
            : txt("公開ハイライト", "Public highlight")),
      ),
    ) +
    '<div class="review"><div>' +
    clipVideo(s.ids) +
    '</div><div class="card pad stack"><h2>' +
    txt("試合", "Match") +
    "</h2><p>Adil vs Yui · 4–6 3–6</p>" +
    (coach
      ? '<div class="note">' +
        esc(String(s.question || "").slice(0, 400)) +
        "</div>" +
        (s.reply
          ? '<div class="note">' +
            time(Number(s.at) || 0) +
            " · " +
            esc(String(s.reply).slice(0, 400)) +
            "</div>"
          : "") +
        '<form id="replyform" class="stack"><label class="field">' +
        txt("このフレームに返信", "Reply at this frame") +
        '<textarea name="reply" maxlength="400" required></textarea></label><button class="btn primary">' +
        txt("返信リンクを作成", "Create reply link") +
        "</button></form>"
      : meta(
          txt(
            "選手が公開を許可したポイント",
            "Points approved for public sharing",
          ),
        )) +
    "</div></div>"
  );
}
function emptyPage() {
  return (
    heading(txt("このリンクは利用できません", "This link is unavailable")) +
    link(txt("ホームへ", "Back to home"), "home")
  );
}
function profile() { return myGameReview(); }
function technique() {
  return (
    heading(
      txt("サーブの技術レビュー", "Serve technique review"),
      meta(txt("AIコーチングのサンプル", "Example AI coaching review")),
    ) +
    '<div class="review"><div class="card pad stack"><h2>' +
    txt("サーブを比較", "Compare serves") +
    "</h2>" +
    clipVideo([1, 3]) +
    '<div class="actions">' +
    btn(txt("練習動画をアップロード", "Upload practice clip"), "practice") +
    btn(txt("コーチに聞く", "Ask a coach"), "ask") +
    "</div>" +
    (practiceURL
      ? '<video class="player" src="' +
        esc(practiceURL) +
        '" controls playsinline></video>' +
        meta(txt("この端末の動画プレビュー", "Local video preview"))
      : "") +
    '</div><div class="card pad stack"><span class="demoTag">' +
    txt("AI提案の例", "Example AI suggestion") +
    "</span><h3>" +
    txt("トスを追う一歩", "A step toward the toss") +
    "</h3><p>" +
    txt(
      "実写でのレビュー例：構えた位置と着地を比較して、トスのばらつきを確認。",
      "Illustrative cue for filmed serves: compare your starting position and landing to see whether you chase the toss.",
    ) +
    "</p><h3>" +
    txt("次の練習", "Practice drill") +
    "</h3><p>" +
    txt(
      "同じスタンスで10回トスし、着地点を比べましょう。",
      "Make ten tosses from the same stance and compare where they land.",
    ) +
    "</p>" +
    meta(
      txt(
        "トスが見えない場合は、横から全身・ボール・ラケットが映るよう再撮影してください。",
        "If the toss is obscured, refilm from the side with your body, racket and ball in frame.",
      ),
    ) +
    "</div></div>"
  );
}
function resetDemo() {
  state.activeLeague = demoId;
  state.currentClub = "";
  state.round = 4;
  tab = "season";
  persist();
}
function openSample(type = "all", idx = 0) {
  filter = type;
  selected = idx;
  matchTime = start(idx);
  go("match/r1p1?season=demo");
}
function leagueLink(l) {
  return l.id === demoId
    ? "invite/demo"
    : "invite/custom?s=" + enc(leaguePayload(l));
}
function invitation() {
  const custom = route().endsWith("custom"),
    l = custom
      ? decode(qs().get("s"))
      : {
          name: txt("世田谷シングルス", "Setagaya Singles"),
          club: txt("世田谷テニスサークル", "Setagaya Tennis Circle"),
          people,
          date: "2026-04-04",
          id: demoId,
        };
  if (!validLeague(l) || !/^([a-f0-9-]{36}|setagaya)$/.test(l.id))
    return emptyPage();
  return (
    heading(txt("リーグへの招待", "League invitation")) +
    '<div class="card pad stack"><span class="demoTag">' +
    txt("デモ招待", "Demo invitation") +
    "</span><h2>" +
    esc(l.name) +
    "</h2><p>" +
    esc(l.club) +
    " · " +
    dayLabel(l.date) +
    " · " +
    txt("全6週", "6 weeks") +
    "</p><p>" +
    esc(l.people.join(" · ")) +
    "</p>" +
    eventInfo(l) +
    btn(txt("デモリーグを開く", "Open demo league"), "accept", "primary") +
    "</div>"
  );
}
function setPage() {
  const r = route(),
    p = r.split("/");
  if (p[0]==="match" && !qs().has("season") && season().online) {
    history.replaceState(null,"","#season/"+season().id+"/"+r);return sharedSeasonPage();
  }
  if (p[0] === "match" && qs().has("season") && qs().get("season") !== "demo") {
    const l = decode(qs().get("season"));
    if (!validLeague(l) || typeof l.id !== "string" || !/^[a-f0-9-]{36}$/.test(l.id))
      return emptyPage();
    (state.leagues ||= {})[l.id] ??= l;
    state.activeLeague = l.id;
    state.currentClub = l.club;
    persist();
  }
  let out;
  if (r === "session/demo") out = sessionDemoPage();
  else if (r === "session/new") out = sessionCreatePage();
  else if (p[0] === "session" && liveGamePattern.test(p[1] || "")) out = '<section id="court-session" data-id="'+esc(p[1])+'">'+meta(txt("読み込み中…","Loading session…"))+'</section>';
  else if (p[0] === "live") out = liveShell(p[1]);
  else if (r === "welcome") out = welcome();
  else if (r === "home") out = home();
  else if (r === "share") out = heading(txt("テニス仲間","Share"))+
    (qs().get("view")==="videos"
      ? link(txt("仲間に戻る","Back to Share"),"share","link")
      : '<div class="actions">'+(typeof mountSocial==="function"?"":link(txt("友だち","My friends"),"friends")+link(txt("選手を探す","Find players"),"players"))+
        link(txt("動画の共有・管理","Shared videos"),"share?view=videos","link")+'</div><div id="social" class="stack"></div>')+
    '<div id="share-videos"></div>';
  else if (r === "clubs") out = clubs();
  else if (p[0] === "season" || (r === "club" && season().online)) out = sharedSeasonPage();
  else if (r === "club") out = club();
  else if (r === "play") out = play();
  else if (r === "alerts") out = heading(txt("新着ゲーム通知","Game alerts"),link(txt("募集を探す","Find a game"),"play","btn small"))+
    '<div id="game-alerts" class="stack">'+meta(txt("読み込み中…","Loading…"))+'</div>';
  else if (r === "league") out = leagueForm();
  else if (r === "league-preview") out = previewLeague();
  else if (["account","players","friends"].includes(r) || p[0]==="player") out = '<section id="player-content" aria-live="polite"></section><div class="actions">'+link(txt("練習相手を探す","Find a hitting partner"),"players","link")+link(txt("友だち","Friends"),"friends","link")+link(txt("アカウント","My account"),"account","link")+'</div>';
  else if (r === "groups") out = heading(txt("いつものグループ","My groups"))+'<section class="stack" data-groups></section>';
  else if (r === "improve") out = improvePage();
  else if (r === "profile") out = profile();
  else if (r === "technique") out = technique();
  else if (r === "plus" || r === "video") out = videoHub();
  else if (p[0]==="manage-video") out = liveGamePattern.test(p[1]||"") && liveGamePattern.test(qs().get("key")||"")
    ? heading(txt("動画の共有を停止","Stop sharing a recording"))+'<section class="card pad">'+meta(txt("この動画の公開とリンクからのアクセスを停止します。端末内の元動画は引き続き使用できます。","Remove the shared copy and its discussion. Your original recording stays in your library."))+btn(txt("共有を停止","Stop sharing"),"recoveryremove","primary")+'</section>' : emptyPage();
  else if (p[0]==="recording") out = link(txt("上達サポートを見る","View my insights"), "improve", "link im-return") + studioShell();
  else if (p[0]==="watch") out = studioShell();
  else if (p[0] === "match") out = matchPage(p[1]);
  else if (["highlight", "coach"].includes(r)) out = sharePage(r);
  else if (p[0] === "invite") out = invitation();
  else out = emptyPage();
  return out;
}
function render() {
  chrome();
  $("#main").className = "shell";
  $("#main").innerHTML = setPage();
  if (route()==="groups") showGroups($("#main [data-groups]"));
  if (route()==="friends") $("#main").insertAdjacentHTML("beforeend",link(txt("いつものグループ","My groups"),"groups"));
  if (["home","welcome","profile"].includes(route())) {
    $("#main").insertAdjacentHTML("afterbegin",'<div id="team-game-inbox"></div><div id="group-inbox"></div>');
    groupInbox($("#group-inbox"));
    mountTeamInvites($("#team-game-inbox"));
  }
  mountPurposeSwitch();
  if (route()==="share") {
    mountSocial();
    mountShareVideos();
  }
  mountAccounts();
  mountGameAlerts();
  if (route() === "play") mountFinderExtras();
  mountCourtSession();
  mountStudio();
  mountImprove();
  if (currentSharedId()) syncSharedSeason();
  loadPublicGames();
  if (route().startsWith("live/")) loadLive(route().split("/")[1]);
  clearInterval(schedulePoll);
  if (["home", "play", "welcome"].includes(route())) {
    const anchor = route() === "play" ? $("#main .pageTop") : null;
    (anchor || $("#main")).insertAdjacentHTML(anchor ? "afterend" : "afterbegin",
      '<div id="my-live-games" aria-live="polite"></div>');
  }
  if ($("#my-live-games")) {
    loadMyGames();
    if (route() !== "play") schedulePoll = setInterval(() => {
      if (!document.hidden && !$("#dialog").open) loadMyGames();
    }, 30000);
  }
  const replay = $("#replay");
  if (replay) {
    replay.addEventListener(
      "loadedmetadata",
      () => {
        replay.currentTime = Math.min(matchTime, replay.duration || 57);
      },
      { once: true },
    );
  }
  document.title =
    ($("#main h1")?.textContent || "Tokyo Tennis") + " · Rally Club";
}
function doSeek(t, play = true) {
  const v = $("#replay");
  if (!v) return;
  matchTime = Math.min(56.9, Math.max(0, Number(t) || 0));
  selected = Math.max(
    0,
    lengths.findLastIndex((_, i) => start(i) <= matchTime),
  );
  v.currentTime = matchTime;
  if (play) v.play().catch(() => {});
  document
    .querySelectorAll(".point")
    .forEach((el) =>
      el.classList.toggle("on", Number(el.dataset.v) === selected),
    );
}
function requestEdit(mode) {
  editPrompt = $("#prompt")?.value || "";
  const p = editPrompt.toLowerCase();
  let set = lengths.map((_, i) => i);
  if (mode === "winner" || (mode === "prompt" && /winner|ウィナー/.test(p)))
    set = set.filter((i) => types[i] === "winner");
  else if (mode === "prompt" && /fault|フォルト/.test(p))
    set = set.filter((i) => types[i] === "fault");
  else set.sort((a, b) => lengths[b] - lengths[a]);
  let count =
    mode === "prompt"
      ? Number(p.match(/(\d+)\s*(?:longest|points|rallies|つ|本)/)?.[1] || 3)
      : 3;
  let limit =
    mode === "prompt"
      ? Number(
          p
            .match(/(?:under|within)\s*(\d+)|(?:(\d+)\s*秒)/)
            ?.slice(1)
            .find(Boolean) || 45,
        )
      : 45;
  edits = [];
  let total = 0;
  for (const i of set) {
    if (edits.length < count && total + lengths[i] <= limit) {
      edits.push(i);
      total += lengths[i];
    }
  }
  editModal();
}
function getDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("rally-club-media", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("videos");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function mediaDB(mode, id, file) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("videos", mode),
      store = tx.objectStore("videos"),
      req = file ? store.put(file, id) : store.get(id);
    tx.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
function uploadList() {
  return (state.uploads || []).slice().reverse()
    .map(
      (x) =>
        '<div class="listrow">' +
        action(esc(x.name), "localvideo", x.id) +
        "</div>",
    )
    .join("");
}
function addLocalLists() {
  if (route() === "club" && tab === "video" && state.uploads?.length)
    $("#main").insertAdjacentHTML("beforeend", uploadList());
}
function refresh() {
  render();
  addLocalLists();
}
function closeAndGo(r) {
  closeModal();
  if (route() === r) refresh();
  else go(r);
}
function demoSwitch() {
  resetDemo();
  closeAndGo("club");
}
function showReel(id) {
  const s = (state.shares || []).find((x) => x.id === id);
  if (!s) return;
  if (s.audience === "public") {
    shareModal(
      txt("公開ハイライト", "Public highlight"),
      "highlight?s=" + enc({ ids: s.ids, title: s.title }),
    );
    return;
  }
  block(
    esc(s.title),
    '<div class="stack">' +
      clipVideo(s.ids) +
      meta(
        s.audience === "club"
          ? txt("クラブ内 · ローカルデモ", "Club · local demo")
          : txt("自分のみ · この端末", "Just me · this device"),
      ) +
      "</div>",
  );
}
function getActions() {
  return {
    publicmore: (cursor) => loadPublicGames(cursor),
    liverefresh: () => loadLive(route().split("/")[1]),
    retrymygames: loadMyGames,
    liveclaim: () => liveAction("claim"),
    liveleave: () => {
      if (confirm(txt("この予約を取り消しますか？", "Cancel my place?") + "\n" + $("#livegame").dataset.booking))
        liveAction("leave");
    },
    livecancel: () => {
      if (
        confirm(
          txt(
            "このゲームを中止しますか？",
            "Cancel this game for all players?",
          ),
        )
      )
        liveAction("cancel");
    },
    livecopy: async (id) => {
      try {
        await navigator.clipboard.writeText(canonicalGame(id));
        toast(txt("コピーしました", "Game link copied"));
      } catch {
        block(
          txt("招待リンク", "Game link"),
          '<input readonly id="shareurl" value="' +
            esc(canonicalGame(id)) +
            '">',
        );
        $("#shareurl").select();
      }
    },
    featured: v => {
      gameFilters.format = v==="all" ? "" : v;
      saveFinderFilters();
      refreshShelf();
      $('.shelfchips .on')?.focus({preventScroll:true});
    },
    broaden: key => {
      if (key==="all") gameFilters={area:"",when:"",level:""};
      else if (["area","date","format","when","level"].includes(key)) {
        gameFilters[key]="";
        if (key==="area") delete gameFilters.areas;
        if (key==="when") delete gameFilters.windows;
        if (key==="date") gameFilters.weekend=false;
      }
      saveFinderFilters();
      if (route()==="play") updateFinder();
      else refreshShelf();
    },
    previewpoint: v => playExamplePoint(Number(v)),
    close: closeModal,
    lang: (v) => {
      const draft=route()==="play" && $("#filters") && new FormData($("#filters"));
      const schedule=draft && $("#filters").readSchedule();
      const courts=draft && $("#court-finder:not([hidden])")?.readSearch?.();
      lang = v;
      const url = new URL(location.href);
      if (url.searchParams.has("lang")) {
        url.searchParams.set("lang", v);
        history.replaceState(null, "", url);
      }
      persist();
      refresh();
      if (draft && $("#filters")) {
        const form=$("#filters");
        for (const [name,value] of draft) if (name!=="place") form.elements[name].value=value;
        form.restorePlaces(draft.getAll("place"));
        form.restoreSchedule(schedule);
        if (courts) $("#court-finder").restoreSearch(courts);
      }
      $('.langs [aria-pressed="true"]').focus({preventScroll:true});
    },
    newclub: createClub,
    about: () =>
      block(
        txt("Rally Clubについて", "About Rally Club"),
        "<p>" +
          txt(
            "Rally Clubは、東京でテニスを楽しむ人のためのサービスです。レベルの合う相手を探したり、仲間とリーグ戦を開いたり、試合の動画とスタッツを見ながら次の練習目標を決めたりできます。日本語と英語に対応し、現在は無料で使えます。",
            "Rally Club helps tennis players in Tokyo find partners at their level, organise games and run leagues with friends. Review your match video alongside your stats to decide what to practise next. Available in Japanese and English. Currently free to use.",
          ) +
          "</p>",
      ),
    demo: demoSwitch,
    member: () => {
      state.viewMemberDemo = true;
      resetDemo();
      closeAndGo("home");
    },
    sample: () => {
      closeModal();
      openSample();
    },

    tab: (v) => {
      tab = v;
      refresh();
    },
    league: () => closeAndGo("league"),
    openclub: (v) => {
      state.currentClub = v;
      const l = Object.values(state.leagues || {})
        .reverse()
        .find((x) => x.club === v);
      state.activeLeague = l?.id || demoId;
      state.round = 1;
      tab = "season";
      persist();
      closeAndGo("club");
    },
    publishleague: () => publishSeason(document.querySelector('[data-a="publishleague"]')),
    migrateleague: () => {
      const old=season();
      if(old.id===demoId || old.online)return;
      pendingLeague={...leaguePayload(old),id:crypto.randomUUID(),player:old.people.includes(state.person)?state.person:"",
        prior:[...fixtures(old),...finals(old)].filter(f=>f.entry).map(f=>({fixture:f.id,a:f.a,b:f.b,sets:f.entry.sets}))};
      go("league-preview");
    },
    retryleague: syncSharedSeason,
    recoveryremove: async () => {
      if(!confirm(txt("この動画の共有を停止しますか？","Remove this shared recording?")))return;
      try {await liveFetch("session");await liveFetch("videos/"+route().split("/")[1]+"/remove",{key:qs().get("key")});
        history.replaceState(null,"","#video");refresh();toast(txt("共有を停止しました。","Shared recording removed."));}
      catch {toast(txt("この管理リンクを利用できません。","This removal link is unavailable."));}
    },
    claimseat: () => seasonAction("join",{token:qs().get("invite")}),
    leagueconfirm: (id) => seasonAction("confirm",{fixture:id,version:sharedSeason.results[id].version}),
    leaguedispute: (id) => seasonAction("dispute",{fixture:id,version:sharedSeason.results[id].version}),
    removeleague: () => {if(confirm(txt("このリーグと全スコアを削除しますか？","Delete this league and all its scores?")))seasonAction("remove");},
    invite: () => season().online ? showInvites() :
      shareModal(txt("リーグに招待","Invite to league"),leagueLink(season())),
    copy: async () => {
      const el = $("#shareurl");
      if (!el) return;
      try {
        await navigator.clipboard.writeText(el.value);
      } catch {
        el.select();
        if (!document.execCommand("copy")) {
          toast(txt("リンクを選択しました", "Link selected"));
          return;
        }
      }
      toast(txt("コピーしました", "Link copied"));
    },
    accept: () => {
      if (route().endsWith("demo")) resetDemo();
      else {
        const l = decode(qs().get("s"));
        if (
          !validLeague(l) ||
          typeof l.id !== "string" ||
          !/^[a-f0-9-]{36}$/.test(l.id)
        )
          return;
        (state.leagues ||= {})[l.id] ??= l;
        state.activeLeague = l.id;
        state.currentClub = l.club;
        state.round = 1;
        state.clubs = [...new Set([...(state.clubs || []), l.club])];
        persist();
      }
      tab = "season";
      go("club");
    },
    game: gameDetail,
    postoptions: () => closeAndGo("session/new"),
    postgame: () => closeAndGo("session/new"),
    demopost: () => postGame(null,true),
    repeatgame: repeatGame,
    join: (v) => {
      (state.joined ||= {})[v] = true;
      persist();
      closeModal();
      refreshDemoGames();
      toast(txt("デモに参加しました", "Joined the demo game"));
    },
    leave: (v) => {
      delete state.joined[v];
      persist();
      closeModal();
      refreshDemoGames();
    },
    release: (v) => {
      const g = state.games?.find((x) => x.id === v);
      if (g) {
        g.scope = "local";
        persist();
        closeModal();
        refreshDemoGames();
      }
    },
    quickdate: key => $("#filters").reportValidity() && applyFilters(finderValues(new FormData($("#filters"))),key),
    resetfilters: () => {
      gameFilters = { area: "", when: "", level: "" };
      saveFinderFilters();
      updateFinder();
      $("#filters [name=area]").focus();
    },
    score: scoreForm,
    confirm: (v) => {
      const entry = state.results?.[season().id + "/" + v];
      if (entry && !entry.confirmed) {
        entry.confirmed = true;
        persist();
        refresh();
        toast(txt("結果を確定しました", "Score confirmed"));
      }
    },
    filter: (v) => {
      filter = v;
      const first = types.findIndex((t) => t === v);
      selected = v === "long" ? 0 : Math.max(first, 0);
      matchTime = start(selected);
      refresh();
    },
    point: (v) => doSeek(start(+v)),
    seek: (v) => doSeek(+v),
    savedpoint: (v) => openSample("all", +v),
    faultsample: () => openSample("fault", 1),
    savepoint: () => {
      trackVideo();
      state.points = [
        ...new Set([...(state.points || []), Math.max(selected, 0)]),
      ];
      persist();
      toast(txt("上達の記録に保存しました", "Saved to My progress"));
    },
    discuss: reviewDialog,
    addedit: () => {
      trackVideo();
      edits = [...new Set([...edits, Math.max(selected, 0)])];
      toast(txt("編集に追加しました", "Added to edit"));
    },
    edit: editModal,
    suggest: requestEdit,
    swap: (v) => {
      editPrompt = $("#prompt").value;
      const k = +v;
      for (let n = 1; n <= 8; n++) {
        let candidate = (edits[k] + n) % 8;
        if (!edits.includes(candidate)) {
          edits[k] = candidate;
          break;
        }
      }
      editModal();
    },
    remove: (v) => {
      editPrompt = $("#prompt").value;
      edits.splice(+v, 1);
      editModal();
    },
    picked: () => {
      editPrompt = $("#prompt").value;
      edits = [...new Set([...edits, +$("#pick").value])];
      editModal();
    },
    previewedit: () =>
      block(
        txt("編集プレビュー", "Edit preview"),
        clipVideo(edits) +
          '<div class="actions">' +
          btn(txt("編集に戻る", "Back to edit"), "edit") +
          btn(txt("共有設定", "Sharing options"), "audience", "primary") +
          "</div>",
      ),
    audience,
    ask: coachAsk,
    savedreel: showReel,
    clipseek: (v) => {
      const video =
        document.querySelector("dialog[open] #clipvideo") || $("#clipvideo");
      if (!video) return;
      const ids = video.dataset.ids.split(",");
      video.dataset.index = v;
      video.src = "assets/point-" + ids[+v] + ".webm";
      video.play().catch(() => {});
    },
    practice: () => studioUpload(true),
    upload: () => studioUpload(false),
    localvideo: (id) => closeAndGo("recording/" + id),
  };
}
document.addEventListener("submit", async (e) => {
  const form = e.target;
  e.preventDefault();
  const fd = new FormData(form),
    v = Object.fromEntries(fd);
  switch (form.getAttribute("id")) {
    case "clubform": {
      const club = v.club.trim(),
        person = v.person.trim();
      if (!club || !person) return;
      state.clubs = [...new Set([...(state.clubs || []), club])];
      state.currentClub = club;
      state.activeLeague = demoId;
      state.person = person;
      state.member = true;
      tab = "season";
      persist();
      closeAndGo("club");
      break;
    }
    case "league-invite":
      reviewInvitation(form, v.invitation);
      break;
    case "leagueform": {
      const names = v.people
          .split("\n")
          .map((n) => n.trim())
          .filter(Boolean),
        l = {
          id: crypto.randomUUID(),
          name: v.name.trim(),
          club: v.club.trim(),
          people: names,
          date: v.date,
          venue: v.venue.trim(),
          court: v.court.trim(),
          meeting: v.meeting.trim(),
          details: v.details.trim(),
        };
      if (!l.club || !l.name) {
        toast(txt("クラブ名とリーグ名を入力してください。", "Enter a club and league name."));
        return;
      }
      if (!validLeague(l)) {
        toast(
          txt(
            "異なる8名を入力してください（各25文字以内）。",
            "Enter eight distinct player names, up to 25 characters each.",
          ),
        );
        return;
      }
      l.player = (v.player || "").trim();
      if (l.player && !l.people.includes(l.player)) {
        toast(txt("名簿の名前を選んでください。","Use your name as listed on the roster.")); return;
      }
      pendingLeague = l;
      go("league-preview");
      break;
    }
    case "filters":
      applyFilters(finderValues(fd));
      break;
    case "livejoin": {
      await liveAction("join", v.name.trim());
      break;
    }
    case "gameform": {
      if (["live", "public"].includes(v.scope)) {
        await submitLive(form, v, fd);
        break;
      }
      if (fd.has("booked") && !v.venue.trim()) {
        const input = form.elements.namedItem("venue");
        input.setCustomValidity(
          txt(
            "予約済みの会場名を入力してください。",
            "Enter the name of the booked venue.",
          ),
        );
        input.reportValidity();
        input.setCustomValidity("");
        return;
      }
      if (v.format === "singles" && +v.open > 1) {
        toast(
          txt(
            "シングルスの空き枠は1名です",
            "A singles host can offer one place",
          ),
        );
        return;
      }
      (state.games ||= []).push({
        ...v,
        id: crypto.randomUUID(),
        station: v.station.trim(),
        club: clubKey(),
        open: +v.open,
        fee: +v.fee,
        booked: fd.has("booked"),
      });
      persist();
      closeModal();
      refresh();
      toast(txt("デモを保存しました", "Demo saved"));
      break;
    }
    case "scoreform": {
      if (season().online) {
        if (!totalSets(v.sets)) {toast(leagueFailure("invalid_score"));return;}
        await seasonAction("score",{fixture:v.id,sets:v.sets});break;
      }
      const winner = totalSets(v.sets);
      if (!winner) {
        toast(
          txt(
            "有効な2セット先取の結果を入力してください",
            "Enter a completed best-of-three result",
          ),
        );
        return;
      }
      const l = season(),
        f = [...fixtures(l), ...finals(l)].find((x) => x.id === v.id);
      (state.results ||= {})[l.id + "/" + v.id] = {
        sets: v.sets.trim(),
        winner: winner === 1 ? f.a : f.b,
        confirmed: false,
      };
      persist();
      closeModal();
      refresh();
      break;
    }
    case "noteform":
      if (v.body.trim()) {
        (state.notes ||= []).push({
          n: state.person || "Adil",
          t: Math.floor(matchTime),
          body: v.body.trim(),
        });
        persist();
        closeModal();
        refresh();
      }
      break;
    case "pubform": {
      if (!edits.length) return;
      if (v.audience === "public" && !fd.has("consent")) {
        toast(
          txt("全員の同意を確認してください", "Confirm player agreement first"),
        );
        return;
      }
      const s = {
        id: crypto.randomUUID(),
        title: v.title.trim(),
        ids: [...edits],
        club: clubKey(),
        audience: v.audience,
      };
      (state.shares ||= []).push(s);
      persist();
      if (s.audience === "public") showReel(s.id);
      else {
        closeModal();
        toast(txt("クリップを保存しました", "Edit saved"));
      }
      break;
    }
    case "askform": {
      const ids = fd.getAll("p").map(Number);
      if (!ids.length) {
        toast(txt("ポイントを選んでください", "Select a point"));
        return;
      }
      shareModal(
        txt("限定レビューリンク", "Private review link"),
        "coach?s=" + enc({ ids, question: v.question.trim() }),
      );
      break;
    }
    case "replyform": {
      const s = decode(qs().get("s")),
        vid = $("#clipvideo"),
        idx = +vid.dataset.index;
      s.at = start(s.ids[idx]) + Math.floor(vid.currentTime || 0);
      s.reply = v.reply.trim();
      shareModal(txt("返信を共有", "Share your reply"), "coach?s=" + enc(s));
      break;
    }
    case "uploadform": {
      await importRecording(form,fd);
      break;
    }
  }
});
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-a]");
  if (e.target.closest(".skip")) {
    e.preventDefault();
    $("#main").focus();
  } else if (el) {
    e.preventDefault();
    getActions()[el.dataset.a]?.(el.dataset.v);
  } else if (e.target.closest('dialog a[href^="#"]')) closeModal();
});
document.addEventListener("change", (e) => {
  if (e.target.id === "round") {
    state.round = +e.target.value;
    persist();
    refresh();
  }
  if (e.target.form?.id === "gameform") syncPostFields();
  if (e.target.id === "audience") {
    $("#consentrow").hidden = e.target.value !== "public";
    $("#consentrow input").required = e.target.value === "public";
  }
});
document.addEventListener(
  "ended",
  (e) => {
    const v = e.target;
    if (v.id !== "clipvideo") return;
    const ids = v.dataset.ids.split(","),
      next = +v.dataset.index + 1;
    if (next < ids.length) {
      v.dataset.index = String(next);
      v.src = "assets/point-" + ids[next] + ".webm";
      v.play().catch(() => {});
    }
  },
  true,
);
window.addEventListener("hashchange", () => {
  closeModal();
  openPostRoute();
  refresh();
  window.scrollTo({top:0,left:0,behavior:"instant"});
  $("#main").focus({ preventScroll: true });
  if (afterNavigate) {
    const next = afterNavigate;
    afterNavigate = null;
    next();
  }
});
$("#dialog").addEventListener("click", (e) => {
  if (e.target === $("#dialog")) {
    const r = $("#dialog").getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      closeModal();
  }
});
const sharedOuting = new URLSearchParams(location.search).get("outing");
if (liveGamePattern.test(sharedOuting || "")) history.replaceState(null,"","/#session/"+sharedOuting);
const gameFromInvite = new URLSearchParams(location.search).get("game");
if (gameFromInvite && liveGamePattern.test(gameFromInvite))
  history.replaceState(null, "", "/#live/" + gameFromInvite);
function openPostRoute() {
  if (location.hash !== "#post") return;
  history.replaceState(null, "", "#session/new");
}
openPostRoute();
window.addEventListener("focus", () => {
  if (!document.querySelector("dialog[open]")) { loadPublicGames(); loadMyGames(); }
  if (route().startsWith("live/") && !$("#livejoin input:focus"))
    loadLive(route().split("/")[1]);
});
if (
  !location.hash &&
  (state.member || Object.values(state.joined || {}).some(Boolean))
)
  location.replace("#home");
// Do not render another account's library while resolving the current user.
const libraryReady = liveFetch("profiles/me").then(data => {
  finderOwner=checkHostIdentity(data);
  setCurrentPlayer(data);
  loadRecordingLibrary(data);
  const a = document.querySelector(".accountNav");
  if (a) a.textContent = accountLabel();
}).catch(() => { recordings = null; });
if (/^(video|plus|improve|share|profile|recording|home|play|alerts|welcome)(\/|$)/.test(route())) libraryReady.then(refresh);
else refresh();

async function checkRecordingAccount() {
  if (!recordings) return;
  try {
    const data = await liveFetch("profiles/me");
    if (checkHostIdentity(data) !== recordings.scope)
      location.reload();
  } catch { /* A transient offline state must not switch accounts. */ }
}
window.addEventListener("focus", checkRecordingAccount);
window.addEventListener("pageshow", event => {
  if (event.persisted) checkRecordingAccount();
});
