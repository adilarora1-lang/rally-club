const uuid =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const reply = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
function fail(code, status = 400) {
  throw Object.assign(new Error(code), { status });
}
function string(value, limit, required = false) {
  if (
    typeof value !== "string" ||
    value.trim().length > limit ||
    (required && !value.trim())
  )
    fail("invalid_event");
  return value.trim();
}
function validate(v) {
  const g = {};
  const visibility = v.visibility === undefined ? "unlisted" : v.visibility;
  if (!["public", "unlisted"].includes(visibility)) fail("invalid_event");
  for (const [key, limit, required] of [
    ["station", 80, true],
    ["venue", 80, false],
    ["court", 30, false],
    ["meeting", 160, false],
    ["details", 500, false],
    ["hostName", 40, true],
  ])
    g[key] = string(v[key] ?? "", limit, required);
  if (
    !uuid.test(v.requestKey) ||
    !/^\d{4}-\d\d-\d\d$/.test(v.date) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.hour) ||
    typeof v.booked !== "boolean"
  )
    fail("invalid_event");
  const starts = Date.parse(v.date + "T" + v.hour + ":00+09:00");
  if (
    !Number.isFinite(starts) ||
    new Date(starts + 9 * 3600000).toISOString().slice(0, 16) !==
      v.date + "T" + v.hour
  )
    fail("invalid_event");
  if (starts <= Date.now()) fail("past_game");
  if (
    !["singles", "doubles"].includes(v.format) ||
    !tennisLevel(v.level)
  )
    fail("invalid_event");
  for (const [n, min, max] of [
    ["duration", 15, 720],
    ["open", 1, v.format === "singles" ? 1 : 3],
    ["fee", 0, 100000],
  ])
    if (!Number.isInteger(v[n]) || v[n] < min || v[n] > max)
      fail("invalid_event");
  if (v.booked && !g.venue) fail("venue_required");
  return {
    ...g,
    visibility,
    date: v.date,
    hour: v.hour,
    duration: v.duration,
    open: v.open,
    fee: v.fee,
    format: v.format,
    level: tennisLevel(v.level),
    booked: v.booked,
    starts,
  };
}
async function digest(value) {
  const b = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(b), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
async function readBody(r, limit = 8192) {
  if (!r.headers.get("content-type")?.startsWith("application/json"))
    fail("json_required", 415);
  const reader = r.body?.getReader();
  if (!reader) fail("invalid_event");
  let length = 0,
    raw = "";
  const decoder = new TextDecoder();
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    length += part.value.length;
    if (length > limit) {
      await reader.cancel();
      fail("too_large", 413);
    }
    raw += decoder.decode(part.value, { stream: true });
  }
  try {
    const v = JSON.parse(raw + decoder.decode());
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {}
  fail("invalid_event");
}
async function snapshot(db, id, who, guest, signedIn) {
  const row = await db
    .prepare(
      "SELECT event,host,capacity,starts,cancelled,visibility,(SELECT COUNT(*) FROM bookings WHERE game=games.id) AS used,EXISTS(SELECT 1 FROM bookings WHERE game=games.id AND guest=?) AS joined,EXISTS(SELECT 1 FROM bookings WHERE game=games.id AND guest=?) AS browser_joined FROM games WHERE id=?",
    )
    .bind(who, guest, id)
    .first();
  if (!row) fail("not_found", 404);
  const isHost = row.host === who;
  const roster = isHost
    ? (
        await db
          .prepare("SELECT name FROM bookings WHERE game=? ORDER BY rowid")
          .bind(id)
          .all()
      ).results.map((x) => x.name)
    : undefined;
  return {
    ...JSON.parse(row.event),
    visibility: row.visibility,
    id,
    remaining: row.capacity - row.used,
    joined: !!row.joined,
    isHost,
    signedIn,
    claimable: signedIn && (row.host === guest || !!row.browser_joined),
    cancelled: !!row.cancelled,
    closed: row.starts <= Date.now(),
    roster,
  };
}
// Apply the same Unicode matching to old and new game text. Read in ordered
// batches until the requested page is full, retaining the last visible cursor.
async function gameRows(db, select, bindings, area, limit) {
  const matches = area && publicAreaFilter(area);
  const size = matches ? 128 : limit;
  const items = [];
  let cursor;
  for (;;) {
    const after = cursor ? " AND (g.starts,g.id)>(?,?)" : "";
    const { results } = await db.prepare(select + after + " ORDER BY g.starts,g.id LIMIT ?")
      .bind(...bindings, ...(cursor ? [cursor.starts,cursor.id] : []), size).all();
    for (const row of results) {
      if (matches) {
        const game = JSON.parse(row.event);
        if (!matches(game.station) && !matches(game.venue || "") && !matches(game.court || "")) continue;
      }
      items.push(row);
      if (items.length === limit) return items;
    }
    if (results.length < size) return items;
    cursor = results.at(-1);
  }
}
async function discover(db, params) {
  const conditions = ["visibility='public'", "cancelled=0", "starts>?", "remaining>0"];
  const values = [Date.now()];
  if (params.get("format")) {
    conditions.push("json_extract(event,'$.format')=?");
    values.push(params.get("format"));
  }
  const dates = params.getAll("date").filter(Boolean);
  if (dates.length > 2) fail("invalid_event");
  if (dates.length) {
    conditions.push("json_extract(event,'$.date') IN (" + dates.map(()=>"?").join(",") + ")");
    values.push(...dates);
  }
  if (params.get("level")) {
    const levels = publicLevelRange(params);
    if (!levels.length) fail("invalid_level");
    const aliases = Object.keys(legacyLevels).filter(k => levels.includes(legacyLevels[k]));
    conditions.push("json_extract(event,'$.level') IN (SELECT value FROM json_each(?))");
    values.push(JSON.stringify([...levels,...aliases]));
  }
  if (params.get("when")) {
    const [from,until] = publicTimeBounds(params.get("when"));
    conditions.push("json_extract(event,'$.hour')>=? AND json_extract(event,'$.hour')<?");
    values.push(from,until);
  }
  if (params.has("after")) {
    const [time, id] = params.get("after").split(",");
    if (!/^\d{1,16}$/.test(time) || !uuid.test(id)) fail("invalid_cursor");
    conditions.push("(starts,id)>(?,?)");
    values.push(Number(time), id);
  }
  const limit = params.get("preview") === "1" ? 3 : 30;
  const results = await gameRows(db, `SELECT id,event,starts,
      capacity-(SELECT COUNT(*) FROM bookings WHERE game=g.id) AS remaining
      FROM games g WHERE ${conditions.join(" AND ")}`, values, params.get("area")?.trim(), limit + 1);
  const items = results.slice(0, limit).map(({ id, event, remaining }) => {
    const { station, venue, court, date, hour, duration, format, level, booked, fee } = JSON.parse(event);
    return { id, station, venue, court, date, hour, duration, format, level, booked, fee, remaining };
  });
  const last = results[limit - 1];
  return { items, next: results.length > limit ? last.starts + "," + last.id : null };
}
async function personalGames(db, who, guest) {
  // Return only the caller's bookings. Never include a roster, guest ID or invitation key.
  const games = await db.prepare(`SELECT id,event,cancelled,host FROM games
    WHERE host IN (?,?) OR id IN (SELECT game FROM bookings WHERE guest IN (?,?))`)
    .bind(who,guest,who,guest).all();
  const items = games.results.map(row => ({
    ...JSON.parse(row.event), id:row.id, cancelled:!!row.cancelled,
    role:row.host === who || row.host === guest ? "host" : "player",
  }));
  await settleOffers(db);
  items.push(...await mySpareBookings(db,who,guest));
  const sessions = await db.prepare(`SELECT id,details,host,cancelled,
    (SELECT json_group_array(json_object('slot',e.slot,'confirmed',e.confirmed,
      'offerUntil',e.offer_until,'browser',e.player<>?, 'entry',e.seq,
      'ahead',(SELECT COUNT(*) FROM court_entries q
        WHERE q.session=e.session AND q.slot=e.slot AND q.seq<e.seq)))
      FROM court_entries e WHERE e.session=court_sessions.id AND e.player IN (?,?) AND e.spare_id IS NULL) AS mine
    FROM court_sessions WHERE host IN (?,?) OR id IN
      (SELECT session FROM court_entries WHERE player IN (?,?) AND spare_id IS NULL)`)
    .bind(who,who,guest,who,guest,who,guest).all();
  for (const row of sessions.results) {
    const d = JSON.parse(row.details), host = row.host === who || row.host === guest;
    const entries = JSON.parse(row.mine).sort((a,b) => a.browser-b.browser);
    const slots = d.slots.flatMap((slot,id) => {
      const e = entries.find(x => x.slot === id);
      if (!host && !e) return [];
      const mine = !e ? null : e.confirmed ? "confirmed" : e.offerUntil && !row.cancelled ? "offered" : "waiting";
      return [{...slot,id,mine,offerUntil:e?.offerUntil,entry:e?.entry,guestEntry:!!e?.browser,
        position:mine === "waiting" && !row.cancelled && slot.start>Date.now() ? e.ahead-availableCapacity(slot)+1 : 0}];
    }).sort((a,b) => a.start-b.start);
    if (!slots.length) continue;
    const next = slots.find(s => s.end > Date.now()) || slots.at(-1);
    items.push({...d,slots,id:row.id,session:true,station:d.title,hour:next.hour,
      starts:next.start,cancelled:!!row.cancelled,role:host ? "host" : "session"});
  }
  const {results:expired}=await db.prepare(`SELECT x.entry,x.expired,s.details,x.slot
    FROM expired_offers x JOIN court_sessions s ON s.id=x.session
    WHERE x.player IN (?,?) AND x.expired>? AND s.cancelled=0 ORDER BY expired DESC LIMIT 10`)
    .bind(who,guest,Date.now()-86400000).all();
  return {expired:expired.map(x=>{
    const d=JSON.parse(x.details);
    return {entry:x.entry,expired:x.expired,venue:d.venue,court:d.slots[x.slot].court};
  }),items:items.sort((a,b) => a.starts-b.starts), signedIn:who !== guest};
}
async function checkRepeat(db, who, v, session = false) {
  if (v.repeatOf === undefined) return;
  if (!uuid.test(v.repeatOf) || v.confirmed !== true || typeof v.booked !== "boolean" ||
      (session ? v.visibility !== "unlisted" : !["public","unlisted"].includes(v.visibility)))
    fail("invalid_event");
  const query = session ? "SELECT host FROM court_sessions WHERE id=?" : "SELECT host FROM games WHERE id=?";
  const source = await db.prepare(query).bind(v.repeatOf).first();
  if (source?.host !== who) fail("forbidden",403);
}
async function claimGame(db, id, who, guest, before) {
  const keys=bookingKeys([{start:before.starts,end:before.starts+before.duration*60000}],who,who,id);
  // Transfer the host first so a player who already joined from another device
  // cannot keep a seat in their own game. Collapse duplicate RSVPs atomically.
  const [, ,moved]=await db.batch([
    db.prepare(`UPDATE games SET host=?, request_key=CASE WHEN EXISTS(
      SELECT 1 FROM games AS other WHERE other.host=? AND other.request_key=games.request_key
    ) THEN ? ELSE request_key END WHERE id=? AND host=?`)
      .bind(who, who, crypto.randomUUID(), id, guest),
    db.prepare(`DELETE FROM bookings WHERE game=? AND guest IN (?,?)
      AND EXISTS(SELECT 1 FROM games WHERE id=? AND host=?)`).bind(id, who, guest, id, who),
    db.prepare(`UPDATE OR IGNORE bookings SET guest=? WHERE game=? AND guest=?
      AND NOT ${clashesWithBooking}`).bind(who, id, guest,...keys),
    db.prepare(`DELETE FROM bookings WHERE game=? AND guest=?
      AND EXISTS(SELECT 1 FROM bookings WHERE game=? AND guest=?)`).bind(id, guest, id, who),
  ]);
  if(!moved.meta.changes && !before.joined &&
    await db.prepare("SELECT 1 FROM bookings WHERE guest=? AND game=?").bind(guest,id).first())
    await checkBusy(db,keys);
}
export async function gamesAPI(r, env) {
  try {
    const url = new URL(r.url),
      method = r.method,
      path = url.pathname,
      db = env.DB;
    if (!db) fail("storage_unavailable", 503);
    if (!["GET", "POST"].includes(method)) fail("method", 405);
    if (method === "POST" && r.headers.get("origin") !== url.origin)
      fail("origin", 403);
    const cookie = (r.headers.get("cookie") || "").match(
      /(?:^|;\s*)rally_guest=([\da-f-]{36})(?:;|$)/i,
    )?.[1];
    const token = uuid.test(cookie || "") ? cookie : crypto.randomUUID(),
      guest = await digest(token),
      account = r.headers.get("oai-authenticated-user-id"),
      who = account ? "account:" + await digest(account) : guest;
    const view = id => snapshot(db, id, who, guest, !!account);
    let result;
    if (path === "/api/session" && method === "GET")
      result = reply({ ready: true });
    else if (path === "/api/circles") result = await circlesAPI(r,db,account,who);
    else if (path === "/api/sessions" || path.startsWith("/api/sessions/")) {
      if (method === "POST" && !account && !cookie) fail("cookies_required",403);
      result = await courtSessionsAPI(r,db,who,guest,!!account,env);
    }
    else if (path === "/api/games/mine" && method === "GET")
      result = reply(account || cookie ? await personalGames(db, who, guest) : { items: [] });
    else if (path === "/api/games" && method === "GET")
      result = reply(await discover(db, url.searchParams));
    else if (path === "/api/games" && method === "POST") {
      if (!account && !cookie) fail("cookies_required", 403);
      const v = await readBody(r),
        game = validate(v),
        id = crypto.randomUUID();
      await checkRepeat(db,who,v);
      await db
        .prepare(
          "INSERT INTO games(id,host,request_key,event,starts,capacity,visibility) VALUES(?,?,?,?,?,?,?) ON CONFLICT(host,request_key) DO NOTHING",
        )
        .bind(
          id,
          who,
          v.requestKey,
          JSON.stringify(game),
          game.starts,
          game.open,
          game.visibility,
        )
        .run();
      const saved = await db
        .prepare("SELECT id FROM games WHERE host=? AND request_key=?")
        .bind(who, v.requestKey)
        .first();
      result = reply(await view(saved.id), 201);
    } else {
      const match = path.match(
        /^\/api\/games\/([a-f0-9-]+)(?:\/(join|leave|cancel|claim))?$/i,
      );
      if (!match || !uuid.test(match[1])) fail("not_found", 404);
      const [, id, act] = match;
      if (method === "GET" && !act) result = reply(await view(id));
      else if (method === "POST" && act) {
        if (!account && !cookie) fail("cookies_required", 403);
        const v = await readBody(r);
        if (act === "claim") {
          if (!account) fail("sign_in", 401);
          const before = await view(id);
          if (before.claimable) await claimGame(db, id, who, guest,before);
          const after = await view(id);
          if (!after.joined && !after.isHost) fail("forbidden", 403);
          result = reply(after);
          return result;
        }
        let keys;
        if (act === "join") {
          const name = string(v.name, 40, true);
          const {starts,duration}=await view(id);
          keys=bookingKeys([{start:starts,end:starts+duration*60000}],who,guest,id);
          await db
            .prepare(
              `INSERT INTO bookings(game,guest,name) SELECT id,?,? FROM games WHERE id=? AND host NOT IN (?,?) AND NOT EXISTS(SELECT 1 FROM bookings WHERE game=games.id AND guest=?) AND cancelled=0 AND starts>? AND (SELECT COUNT(*) FROM bookings WHERE game=games.id)<capacity AND NOT ${clashesWithBooking} ON CONFLICT(game,guest) DO NOTHING`,
            )
            .bind(who, name, id, who, guest, guest, Date.now(),...keys)
            .run();
        } else if (act === "leave")
          await db
            .prepare("DELETE FROM bookings WHERE game=? AND guest=?")
            .bind(id, who)
            .run();
        else {
          const res = await db
            .prepare("UPDATE games SET cancelled=1 WHERE id=? AND host=?")
            .bind(id, who)
            .run();
          if (!res.meta.changes) fail("forbidden", 403);
        }
        const data = await view(id);
        if (act==="join" && !data.joined && !data.claimable && !data.isHost && !data.cancelled && !data.closed)
          await checkBusy(db,keys);
        if (act === "join" && !data.joined)
          fail(
            data.claimable ? "claim_first" : data.isHost
              ? "already_host"
              : data.closed || data.cancelled
                ? "closed"
                : "full",
            409,
          );
        result = reply(data);
      } else fail("method", 405);
    }
    if (!cookie && path !== "/api/games/mine")
      result.headers.append(
        "set-cookie",
        "rally_guest=" +
          token +
          "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000" +
          (url.protocol === "https:" ? "; Secure" : ""),
      );
    return result;
  } catch (e) {
    return reply(
      { error: e.status ? e.message : "service_error" },
      e.status || 500,
    );
  }
}
