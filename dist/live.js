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
    schedule_conflict: ["同じ時間帯に別の参加予定があります。ホームで予定を確認してください。","You’re already playing at that time. Check your schedule on Home."],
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
function gameRoute(g, slot) {
  if (!g.session) return "live/" + g.id;
  return "session/" + g.id + (Number.isInteger(slot) ? "?slot=" + slot : "");
}
function scheduleCard({game:g,slot,slots}, kind, now) {
  if (g.spare) return spareScheduleCard(g,slot,now);
  const offer = kind === "offer", past = kind === "past";
  const routeId = gameRoute(g, slot.id);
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
    <div class="actions">${link(txt("参加できる募集を探す","Find a game"),"play","btn primary")}${btn(txt("参加者を募集する","Organise a game"),"postoptions")}</div></section>`;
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
  return `<div id="public-games" class="games" data-mode="${mode}" data-spare-places aria-live="polite">${meta(txt("募集中の枠を確認中…","Checking availability…"))}</div>`;
}
function finderAreas(filters) {
  // Existing searches have one area string.
  return Array.isArray(filters.areas) ? filters.areas : filters.area ? [filters.area] : [];
}
function finderParams(filters) {
  const params = new URLSearchParams();
  for (const area of finderAreas(filters)) params.append("area",area);
  for (const window of filters.windows || []) params.append("window",window);
  for (const key of ["format","when","level","date"])
    if (filters[key]) params.set(key,filters[key]);
  if (filters.level && filters.flex) params.set("flex",filters.flex);
  if (filters.weekend) {
    params.delete("date");
    for (const date of weekendDates(tokyoToday())) params.append("date",date);
  }
  return params;
}
function listingStart(g) {
  return g.start ?? Date.parse(g.date+"T"+g.hour+":00+09:00");
}
function publicGameRow(g) {
  const start = listingStart(g);
  const time = g.end || g.duration ? timeRange(start,g.end || start+g.duration*60000) : g.hour;
  const place = [sessionPlace(g.venue,publicStation(g)),g.court].filter(Boolean).map(esc).join(" · ");
  const format = sessionFormat(g.format);
  const open = g.remaining>0;
  const status = open ? txt("残り"+g.remaining+"人",g.remaining+(g.remaining===1?" spot left":" spots left")) :
    txt("満員・キャンセル待ち","Full · Waitlist");
  const details = [format,g.level ? lvl(String(g.level)) : txt("レベル不問","All levels"),
    g.booked ? txt("コート確保済み","Court booked") : txt("コート未定","Court to be confirmed"),
    g.fee ? "¥"+Number(g.fee).toLocaleString()+txt("／人"," per player") : txt("無料","Free")];
  const action = g.spare ? spareJoinForm(g) :
    link(open ? txt("詳細・参加","View game") : txt("キャンセル待ちへ","View waitlist"),
      gameRoute(g,g.slot),"btn small");
  return `<article class="finder-row" data-source="${g.spare?"spare":g.session?"session":"game"}">
    <div><div class="gameTitle">${dayLabel(g.date)} · ${esc(time)} JST</div>
    <strong>${place}</strong>${meta(details.join(" · "))}</div>
    <div class="finder-join"><strong>${status}</strong>${action}</div></article>`;
}
function mergedListings(games, sessions, spares) {
  // Never derive a private invitation ID from an anonymous spare token.
  const rows = [
    ...games.map(g=>({...g,session:false,spare:false})),
    ...sessions.map(g=>({...g,session:true,spare:false})),
    ...spares.map(({token,venue,court,date,hour,start,end,level,fee,format,booked})=>
      ({token,venue,court,date,hour,start,end,level,fee,format,booked,remaining:1,spare:true})),
  ];
  return rows.filter(g=>g.remaining>0 || (g.session && g.waitlist && g.remaining===0))
    .sort((a,b)=>listingStart(a)-listingStart(b));
}
async function finderInventory(params, active) {
  const feed = async path => {
    const query = new URLSearchParams(params);
    const items = [], seen = new Set();
    while (active()) {
      const page = await liveFetch(path+"?"+query);
      if (!Array.isArray(page.items)) throw Error("invalid_list");
      items.push(...page.items);
      if (!page.next) break;
      if (seen.has(page.next)) throw Error("invalid_cursor");
      seen.add(page.next);
      query.set("after",page.next);
    }
    return items;
  };
  const responses = await Promise.allSettled(["games","sessions/public","sessions/spares"].map(feed));
  return {items:mergedListings(...responses.map(r=>r.value || [])),
    incomplete:responses.some(r=>r.status==="rejected")};
}
function nearestAlternatives(items, params) {
  // Prefer a single change to the search. Rank by shared area and time,
  // without claiming a physical distance between stations.
  const dates=params.getAll("date");
  const matches=publicLocationsFilter(params);
  const weekly=publicWeeklyFilter(params);
  const [from,until]=publicTimeBounds(params.get("when"));
  const levels=publicLevelRange(params);
  const score=g=>{
    const changes=[];
    if (matches && !matches(g)) changes.push("area");
    if (dates.length && !dates.includes(g.date)) changes.push("date");
    if (g.hour<from || g.hour>=until || (weekly && !weekly(g))) changes.push("when");
    if (params.get("format") && params.get("format")!==g.format) changes.push("format");
    if (levels.length && g.level && !levels.includes(tennisLevel(String(g.level)))) changes.push("level");
    const days = dates.length ? Math.min(...dates.map(d=>Math.abs(Date.parse(d)-Date.parse(g.date))))/86400000 : 0;
    return {g,changes,rank:changes.length*100+(changes.includes("area")?30:0)+Math.min(days,28)};
  };
  return items.filter(g=>g.remaining>0).map(score).filter(x=>x.changes.length===1)
    .sort((a,b)=>a.rank-b.rank || listingStart(a.g)-listingStart(b.g)).slice(0,3);
}
function renderInventory(el) {
  const {items,incomplete,alternatives,filtered} = el._inventory;
  const finder=el.dataset.mode==="finder";
  const open=items.filter(g=>g.remaining>0);
  const places=open.reduce((n,g)=>n+Number(g.remaining),0);
  const hero=$("#finder-home-count");
  if (hero) hero.textContent=incomplete || !places ? "" : filtered ?
    txt("該当 "+places+"人",places+(places===1?" matching spot":" matching spots")) :
    txt("空き "+places+"人",places+(places===1?" spot open":" spots open"));
  const count=txt(open.length+"件・空き"+places+"人",open.length+(open.length===1?" listing":" listings")+" · "+places+(places===1?" spot":" spots"));
  let html = incomplete ? '<div class="gameEmpty">'+meta(txt("一部の募集を確認できませんでした。","Some listings couldn’t be checked."))+
    btn(txt("再試行","Retry"),"publicmore","small")+'</div>' : "";
  if (items.length && !incomplete) html+=`<p class="finder-count">${count}${items.length>open.length ?
    txt("・キャンセル待ち"+(items.length-open.length)+"件"," · "+(items.length-open.length)+" with a waitlist only"):""}</p>`;
  if (!items.length && !incomplete) {
    const message=filtered ? txt("この条件に合う募集はまだありません。","No games match these filters yet.") :
      txt("現在、参加できる募集はありません。","No open games right now.");
    html+='<div class="gameEmpty">'+meta(message)+'<div class="actions">'+
      (finder ? `<button type="button" class="btn primary small" data-play-go="players">${txt("近いレベルの相手を探す","Find players at my level")}</button>
        <button type="button" class="btn small" data-play-go="courts">${txt("空きコートを探す","Find a court")}</button>` : link(txt("空き時間を登録する","Set my availability"),"play?availability=1","btn primary small"))+
      link(txt("招待のデモを見る","Try a sample invite"),"session/demo","link")+'</div></div>';
  }
  html+=items.slice(0,el._shown).map(publicGameRow).join("");
  if (items.length>el._shown)
    html+=finder ? btn(txt("もっと見る","Show more games"),"publicmore","small","more") :
      link(txt("すべての募集を見る","See all games"),"play","btn small");
  if (alternatives.length) {
    const labels={area:txt("別のエリア","Different area"),format:txt("別の種目","Different format"),
      when:txt("別の曜日・時間帯","Different day or time"),date:txt("別の日","Different date"),level:txt("別のレベル","Different level")};
    html+=`<section class="finder-alternatives"><h3>${txt("条件を1つ変えると参加できる募集","Games that match all but one filter")}</h3>
      ${alternatives.map(({g,changes})=>`<div><span class="finder-difference">${labels[changes[0]]}</span>${meta(dayLabel(g.date)+" · "+esc(g.hour)+" · "+esc(g.venue||g.station)+" · "+sessionFormat(g.format)+(g.level?" · "+lvl(String(g.level)):""))}${btn(txt("この条件を外す","Remove this filter"),"broaden","small",changes[0])}</div>`).join("")}</section>`;
  }
  // Keep an unfinished spare-place name through refreshes and pagination.
  const drafts=new Map([...el.querySelectorAll(".spareForm")].map(f=>[f.dataset.token,f.elements.player.value]));
  el.innerHTML=html;
  for (const form of el.querySelectorAll(".spareForm"))
    if (drafts.has(form.dataset.token)) form.elements.player.value=drafts.get(form.dataset.token);
}
async function loadPublicGames(cursor = "") {
  const el = $("#public-games");
  if (!el || el.querySelector(".spareForm button:disabled")) return;
  if (cursor==="more" && el._inventory) {
    el._shown+=30;
    renderInventory(el);
    return;
  }
  const version = el._version = (el._version||0)+1;
  const active = () => el.isConnected && el._version===version;
  const params = finderParams(currentFinderFilters());
  const result = await finderInventory(params,active);
  if (!active()) return;
  const filtered = !!params.toString();
  let alternatives = [];
  if (!result.incomplete && filtered && !result.items.some(g=>g.remaining>0)) {
    const other = await finderInventory(new URLSearchParams(),active);
    if (!active()) return;
    alternatives = nearestAlternatives(other.items,params);
  }
  if (el.querySelector(".spareForm button:disabled")) return;
  el._inventory={...result,filtered,alternatives};
  el._shown=el.dataset.mode==="finder" ? el._shown||30 : 3;
  renderInventory(el);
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
      g.spare ? location.origin + "/#home" : g.session ? location.origin + (g.visibility==="public" ? "/#session/" : "/?outing=") + g.id : canonicalGame(g.id),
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
    const active=!g.cancelled && !g.closed;
    const share=active ? '<div class="actions">'+
      btn(txt("招待リンクをコピー","Copy invite link"),"livecopy",g.isHost?"primary":"",id)+
      '<a class="btn" rel="noopener noreferrer" target="_blank" href="'+esc(line)+'">'+txt("LINEで共有","Share on LINE")+'</a></div>' : "";
    const calendar=active && g.joined ?
      '<a class="btn" target="_blank" rel="noopener noreferrer" href="'+esc(calendarLink(g))+'">'+
        txt("Google カレンダーに追加","Add to Google Calendar")+'</a>' : "";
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
      (g.isHost ? share : calendar) +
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
      (g.isHost || g.joined || g.claimable ? bookingAccountControls(g) :
        !active || !g.remaining ? link(txt("他の募集を見る","Find another game"),"play","btn primary") : "") +
      '</section><aside class="card pad stack"><h2>' +
      txt("招待と公開範囲", "Invitation and audience") +
      "</h2>" +
      "<strong>" + (g.visibility === "public" ? txt("一般公開", "Public on Rally Club") : txt("リンク限定", "Link only")) + "</strong>" +
      meta(audienceDescription(g.visibility)) +
      (g.isHost ? "" : share) +
      (g.isHost && g.signedIn && active && !g.claimable ? inviteGroupButton("live",id) : "") +
      (g.isHost ? btn(txt("このゲームを再募集", "Repeat game"),"repeatgame","",id) : "") +
      (g.isHost && active ? btn(txt("ゲーム全体を中止","Cancel for everyone"),"livecancel","small",id) : "") +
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
