"use strict";
const liveGamePattern =
  /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
let liveViewVersion = 0;
function liveError(code) {
  const messages = {
    past_game: [
      "未来の開始日時を指定してください。",
      "Choose a start time in the future.",
    ],
    full: ["満員です。", "This game is full."],
    closed: ["受付は終了しました。", "This game is closed."],
    not_found: [
      "このゲームが見つかりません。",
      "This game could not be found.",
    ],
    cookies_required: [
      "参加の管理にはCookieを有効にしてください。",
      "Enable cookies to manage your RSVP.",
    ],
    invalid_event: [
      "入力内容と日時を確認してください。",
      "Check the event details and times.",
    ],
    venue_required: [
      "予約済みの会場名を入力してください。",
      "Enter the booked venue name.",
    ],
  };
  return txt(
    ...(messages[code] || [
      "通信できませんでした。内容を確認して再試行してください。",
      "Could not complete the request. Check the details and try again.",
    ]),
  );
}
async function liveFetch(path, body) {
  const opts = { credentials: "same-origin", cache: "no-store" };
  if (body !== undefined)
    Object.assign(opts, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const response = await fetch("/api/" + path, opts);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
let personalGamesRequest = 0;
async function loadMyGames() {
  const el = document.getElementById("my-live-games");
  if (!el) return;
  const request = ++personalGamesRequest;
  try {
    const { items } = await liveFetch("games/mine");
    if (el.isConnected && request === personalGamesRequest) el.innerHTML = myLiveGames(items);
  } catch {
    if (el.isConnected && request === personalGamesRequest)
      el.innerHTML = meta(txt("自分のゲームを読み込めませんでした。", "Couldn’t load your games.")) +
        btn(txt("再読み込み", "Retry"), "retrymygames", "small");
  }
}
function myLiveGames(games) {
  if (!games.length) return "";
  const now = Date.now();
  const upcoming = [], previous = [];
  for (const g of games) {
    (g.cancelled || Date.parse(g.date + "T" + g.hour + ":00+09:00") < now ? previous : upcoming).push(g);
  }
  const rows = entries => entries.map(g =>
    '<div class="listrow">' + link(esc(dayLabel(g.date) + " · " + g.hour + " · " + g.station) + " · " + (g.role === "host" ? txt("主催", "Hosting") : g.session ? txt("練習会","Session") : txt("参加", "Playing")) +
      (g.cancelled ? " · " + txt("中止", "Cancelled") : ""), (g.session ? "session/" : "live/") + g.id, "link") + "</div>"
  ).join("");
  return '<section class="section bookingList">' +
    (upcoming.length ? "<h2>" + txt("参加・主催予定", "Your upcoming games") + "</h2>" + rows(upcoming) : "") +
    (previous.length ? "<details><summary>" + txt("過去・中止のゲーム", "Past and cancelled games") +
      " (" + previous.length + ")</summary>" + rows(previous.reverse()) + "</details>" : "") + "</section>";
}
function canonicalGame(id) {
  const url = new URL("/", location.origin);
  url.searchParams.set("game", id);
  return url.href;
}
function audienceDescription(scope) {
  if (scope === "public")
    return txt("空きがある間はサイトの募集一覧に表示され、誰でも詳細を見て参加できます。", "Anyone can find this game on Rally Club, see its details and join while spots are open.");
  if (scope === "unlisted" || scope === "live")
    return txt("募集一覧には表示されません。LINEなどでリンクを受け取った人は、転送された場合も参加できます。", "Hidden from game listings. Anyone who receives the link can join, including someone it’s forwarded to.");
  return txt("この端末だけで試せるデモです。", "This practice game is saved on this device.");
}
function publicGameList(mode) {
  return `<div id="public-games" class="games" data-mode="${mode}" aria-live="polite">${meta(txt("募集中のゲームを読み込み中…", "Loading open games…"))}</div>`;
}
function publicGameRow(g) {
  const details = [
    fmt(g.format), lvl(g.level), g.booked ? txt("コート確保済", "Court booked") : txt("コート未定", "Court pending"),
    "¥" + Number(g.fee).toLocaleString(), txt("残り" + g.remaining + "枠", g.remaining + (g.remaining === 1 ? " spot open" : " spots open")),
  ];
  return `<div class="row"><div><div class="gameTitle">${dayLabel(g.date)} · ${esc(g.hour)} · ${esc(g.station)}</div>${meta(details.join(" · "))}</div>${link(txt("詳細を見る", "View game"), "live/" + g.id, "btn small")}</div>`;
}
async function loadPublicGames(cursor = "") {
  const el = $("#public-games");
  if (!el) return;
  const mode = el.dataset.mode;
  const params = new URLSearchParams(mode === "finder" ? gameFilters : {preview: "1"});
  if (mode === "preview" && featuredFormat !== "all") params.set("format", featuredFormat);
  if (cursor) params.set("after", cursor);
  const version = Number(el.dataset.version || 0) + 1;
  el.dataset.version = version;
  try {
    const { items, next } = await liveFetch("games?" + params);
    if (!el.isConnected || Number(el.dataset.version) !== version) return;
    if (!cursor) el.replaceChildren();
    el.querySelector("[data-a=publicmore]")?.remove();
    el.insertAdjacentHTML("beforeend", items.map(publicGameRow).join(""));
    if (!el.children.length) {
      const filtered = mode === "finder" && filterDescription();
      el.innerHTML = meta(filtered
        ? txt("この条件に該当する募集中のゲームはありません。", "No open games match these filters.")
        : txt("現在、公開募集中のゲームはありません。", "No open public games right now.")) +
        (mode === "finder" && !filtered ? link(txt("選手を探す", "Find players"), "players", "link") : "");
    }
    if (mode === "finder" && next)
      el.insertAdjacentHTML("beforeend", btn(txt("もっと見る", "Show more games"), "publicmore", "small", next));
  } catch {
    if (!el.isConnected || Number(el.dataset.version) !== version) return;
    if (cursor) toast(liveError());
    else el.innerHTML = meta(txt("公開ゲームを読み込めませんでした。", "Couldn’t load public games.")) + btn(txt("再試行", "Retry"), "publicmore", "small");
  }
}
function calendarLink(g) {
  const compact = (ms) =>
    new Date(ms)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const url = new URL("https://calendar.google.com/calendar/r/eventedit");
  url.search = new URLSearchParams({
    action: "TEMPLATE",
    text: fmt(g.format) + " · " + (g.venue || g.station) + " · Rally Club",
    dates: compact(g.starts) + "/" + compact(g.starts + g.duration * 60000),
    stz: "Asia/Tokyo",
    etz: "Asia/Tokyo",
    ctz: "Asia/Tokyo",
    location: [g.venue, g.court, g.meeting, g.station]
      .filter(Boolean)
      .join(" · "),
    details: [
      g.details,
      txt("主催者", "Host") + " · " + g.hostName,
      "¥" + g.fee,
      canonicalGame(g.id),
    ]
      .filter(Boolean)
      .join("\n"),
  });
  return url.href;
}
async function submitLive(form, v, fd) {
  const submit = form.querySelector("button[type=submit],button:not([type])");
  submit.disabled = true;
  form.dataset.requestKey ||= crypto.randomUUID();
  try {
    await liveFetch("session");
    const g = await liveFetch("games", {
      ...v,
      visibility: v.scope === "public" ? "public" : "unlisted",
      requestKey: form.dataset.requestKey,
      booked: fd.has("booked"),
      duration: Number(v.duration),
      fee: Number(v.fee),
      open: Number(v.open),
    });
    closeAndGo("live/" + g.id);
  } catch (e) {
    toast(liveError(e.message));
  } finally {
    submit.disabled = false;
  }
}
function bookingAccountControls(g) {
  if (g.claimable)
    return meta(txt("このブラウザで作成したゲスト予約です。アカウントに追加すると、他の端末からも管理できます。",
      "This browser has a guest booking for this game. Link it to your account to manage it on other devices.")) +
      btn(txt("アカウントに追加", "Link to my account"), "liveclaim", "primary");
  if (g.signedIn)
    return meta(txt("同じアカウントでログインすれば、どの端末からでも予約を管理できます。",
      "Sign in with this account on any device to manage your games."));
  return meta(txt("ゲスト予約はこのブラウザで管理できます。ログインすると他の端末でも管理できます。",
    "Guest bookings belong to this browser. Sign in to manage games across devices.")) +
    '<a class="btn small" target="_top" href="/signin-with-chatgpt?return_to=' +
    encodeURIComponent("/#live/" + g.id) + '">' +
    (g.joined || g.isHost ? txt("ログインして予約を引き継ぐ", "Sign in to link this booking") : txt("ログイン", "Sign in")) + "</a>";
}
function liveShell(id) {
  if (!liveGamePattern.test(id)) return emptyPage();
  return (
    '<section id="livegame" class="section" aria-live="polite"><p>' +
    txt("ゲームを読み込み中…", "Loading game…") +
    "</p></section>"
  );
}
async function loadLive(id) {
  const el = $("#livegame");
  if (!el) return;
  const version = ++liveViewVersion;
  try {
    const g = await liveFetch("games/" + id);
    if (!el.isConnected || version !== liveViewVersion) return;
    const typedName = el.querySelector("#livejoin [name=name]")?.value;
    const url = canonicalGame(id),
      line =
        "https://social-plugins.line.me/lineit/share?" +
        new URLSearchParams({ url });
    const status = g.cancelled
      ? txt("中止", "Cancelled")
      : g.closed
        ? txt("終了", "Closed")
        : g.joined
          ? txt("参加確定", "You’re in")
          : g.remaining
            ? g.remaining + txt("枠募集中", g.remaining === 1 ? " spot open" : " spots open")
            : txt("満員", "Full");
    el.innerHTML =
      heading(
        esc(g.station) + " · " + fmt(g.format),
        meta(
          dayLabel(g.date) +
            " · " +
            esc(g.hour) +
            " JST · " +
            g.duration +
            txt("分", " min") +
            " · " +
            lvl(g.level),
        ),
      ) +
      '<div class="twocol"><section class="card pad stack"><h2>' +
      status +
      "</h2>" +
      meta(
        txt("主催者", "Host") +
          " · " +
          esc(g.hostName) +
          " · ¥" +
          g.fee +
          " · " +
          (g.booked
            ? txt("コート確保済", "Court booked")
            : txt("コート未定", "Court pending")),
      ) +
      eventInfo(g) +
      (g.isHost
        ? "<h3>" +
          txt("参加者", "Guest list") +
          " (" +
          (g.roster || []).length +
          "/" +
          g.open +
          ")</h3><p>" +
          ((g.roster || []).map(esc).join(" · ") ||
            txt("まだ参加者はいません。", "No guests yet.")) +
          "</p>"
        : g.joined && !g.cancelled && !g.closed
          ? btn(txt("参加を取り消す", "Cancel my RSVP"), "liveleave", "", id)
          : !g.claimable && !g.cancelled && !g.closed && g.remaining
            ? '<form id="livejoin" class="stack"><label class="field">' +
              txt("主催者に表示する名前", "Name for the organizer") +
              '<input name="name" required maxlength="40" autocomplete="nickname" value="' +
              esc(typedName ?? currentPlayer?.name ?? "") + '"></label><button class="btn primary">' +
              txt("参加を確定", "Confirm my spot") +
              "</button></form>"
            : "") +
      bookingAccountControls(g) +
      (g.isHost && !g.cancelled && !g.closed
        ? btn(txt("ゲームを中止", "Cancel game"), "livecancel", "small", id)
        : "") +
      '</section><aside class="card pad stack"><h2>' +
      txt("招待とカレンダー", "Invite & calendar") +
      "</h2>" +
      "<strong>" + (g.visibility === "public" ? txt("一般公開", "Public on Rally Club") : txt("リンク限定", "Link only")) + "</strong>" +
      meta(audienceDescription(g.visibility)) +
      '<div class="actions"><a class="btn primary" rel="noopener noreferrer" target="_blank" href="' +
      esc(line) +
      '">' +
      txt("LINEで共有", "Share on LINE") +
      "</a>" +
      btn(txt("リンクをコピー", "Copy game link"), "livecopy", "", id) +
      "</div>" +
      (!g.cancelled
        ? '<a class="btn" target="_blank" rel="noopener noreferrer" href="' +
          esc(calendarLink(g)) +
          '">' +
          txt("Google カレンダーに追加", "Add to Google Calendar") +
          "</a>" +
          meta(
            txt(
              "Googleで保存してください。最新の開催情報はこのページで確認できます。",
              "Save the event in Google Calendar. Check this game page for the latest status.",
            ),
          )
        : "") +
      "</aside></div>";
  } catch (e) {
    if (el.isConnected && version === liveViewVersion)
      el.innerHTML =
        "<p>" +
        liveError(e.message) +
        "</p>" +
        btn(txt("再読み込み", "Retry"), "liverefresh");
  }
}
async function liveAction(act, name = "") {
  const id = route().split("/")[1];
  if (!liveGamePattern.test(id)) return;
  try {
    await liveFetch("games/" + id + "/" + act, { name });
    await loadLive(id);
  } catch (e) {
    toast(liveError(e.message));
    await loadLive(id);
  }
}
function livePostFields() {
  return (
    '<div class="grid2"><label class="field">' +
    txt("主催者名", "Host display name") +
    '<input name="hostName" maxlength="40" value="' +
    esc(currentPlayer?.name || state.person || "") +
    '" autocomplete="nickname"></label><label class="field">' +
    txt("開催時間（分）", "Duration (minutes)") +
    '<input name="duration" type="number" min="15" max="720" value="90" required></label></div>'
  );
}
function syncPostFields() {
  const form = $("#gameform");
  if (form) {
    const fields = form.elements;
    fields.open.max = fields.format.value === "singles" ? "1" : "3";
    if (fields.format.value === "singles") fields.open.value = "1";
    fields.venue.required = fields.booked.checked;
    const scope = fields.scope.value;
    form.elements.hostName.required = ["live", "public"].includes(scope);
    form.querySelector("#scope-hint").textContent = audienceDescription(scope);
  }
}
