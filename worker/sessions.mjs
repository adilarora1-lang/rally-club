// Slot definitions are immutable after publication. A queue's insertion order
// decides which waitlisted players have first refusal when places open up.
function sessionDetails(v) {
  const title = string(v.title, 80, true), venue = string(v.venue, 80, true);
  const meeting = string(v.meeting || "", 160), hostName = string(v.hostName, 40, true);
  if (!uuid.test(v.requestKey) || !Array.isArray(v.slots) || !v.slots.length || v.slots.length > 40) fail("invalid_session");
  const slots = v.slots.map(s => {
    const court = string(s.court, 60, true);
    const start = Date.parse(v.date + "T" + s.hour + ":00+09:00");
    if (!/^\d{4}-\d\d-\d\d$/.test(v.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.hour) ||
        !Number.isFinite(start) || new Date(start + 9*3600000).toISOString().slice(0,16) !== v.date + "T" + s.hour ||
        !Number.isInteger(s.duration) || s.duration < 15 || s.duration > 720 ||
        !Number.isInteger(s.capacity) || s.capacity < 1 || s.capacity > 100 ||
        !Number.isInteger(s.fee) || s.fee < 0 || s.fee > 100000 ||
        (s.level !== "" && !tennisLevel(s.level))) fail("invalid_session");
    if (start <= Date.now()) fail("past_game");
    return {court,hour:s.hour,start,end:start+s.duration*60000,capacity:s.capacity,fee:s.fee,level:tennisLevel(s.level)};
  });
  if (slots.some((s,i) => slots.slice(0,i).some(o => o.court.toLowerCase() === s.court.toLowerCase() && overlapsSlot(s,o)))) fail("court_conflict");
  return {title,venue,meeting,hostName,date:v.date,slots};
}
function overlapsSlot(a,b) { return a.start < b.end && b.start < a.end; }

async function sessionView(db, row, who, guest, signedIn) {
  const d = JSON.parse(row.details);
  const {results} = await db.prepare("SELECT slot,player,name,confirmed,seq FROM court_entries WHERE session=? ORDER BY seq").bind(row.id).all();
  const host = row.host === who;
  const slots = d.slots.map((slot,i) => {
    const entries = results.filter(e=>e.slot === i);
    let waiting = 0;
    const states = entries.map((e,j) => ({name:e.name, entry:e.seq, mine:e.player === who,
      fromBrowser:signedIn && e.player === guest,
      status:e.confirmed ? "confirmed" : j < slot.capacity ? "offered" : "waiting",
      position:!e.confirmed && j >= slot.capacity ? ++waiting : 0}));
    const own = states.find(e=>e.mine) || states.find(e=>e.fromBrowser);
    return {...slot, id:i, open:Math.max(0,slot.capacity-entries.length), waiting,
      closed:slot.start<=Date.now(), entry:own?.entry, mine:own?.status || null, position:own?.position || 0,
      guestEntry:!!own?.fromBrowser,
      ...(host ? {roster:states.map(({name,status,position})=>({name,status,position}))} : {})};
  });
  const clips = await db.prepare("SELECT id,title,duration FROM videos WHERE session_id=? AND audience IN ('unlisted','public') ORDER BY created DESC").bind(row.id).all();
  return {...d,slots,videos:clips.results,id:row.id,cancelled:!!row.cancelled,host,signedIn,guestHost:signedIn && row.host === guest};
}

async function courtSessionsAPI(r,db,who,guest,signedIn) {
  const parts = new URL(r.url).pathname.split("/").slice(3);
  if (!parts.length && r.method === "POST") {
    const v=await readBody(r, 24576), details=sessionDetails(v);
    await checkRepeat(db,who,v,true);
    if (typeof v.booked === "boolean") details.booked = v.booked;
    await db.prepare("INSERT INTO court_sessions(id,host,request_key,details) VALUES(?,?,?,?) ON CONFLICT(host,request_key) DO NOTHING")
      .bind(crypto.randomUUID(),who,v.requestKey,JSON.stringify(details)).run();
    return reply(await db.prepare("SELECT id FROM court_sessions WHERE host=? AND request_key=?").bind(who,v.requestKey).first(),201);
  }
  const [id,action] = parts;
  if (!uuid.test(id || "") || parts.length>2) fail("not_found",404);
  const read = () => db.prepare("SELECT * FROM court_sessions WHERE id=?").bind(id).first();
  let row = await read();
  if (!row) fail("not_found",404);
  if (r.method === "GET" && !action) return reply(await sessionView(db,row,who,guest,signedIn));
  if (r.method !== "POST" || !action) fail("method",405);
  const v = await readBody(r);
  if (action === "cancel") {
    if (row.host !== who) fail("forbidden",403);
    await db.prepare("UPDATE court_sessions SET cancelled=1 WHERE id=? AND host=?").bind(id,who).run();
  } else if (action === "claim-host") {
    if (!signedIn || row.host !== guest && row.host !== who) fail("forbidden",403);
    await db.prepare("UPDATE court_sessions SET host=?,request_key=? WHERE id=? AND host=?").bind(who,crypto.randomUUID(),id,guest).run();
  } else {
    const slots=JSON.parse(row.details).slots, i=v.slot;
    if (!Number.isInteger(i) || !slots[i]) fail("invalid_session");
    const slot=slots[i], conflicts=slots.map((s,j)=>overlapsSlot(s,slot)?j:-1).filter(j=>j>=0);
    const overlapSql="SELECT 1 FROM court_entries WHERE session=? AND player IN (?,?) AND slot IN (" + conflicts.map(()=>"?").join(",") + ")";
    if (action === "decline") {
      // A stale offer must never cancel a confirmed or newly rebooked place.
      if (slot.start<=Date.now() || !Number.isInteger(v.entry)) fail("no_offer",409);
      const result = await db.prepare(`DELETE FROM court_entries
        WHERE session=? AND slot=? AND player=? AND confirmed=0 AND seq=?
        AND EXISTS(SELECT 1 FROM court_sessions WHERE id=? AND cancelled=0)
        AND seq IN (SELECT seq FROM court_entries WHERE session=? AND slot=? ORDER BY seq LIMIT ?)`)
        .bind(id,i,who,v.entry,id,id,i,slot.capacity).run();
      if (!result.meta.changes) fail("no_offer",409);
    } else if (action === "leave") {
      const result = await db.prepare("DELETE FROM court_entries WHERE session=? AND slot=? AND player=? AND (? IS NULL OR seq=?)")
        .bind(id,i,who,v.entry ?? null,v.entry ?? null).run();
      if (v.entry !== undefined && !result.meta.changes) fail("no_offer",409);
    } else if (action === "claim") {
      if (!signedIn) fail("sign_in",401);
      const result=await db.prepare("UPDATE court_entries SET player=? WHERE session=? AND slot=? AND player=? AND NOT EXISTS(" + overlapSql + ")")
        .bind(who,id,i,guest,id,who,who,...conflicts).run();
      if (!result.meta.changes) fail("claim_conflict",409);
    } else if (action === "join" || action === "accept") {
      if (row.cancelled || slot.start<=Date.now()) fail("closed",409);
      if (action === "join") {
        const name=string(v.name,40,true);
        // Membership, capacity and overlaps are evaluated in the same SQLite write.
        const result=await db.prepare(`INSERT INTO court_entries(session,slot,player,name,confirmed)
          SELECT ?,?,?,?,(SELECT count(*) FROM court_entries WHERE session=? AND slot=?)<?
          FROM court_sessions WHERE id=? AND cancelled=0 AND NOT EXISTS(` + overlapSql + ")")
          .bind(id,i,who,name,id,i,slot.capacity,id,id,who,guest,...conflicts).run();
        if (!result.meta.changes && !await db.prepare("SELECT 1 FROM court_entries WHERE session=? AND slot=? AND player=?").bind(id,i,who).first()) fail("overlap_or_closed",409);
      } else {
        const result=await db.prepare(`UPDATE court_entries SET confirmed=1 WHERE session=? AND slot=? AND player=? AND (? IS NULL OR seq=?)
          AND EXISTS(SELECT 1 FROM court_sessions WHERE id=? AND cancelled=0)
          AND seq IN (SELECT seq FROM court_entries WHERE session=? AND slot=? ORDER BY seq LIMIT ?)`)
          .bind(id,i,who,v.entry ?? null,v.entry ?? null,id,id,i,slot.capacity).run();
        if (!result.meta.changes) fail("no_offer",409);
      }
    } else fail("not_found",404);
  }
  row=await read();
  return reply(await sessionView(db,row,who,guest,signedIn));
}
