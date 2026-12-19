"use strict";
const liveGamePattern =
  /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
let liveViewVersion = 0;
function liveError(code) {
  const messages = {
    forbidden: ["主催者のみ操作できます。", "Only the host can do this."],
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
let personalGamesRequest = 0, schedulePoll;
async function loadMyGames() {
  const el = $("#my-live-games");
  if (!el || el.dataset.saving) return;
  const request = ++personalGamesRequest;
  try {
    const { items, signedIn, expired } = await liveFetch("games/mine");
    if (!el.isConnected || request !== personalGamesRequest) return;
    placeUpdates(items,expired);
    const html = myLiveGames(items, signedIn);
    if (html === el._schedule) return;
    const expanded = el.querySelector("details[open]");
    el.innerHTML = html;
    el._schedule = html;
    if (expanded && el.querySelector("details")) el.querySelector("details").open = true;
  } catch {
    if (el.isConnected && request === personalGamesRequest) {
      el._schedule = null;
      el.innerHTML = meta(txt("予約を読み込めませんでした。", "Couldn’t load your games.")) +
        btn(txt("再読み込み", "Retry"), "retrymygames", "small");
    }
  }
}
function timeRange(start, end) {
  const clock = new Intl.DateTimeFormat("en-GB", {timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit"});
  const day = ms => Math.floor((ms + 9*3600000) / 86400000);
  return clock.format(start) + "–" + clock.format(end) + (day(end) > day(start) ? " (+1)" : "");
}
function scheduleGroups(items, now) {
  const offers = [], upcoming = [], waiting = [], previous = [];
  for (const game of items) {
    const slots = game.session ? game.slots : [{
      ...game, start:game.starts, end:game.starts + game.duration*60000,
      mine:game.role === "host" ? null : "confirmed",
    }];
    const active = slots.filter(s => !game.cancelled && s.end > now);
    const confirmed = active.find(s => s.mine === "confirmed");
    for (const slot of active) {
      if (slot.mine === "offered" && slot.start > now) offers.push({game,slot});
    }
    // Keep all reservations for a session together, even when one slot is waitlisted.
    const next = confirmed || (game.role === "host" ? active[0] : null);
    const queued = active.find(s => s.mine === "waiting" && s.start > now);
    if (next) upcoming.push({game,slots,slot:next});
    else if (queued) waiting.push({game,slots,slot:queued});
    else if (!active.some(s => s.mine === "offered" && s.start > now))
      previous.push({game,slots,slot:slots.at(-1)});
  }
  const byTime = (a,b) => a.slot.start-b.slot.start;
  upcoming.sort(byTime);
  const index = upcoming.findIndex(x => x.slot.mine === "confirmed");
  const next = index >= 0 ? upcoming.splice(index,1)[0] : null;
  return {offers:offers.sort(byTime),next,upcoming,waiting:waiting.sort(byTime),previous:previous.sort(byTime).reverse()};
}
function scheduleCard({game:g,slot,slots}, kind, now) {
  if (g.spare) return spareScheduleCard(g,slot,now);
  const offer = kind === "offer", past = kind === "past";
  const routeId = (g.session ? "session/" : "live/") + g.id;
  const view = link(txt("詳細を見る", "View game"),routeId,"btn small" + (offer ? "" : " primary"));
  const labels = sessionLabels();
  const slotLine = s => {
    const status = g.cancelled ? txt("中止","Cancelled") : s.end <= now ? txt("終了","Ended") :
      s.start <= now && s.mine !== "confirmed" ? txt("受付終了","Closed") :
      s.mine ? labels[s.mine] + (s.position ? " #" + s.position : "") : txt("主催のみ","Hosting only");
    const court = s.court && (/court|コート/i.test(s.court) ? "" : txt("コート ","Court ")) + esc(s.court);
    const title = [timeRange(s.start,s.end),court].filter(Boolean);
    const details = [g.session && s.format ? sessionFormat(s.format) : g.format && fmt(g.format), s.level ? lvl(s.level) : txt("全レベル","All levels"),
      "¥" + s.fee.toLocaleString(), typeof g.booked === "boolean" && (g.booked ? txt("コート確保済","Court booked") : txt("コート未定","Court pending"))];
    const calendar = !past && (s.mine === "confirmed" || (!s.mine && g.role === "host")) && s.end > now
      ? `<a class="link" target="_blank" rel="noopener noreferrer" href="${esc(calendarLink({...g,...s,id:g.id,starts:s.start}))}">${txt("カレンダーに追加","Add to calendar")}</a>` : "";
    return `<div class="scheduleSlot"><div class="spread wrap"><strong>${title.join(" · ")}</strong><span class="slotBadge">${status}</span></div>${meta(details.filter(Boolean).join(" · "))}${calendar}</div>`;
  };
  const directions = !past && g.venue ? `<a class="btn small" target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(g.venue)}">${txt("経路を見る","Directions")}</a>` : "";
  const controls = offer && !slot.guestEntry ? `<div class="actions">
    <button class="btn primary" data-offer="accept">${txt("参加を確定","Accept place")}</button>
    <button class="btn" data-offer="decline">${txt("辞退する","Decline")}</button></div>` : "";
  return `<article class="scheduleCard card pad ${kind}" data-event="${g.id}" data-slot="${slot.id}" data-entry="${slot.entry || ""}">
    <div class="spread wrap"><strong class="scheduleDate">${dayLabel(g.date)} · JST</strong>${g.role === "host" ? `<span class="demoTag">${txt("主催","Hosting")}</span>` : ""}</div>
    <h3>${esc(g.venue || g.station)}</h3>${g.session ? meta(esc(g.title)) : ""}
    ${slotLine(slot)}
    ${offer && slot.offerUntil ? `<strong class="placeDeadline">${offerDeadline(slot.offerUntil)}</strong>` : ""}
    ${(slots || []).filter(s => s!==slot).map(slotLine).join("")}
    ${g.meeting && !past ? `<p>${txt("集合場所","Meet at")} · ${esc(g.meeting)}</p>` : ""}
    ${offer && slot.guestEntry ? meta(txt("詳細からゲスト予約をアカウントに追加して返答してください。","Open the game and link this guest booking to respond.")) : controls}
    <div class="actions">${view}${directions}</div>
    ${past ? afterPlaying(g,slots) : kind==="next" && readPractice().cue ? '<div class="focusNote">'+txt("練習テーマ","Practice focus")+' · '+esc(readPractice().cue)+'</div>' : ""}
  </article>`;
}
function myLiveGames(games,signedIn) {
  if (route() === "play") return games.length ? link(txt("ホームで予定を確認","See my schedule on Home"),"home","link") : "";
  const now = Date.now();
  const {offers,next,upcoming,waiting,previous} = scheduleGroups(games,now);
  const group = (title, entries, kind) => entries.length ? `<section class="scheduleGroup">
    <h2>${title}</h2>${entries.map(x => scheduleCard(x,kind,now)).join("")}</section>` : "";
  const empty = `<section class="scheduleEmpty"><h2>${txt("これからの予定はありません","No upcoming games")}</h2>
    <div class="actions">${link(txt("ゲームを探す","Find a game"),"play","btn primary")}${btn(txt("ゲームを募集","Organise a game"),"postoptions")}</div></section>`;
  if (!games.length) return route() === "home" && !$("#main .hero") ? empty : "";
  return `<div class="bookingList">
    ${group(txt("返答が必要です","Needs your response"), offers, "offer")}
    ${group(txt("次の参加予定","Your next game"),next ? [next] : [],"next")}
    ${group(txt("今後の予定","Upcoming games"),upcoming,"upcoming")}
    ${group(txt("キャンセル待ち","Waitlisted"),waiting,"waiting")}
    ${!offers.length && !next && !upcoming.length && !waiting.length ? empty : ""}
    ${previous.filter(({game,slots})=>!game.cancelled && (!game.session || slots.some(s=>s.mine==="confirmed"))).slice(0,1).map(({game,slots})=>
      '<section class="card pad"><strong>'+txt("前回のゲーム","Last game")+' · '+dayLabel(game.date)+' · '+esc(game.venue||game.station)+'</strong>'+afterPlaying(game,slots)+'</section>').join("")}
    ${previous.length ? `<details><summary>${txt("過去・中止のゲーム","Past and cancelled games")} (${previous.length})</summary>${previous.map(x=>scheduleCard(x,"past",now)).join("")}</details>` : ""}
    ${!signedIn ? meta(txt("ゲスト予約はこのブラウザに紐づきます。他の端末で管理するには、ここでログインして各予約の詳細からアカウントに追加してください。","Guest bookings stay in this browser. To use another device, sign in here and link each booking from its game page.")) : ""}
  </div>`;
}
document.addEventListener("click", async e => {
  const button = e.target.closest("[data-offer]");
  if (!button) return;
  const el = button.closest("#my-live-games"), card = button.closest("[data-event]");
  if (!el || el.dataset.saving) return;
  const {event,slot,entry} = card.dataset;
  if (button.dataset.offer === "decline" && !confirm(txt("この枠を辞退しますか？","Decline this place?") + "\n" + [".scheduleDate","h3",".scheduleSlot strong"].map(q => card.querySelector(q).textContent).join(" · "))) return;
  el.dataset.saving = "1";
  ++personalGamesRequest;
  try {
    await liveFetch("sessions/"+event+"/"+button.dataset.offer,{slot:Number(slot),entry:Number(entry)});
    toast(button.dataset.offer === "accept" ? txt("参加が確定しました","Place confirmed") : txt("辞退しました","Place declined"));
  } catch (err) {
    toast(sessionMessage(err));
  } finally {
    delete el.dataset.saving;
    await loadMyGames();
  }
});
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
  if (mode === "finder" && gameFilters.weekend) {
    params.delete("date");
    for (const date of weekendDates(tokyoToday())) params.append("date",date);
  }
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
      const filtered = mode === "finder" ? filterDescription() : featuredFormat !== "all";
      const message = filtered ? txt("該当するゲームがありません。条件を広げてみましょう。","No matches. Try a wider search.") :
        txt("現在、募集中のゲームはありません。自分で募集してみませんか？","No open games right now. You can organise one.");
      const action = filtered ? (mode === "finder" ? btn(txt("すべて表示","Show all games"),"resetfilters","small") :
        btn(txt("すべて表示","Show all games"),"featured","small","all")) :
        btn(txt("ゲームを募集","Organise a game"),"postoptions","small");
      el.innerHTML = `<div class="gameEmpty">${meta(message)}${action}</div>`;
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
    text: (g.title || fmt(g.format)) + " · " + (g.venue || g.station) + " · Rally Club",
    dates: compact(g.starts) + "/" + compact(g.end ?? (g.starts + g.duration * 60000)),
    stz: "Asia/Tokyo",
    etz: "Asia/Tokyo",
    ctz: "Asia/Tokyo",
    location: [g.venue, g.court, g.meeting, !g.session && g.station]
      .filter(Boolean)
      .join(" · "),
    details: [
      g.details,
      g.hostName && txt("主催者", "Host") + " · " + g.hostName,
      "¥" + g.fee,
      g.spare ? location.origin + "/#home" : g.session ? location.origin + "/?outing=" + g.id : canonicalGame(g.id),
    ]
      .filter(Boolean)
      .join("\n"),
  });
  return url.href;
}
function nextRepeatDate(source, today = tokyoToday()) {
  if (source >= today) return localDate(source, 7);
  const elapsed = (Date.parse(today) - Date.parse(source)) / 86400000;
  return localDate(today, 7 - elapsed % 7);
}
function repeatChecks(session) {
  return `<fieldset class="repeatChecks stack"><legend>${txt("新しい募集の確認","Confirm the new invitation")}</legend>
    <label class="field">${txt("コートの予約状況","Court reservation")}
      <select name="courtStatus" required>
        <option value="">${txt("選択してください","Choose status")}</option>
        <option value="booked">${txt("確保済み","Booked")}</option>
        <option value="pending">${txt("未確保","Not booked yet")}</option>
      </select>
    </label>
    ${meta(txt("施設の予約は別途必要です。参加者やキャンセル待ちは引き継ぎません。","Book the facility separately. Previous players and waitlists won’t carry over."))}
    ${session ? meta(audienceDescription("unlisted")) : ""}
    <label class="checkLine"><input type="checkbox" name="confirmed" required>
      ${session ? txt("日時・コート・リンク限定の公開範囲を確認しました。","I confirm the date, courts and link-only audience.") :
        txt("日時・コート・公開範囲を確認しました。","I confirm the date, court and audience above.")}</label></fieldset>`;
}
function fillRepeat(form, source, keys) {
  form.dataset.repeat = source.id;
  for (const key of keys) {
    const field = form.elements.namedItem(key);
    field.value = source[key] ?? "";
    field.dataset.edited = "1";
  }
  form.elements.date.value = nextRepeatDate(source.date);
  const reset = e => {
    if (e.target.name !== "confirmed") form.elements.confirmed.checked = false;
    if (["date","court","venue","hour","duration"].includes(e.target.name) || e.target.closest("[data-session-action]"))
      form.elements.courtStatus.value = "";
  };
  form.addEventListener("input", reset);
  form.addEventListener("click", e => { if (e.target.closest("[data-session-action]")) reset(e); });
}
async function repeatGame(id) {
  try {
    const g = await liveFetch("games/"+id);
    if (route() !== "live/"+id) return;
    if (!g.isHost) return toast(liveError("forbidden"));
    postGame(g);
  } catch (e) {toast(liveError(e.message));}
}
async function submitLive(form, v, fd) {
  const submit = form.querySelector("button[type=submit],button:not([type])");
  if (submit.disabled) return;
  submit.disabled = true;
  form.dataset.requestKey ||= crypto.randomUUID();
  try {
    await liveFetch("session");
    const g = await liveFetch("games", {
      ...v,
      visibility: v.scope === "public" ? "public" : "unlisted",
      requestKey: form.dataset.requestKey,
      repeatOf: form.dataset.repeat,
      confirmed: fd.has("confirmed"),
      booked: form.dataset.repeat ? v.courtStatus === "booked" : fd.has("booked"),
      duration: Number(v.duration),
      fee: Number(v.fee),
      open: Number(v.open),
    });
    if (form.isConnected && $("#dialog").open) closeAndGo("live/" + g.id);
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
    el.dataset.booking = [dayLabel(g.date),timeRange(g.starts,g.starts+g.duration*60000),g.venue || g.station,g.court].filter(Boolean).join(" · ");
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
          ? btn(txt("自分の参加を取り消す", "Cancel my place"), "liveleave", "", id)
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
        ? btn(txt("ゲーム全体を中止", "Cancel for everyone"), "livecancel", "small", id)
        : "") +
      '</section><aside class="card pad stack"><h2>' +
      txt("招待とカレンダー", "Invite & calendar") +
      "</h2>" +
      (g.isHost && g.signedIn && !g.cancelled && !g.closed && !g.claimable ? inviteGroupButton("live",id) : "") +
      (g.isHost ? btn(txt("このゲームを再募集", "Repeat game"),"repeatgame","",id) : "") +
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
    fields.venue.required = fields.courtStatus ? fields.courtStatus.value === "booked" : fields.booked.checked;
    const scope = fields.scope.value;
    form.elements.hostName.required = ["live", "public"].includes(scope);
    form.querySelector("#scope-hint").textContent = audienceDescription(scope);
  }
}
