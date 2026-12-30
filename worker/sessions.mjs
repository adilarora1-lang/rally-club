// Times and capacities are immutable after publication. A queue's insertion order
// decides which waitlisted players have first refusal when places open up.
function sessionDetails(v) {
  const title = string(v.title, 80, true), venue = string(v.venue, 80, true);
  const meeting = string(v.meeting || "", 160), hostName = string(v.hostName, 40, true);
  if (!uuid.test(v.requestKey) || !Array.isArray(v.slots) || !v.slots.length || v.slots.length > 40) fail("invalid_session");
  if (v.booked !== undefined && typeof v.booked !== "boolean") fail("invalid_session");
  const station=string(v.station??"",80), visibility=v.visibility??"unlisted", waitlist=v.waitlist??true;
  if(!["unlisted","public"].includes(visibility) || typeof waitlist!=="boolean") fail("invalid_session");
  const slots = v.slots.map(s => {
    if (!s || (s.format !== undefined && !["doubles","singles","practice"].includes(s.format)) ||
        (s.reserveSelf !== undefined && typeof s.reserveSelf !== "boolean")) fail("invalid_session");
    const court = string(s.court, 60, true);
    const start = Date.parse(v.date + "T" + s.hour + ":00+09:00");
    if (!/^\d{4}-\d\d-\d\d$/.test(v.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.hour) ||
        !Number.isFinite(start) || new Date(start + 9*3600000).toISOString().slice(0,16) !== v.date + "T" + s.hour ||
        !Number.isInteger(s.duration) || s.duration < 15 || s.duration > 720 ||
        !Number.isInteger(s.capacity) || s.capacity < 1 || s.capacity > 100 ||
        !Number.isInteger(s.fee) || s.fee < 0 || s.fee > 100000 ||
        (s.level !== "" && !tennisLevel(s.level))) fail("invalid_session");
    if (start <= Date.now()) fail("past_game");
    const reserved=s.reserved??0;
    if(!Number.isInteger(reserved) || reserved<0 || reserved>=s.capacity ||
      reserved+Number(!!s.reserveSelf)>s.capacity) fail("invalid_session");
    return {reserved,court,format:s.format || "practice",hour:s.hour,start,end:start+s.duration*60000,capacity:s.capacity,fee:s.fee,level:tennisLevel(s.level)};
  });
  checkCourts(slots);
  const own=slots.filter((_,i)=>v.slots[i].reserveSelf);
  if (own.some((s,i)=>own.slice(0,i).some(other=>overlapsSlot(s,other)))) fail("overlap_or_closed",409);
  return {title,venue,station,visibility,waitlist,meeting,hostName,date:v.date,slots};
}
function overlapsSlot(a,b) { return a.start < b.end && b.start < a.end; }

async function sessionView(db, row, who, guest, signedIn, env) {
  const d = JSON.parse(row.details);
  const {results} = await db.prepare("SELECT slot,player,name,confirmed,seq,offer_until FROM court_entries WHERE session=? ORDER BY seq").bind(row.id).all();
  const line = lineEnabled(env) && !row.cancelled;
  const prefs = line ? (await db.prepare(`SELECT l.entry,l.status FROM line_waitlist l
    JOIN court_entries e ON e.seq=l.entry WHERE e.session=? AND e.player=? AND l.recipient IS NOT NULL`)
    .bind(row.id,who).all()).results : [];
  const host = row.host === who;
  const spare=host && await db.prepare("SELECT slot,token FROM spare_places WHERE session=?").bind(row.id).first();
  const slots = d.slots.map((slot,i) => {
    const entries = results.filter(e=>e.slot === i);
    let waiting = 0;
    const states = entries.map(e => ({name:e.name, entry:e.seq, mine:e.player === who,offerUntil:e.offer_until,
      fromBrowser:signedIn && e.player === guest,
      status:e.confirmed ? "confirmed" : e.offer_until && !row.cancelled ? "offered" : "waiting",
      position:!e.confirmed && !e.offer_until ? ++waiting : 0}));
    const own = states.find(e=>e.mine) || states.find(e=>e.fromBrowser);
    return {...slot, id:i,offerUntil:own?.offerUntil,spareToken:spare?.slot===i ? spare.token : undefined, open:Math.max(0,availableCapacity(slot)-entries.length), waiting,
      closed:slot.start<=Date.now(), entry:own?.entry, mine:own?.status || null, position:own?.position || 0,
      guestEntry:!!own?.fromBrowser,
      ...(line && own?.mine && own.status!=="confirmed" ? {
        lineAlert:prefs.find(p=>p.entry===own.entry)?.status || "off"
      } : {}),
      ...(host ? {roster:states.map(({name,status,position,offerUntil})=>({name,status,position,offerUntil}))} : {})};
  });
  const clips = await db.prepare("SELECT id,title,duration FROM videos WHERE session_id=? AND (audience='public' OR (audience='unlisted' AND ?=1)) ORDER BY created DESC")
    .bind(row.id,Number(d.visibility!=="public")).all();
  return {...d,slots,videos:clips.results,id:row.id,cancelled:!!row.cancelled,host,signedIn,guestHost:signedIn && row.host === guest};
}

async function courtSessionsAPI(r,db,who,guest,signedIn,env,onPost) {
  const parts = new URL(r.url).pathname.split("/").slice(3);
  await settleOffers(db);
  if(parts[0]==="public" && parts.length===1 && r.method==="GET")
    return reply({items:await findPublicSessions(db,new URL(r.url).searchParams)});
  if (parts[0]==="spares") return spareAPI(r,db,who,guest,parts);
  if (!parts.length && r.method === "POST") {
    const v=await readBody(r, 24576), details=sessionDetails(v);
    await checkRepeat(db,who,v,true);
    details.booked = v.booked ?? false;
    const plan=v.teamInvite===undefined ? null : await teamGamePlan(db,r,v.teamInvite,details);
    const newId=crypto.randomUUID();
    const owned=details.slots.filter((_,i)=>v.slots[i].reserveSelf);
    const keys=bookingKeys(owned,who,guest);
    // A retry gets a fresh candidate ID that never lands in court_sessions,
    // so it cannot resurrect a host booking the organiser already cancelled.
    await db.batch([
      db.prepare(`INSERT INTO court_sessions(id,host,request_key,details)
        SELECT ?,?,?,? WHERE NOT ${clashesWithBooking}
        ${plan ? `AND (${teamRosterSql})=?` : ""} ON CONFLICT(host,request_key) DO NOTHING`)
        .bind(newId,who,v.requestKey,JSON.stringify(details),...keys,...(plan ? [plan.id,plan.roster] : [])),
      db.prepare(`INSERT INTO court_entries(session,slot,player,name,confirmed)
        SELECT court_sessions.id,j.key,host,?,1 FROM court_sessions,json_each(?) j
        WHERE court_sessions.id=? AND json_extract(j.value,'$.reserveSelf')=1`)
        .bind(details.hostName,JSON.stringify(v.slots),newId),
      ...(plan ? [teamGameInvites(db,plan,newId,details)] : []),
      ...(details.visibility==="public" ? [recordFinderPost(db,newId,"court_sessions")] : []),
    ]);
    const saved=await db.prepare("SELECT id FROM court_sessions WHERE host=? AND request_key=?").bind(who,v.requestKey).first();
    if (!saved && plan) await teamGamePlan(db,r,v.teamInvite,details);
    if(!saved) fail("schedule_conflict",409);
    if (plan) {
      const result=await db.prepare(`SELECT count(*) AS invited FROM social_game_invites
        WHERE session=? AND team=? AND sender=? AND player!=sender`).bind(saved.id,plan.id,plan.actor).first();
      if(!result.invited) fail("team_changed",409);
      saved.invited=result.invited;
    }
    if (newId===saved.id && details.visibility==="public") onPost(newId);
    return reply(saved,201);
  }
  const [id,action] = parts;
  if (!uuid.test(id || "") || parts.length>2) fail("not_found",404);
  const read = () => db.prepare("SELECT * FROM court_sessions WHERE id=?").bind(id).first();
  let row = await read();
  if (!row) fail("not_found",404);
  if (r.method === "GET" && !action) return reply(await sessionView(db,row,who,guest,signedIn,env));
  if (r.method !== "POST" || !action) fail("method",405);
  const v = await readBody(r);
  if(action==="location") {
    await changeLocation(db,row,who,v);
  } else if (action === "cancel") {
    if (row.host !== who) fail("forbidden",403);
    await db.batch([
      db.prepare("UPDATE court_sessions SET cancelled=1 WHERE id=? AND host=?").bind(id,who),
      db.prepare("DELETE FROM spare_places WHERE session=? AND EXISTS(SELECT 1 FROM court_sessions WHERE id=? AND cancelled=1)").bind(id,id),
      db.prepare("DELETE FROM line_waitlist WHERE entry IN (SELECT seq FROM court_entries WHERE session=?)").bind(id),
      db.prepare("UPDATE court_entries SET offer_until=NULL WHERE session=? AND EXISTS(SELECT 1 FROM court_sessions WHERE id=? AND cancelled=1)").bind(id,id),
    ]);
  } else if (action === "claim-host") {
    if (!signedIn || row.host !== guest && row.host !== who) fail("forbidden",403);
    await db.prepare("UPDATE court_sessions SET host=?,request_key=? WHERE id=? AND host=?").bind(who,crypto.randomUUID(),id,guest).run();
  } else {
    const details=JSON.parse(row.details), slots=details.slots, i=v.slot;
    if (!Number.isInteger(i) || !slots[i]) fail("invalid_session");
    const slot=slots[i], overlapSql=noClash(slots,slot);
    const capacity=availableCapacity(slot), keys=bookingKeys([slot],who,guest,id);
    if(action==="publish" && details.visibility==="public") fail("invalid_session");
    if (action==="line-on" || action==="line-off")
      return linePreference(env,id,who,slot,v,action);
    if (action==="publish" || action==="revoke") {
      const published=await manageSpare(db,row,who,v,slot,action);
      if (published) onPost(published);
    } else if (action==="decline" || action==="leave") {
      if (action==="decline" && !Number.isInteger(v.entry)) fail("no_offer",409);
      if (row.cancelled || slot.start<=Date.now()) fail("closed",409);
      const [result]=await db.batch([
        db.prepare(`DELETE FROM court_entries WHERE session=? AND slot=? AND player=?
          AND (? IS NULL OR seq=?) AND (?=0 OR (confirmed=0 AND offer_until>?))
          AND EXISTS(SELECT 1 FROM court_sessions WHERE id=? AND cancelled=0)`)
          .bind(id,i,who,v.entry??null,v.entry??null,Number(action==="decline"),Date.now(),id),
        promoteNext(db,id,i,slot),
      ]);
      if (!result.meta.changes && v.entry!==undefined) fail("no_offer",409);
    } else if (action === "claim") {
      if (!signedIn) fail("sign_in",401);
      const result=await db.prepare(`UPDATE court_entries SET player=? WHERE session=? AND slot=? AND player=?
        AND NOT EXISTS(${overlapSql}) AND NOT ${clashesWithBooking}`)
        .bind(who,id,i,guest,id,who,who,...keys).run();
      if (!result.meta.changes) fail("claim_conflict",409);
    } else if (action === "join" || action === "accept") {
      if (row.cancelled || slot.start<=Date.now()) fail("closed",409);
      if (action === "join") {
        const name=string(v.name,40,true);
        // Membership, capacity and overlaps are evaluated in the same SQLite write.
        const [result]=await db.batch([db.prepare(`INSERT INTO court_entries(session,slot,player,name,confirmed)
          SELECT ?,?,?,?,(SELECT count(*) FROM court_entries WHERE session=? AND slot=?)<?
          FROM court_sessions WHERE id=? AND cancelled=0 AND NOT EXISTS(${overlapSql})
          AND (?=1 OR (SELECT count(*) FROM court_entries WHERE session=? AND slot=?)<?)
          AND NOT ${clashesWithBooking}`)
          .bind(id,i,who,name,id,i,capacity,id,id,who,guest,Number(details.waitlist!==false),id,i,capacity,...keys),
          db.prepare(`DELETE FROM spare_places WHERE session=? AND slot=?
            AND (SELECT count(*) FROM court_entries WHERE session=? AND slot=?)>=?`)
            .bind(id,i,id,i,capacity),
        ]);
        if (!result.meta.changes && !await db.prepare("SELECT 1 FROM court_entries WHERE session=? AND slot=? AND player=?").bind(id,i,who).first()) {
          await checkBusy(db,keys);
          if(details.waitlist===false && (await db.prepare("SELECT count(*) AS n FROM court_entries WHERE session=? AND slot=?").bind(id,i).first()).n>=capacity)
            fail("full",409);
          fail("overlap_or_closed",409);
        }
      } else {
        const [result]=await db.batch([db.prepare(`UPDATE court_entries SET confirmed=1,offer_until=NULL WHERE session=? AND slot=? AND player=? AND (? IS NULL OR seq=?)
          AND EXISTS(SELECT 1 FROM court_sessions WHERE id=? AND cancelled=0)
          AND confirmed=0 AND offer_until> ? AND NOT ${clashesWithBooking}`)
          .bind(id,i,who,v.entry ?? null,v.entry ?? null,id,Date.now(),...keys),
          db.prepare("DELETE FROM line_waitlist WHERE entry IN (SELECT seq FROM court_entries WHERE session=? AND slot=? AND player=? AND confirmed=1)").bind(id,i,who)
        ]);
        if (!result.meta.changes) { await checkBusy(db,keys); fail("no_offer",409); }
      }
    } else fail("not_found",404);
  }
  row=await read();
  return reply(await sessionView(db,row,who,guest,signedIn,env));
}

const offerWindow = 30 * 60 * 1000;

// Deadlines run on server time, even if all browsers close. A scheduled tick
// or the next read/write settles missed windows using the original deadlines.
// Compute the next turn for each released seat in chronological order. D1
// runs each batch in a transaction, including the eligibility checks.
async function settleOffers(db, now = Date.now()) {
  if (!await db.prepare("SELECT 1 FROM court_entries WHERE offer_until<=? LIMIT 1").bind(now).first()) return;
  await db.batch([
    db.prepare(`WITH RECURSIVE
      due AS (
        SELECT e.session,e.slot,e.seq,e.offer_until,
          json_extract(s.details,'$.slots['||e.slot||'].start') AS starts
        FROM court_entries e JOIN court_sessions s ON s.id=e.session
        WHERE e.offer_until<=? AND s.cancelled=0
      ),
      waiting AS (
        SELECT e.seq,e.session,e.slot,
          row_number() OVER (PARTITION BY e.session,e.slot ORDER BY e.seq) AS pos
        FROM court_entries e JOIN (SELECT DISTINCT session,slot FROM due) d USING(session,slot)
        WHERE e.confirmed=0 AND e.offer_until IS NULL
      ),
      turns(session,slot,seat,starts,available,turn,queue_size) AS (
        SELECT d.session,d.slot,d.seq,d.starts,d.offer_until,1,q.size
        FROM due d JOIN (SELECT session,slot,count(*) size FROM waiting GROUP BY session,slot) q USING(session,slot)
        WHERE d.starts>d.offer_until
        UNION ALL
        SELECT session,slot,seat,starts,available+?,turn+1,queue_size FROM turns
        WHERE turn<queue_size AND available+?<=? AND available+?<starts
      ),
      ordered AS (
        SELECT session,slot,min(starts,available+?) AS deadline,
          row_number() OVER (PARTITION BY session,slot ORDER BY available,seat) AS pos
        FROM turns
      )
      UPDATE court_entries SET offer_until=o.deadline FROM waiting w JOIN ordered o USING(session,slot,pos)
      WHERE court_entries.seq=w.seq`).bind(now,offerWindow,offerWindow,now,offerWindow,offerWindow),
    db.prepare("DELETE FROM expired_offers WHERE expired<?").bind(now-86400000),
    db.prepare(`INSERT INTO expired_offers(entry,player,session,slot,expired)
      SELECT seq,player,session,slot,offer_until FROM court_entries WHERE offer_until<=? AND offer_until>=?`)
      .bind(now,now-86400000),
    db.prepare("DELETE FROM court_entries WHERE offer_until<=?").bind(now),
  ]);
}

function promoteNext(db,id,i,slot) {
  return db.prepare(`UPDATE court_entries SET offer_until=?
    WHERE confirmed=0 AND offer_until IS NULL AND seq IN
      (SELECT seq FROM court_entries WHERE session=? AND slot=? ORDER BY seq LIMIT ?)
    AND EXISTS(SELECT 1 FROM court_sessions WHERE id=? AND cancelled=0)`)
    .bind(Math.min(Date.now()+offerWindow,slot.start),id,i,availableCapacity(slot),id);
}

function noClash(slots,slot) {
  const indexes=slots.map((other,i)=>overlapsSlot(slot,other)?i:-1).filter(i=>i>=0);
  return "SELECT 1 FROM court_entries WHERE session=? AND player IN (?,?) AND slot IN ("+indexes.join(",")+")";
}

// Project fields explicitly, even for the player who wins the place.
// The opaque public token is unrelated to the invitation and entry IDs.
function spareView(row) {
  const d=JSON.parse(row.details), s=d.slots[row.slot];
  return {token:row.token,venue:d.venue,date:d.date,booked:d.booked,
    court:s.court,hour:s.hour,start:s.start,end:s.end,level:s.level,fee:s.fee,format:s.format};
}
async function mySpareBookings(db,who,guest) {
  const rows=await db.prepare(`SELECT e.spare_id token,e.slot,e.player,s.details,s.cancelled
    FROM court_entries e JOIN court_sessions s ON s.id=e.session
    WHERE e.spare_id IS NOT NULL AND e.player IN (?,?)`).bind(who,guest).all();
  return rows.results.map(row=>{
    const p=spareView(row);
    return {id:p.token,session:true,spare:true,role:"player",venue:p.venue,date:p.date,
      starts:p.start,booked:p.booked,format:p.format,cancelled:!!row.cancelled,
      slots:[{...p,mine:"confirmed",guestEntry:row.player!==who}]};
  });
}

async function listSpares(db,params) {
  const rows=await db.prepare(`SELECT p.token,p.slot,s.details FROM spare_places p
    JOIN court_sessions s ON s.id=p.session WHERE s.cancelled=0
    AND json_extract(s.details,'$.slots['||p.slot||'].start')>?
    AND (SELECT count(*) FROM court_entries WHERE session=p.session AND slot=p.slot)
      <json_extract(s.details,'$.slots['||p.slot||'].capacity')-coalesce(json_extract(s.details,'$.slots['||p.slot||'].reserved'),0)`).bind(Date.now()).all();
  const matches=publicGameFilter(params);
  return rows.results.map(spareView).filter(p=>publicSessionMatches(p,params,matches)).sort((a,b)=>a.start-b.start);
}

async function spareAPI(r,db,who,guest,parts) {
  if (r.method==="GET" && parts.length===1)
    return reply({items:await listSpares(db,new URL(r.url).searchParams)});
  const [,token,action]=parts;
  if (r.method!=="POST" || parts.length!==3 || !uuid.test(token)) fail("not_found",404);
  const v=await readBody(r);
  if (action==="join") {
    const name=string(v.name,40,true);
    const row=await db.prepare(`SELECT p.session,p.slot,s.details FROM spare_places p
      JOIN court_sessions s ON p.session=s.id WHERE p.token=?`).bind(token).first();
    if (!row) fail("closed",409);
    const slots=JSON.parse(row.details).slots, slot=slots[row.slot];
    if (slot.start<=Date.now()) fail("closed",409);
    const [result]=await db.batch([
      db.prepare(`INSERT INTO court_entries(session,slot,player,name,confirmed,spare_id)
        SELECT p.session,p.slot,?,?,1,p.token FROM spare_places p JOIN court_sessions s ON s.id=p.session
        WHERE p.token=? AND s.cancelled=0 AND s.host NOT IN (?,?)
        AND (SELECT count(*) FROM court_entries WHERE session=p.session AND slot=p.slot)<?
        AND NOT EXISTS(${noClash(slots,slot)}) AND NOT ${clashesWithBooking}`)
        .bind(who,name,token,who,guest,availableCapacity(slot),row.session,who,guest,...bookingKeys([slot],who,guest,row.session)),
      db.prepare(`DELETE FROM spare_places WHERE token=? AND EXISTS
        (SELECT 1 FROM court_entries WHERE spare_id=?)`).bind(token,token),
    ]);
    if (!result.meta.changes) { await checkBusy(db,bookingKeys([slot],who,guest,row.session)); fail("overlap_or_closed",409); }
  } else if (action==="leave" || action==="claim") {
    const row=await db.prepare(`SELECT e.session,e.slot,s.details FROM court_entries e
      JOIN court_sessions s ON s.id=e.session WHERE e.spare_id=? AND e.player=?`)
      .bind(token,action==="claim"?guest:who).first();
    if (!row) fail("not_found",404);
    const slots=JSON.parse(row.details).slots, slot=slots[row.slot];
    if (action==="claim") {
      if (who===guest) fail("sign_in",401);
      const result=await db.prepare(`UPDATE court_entries SET player=?
        WHERE spare_id=? AND player=? AND NOT EXISTS(${noClash(slots,slot)}) AND NOT ${clashesWithBooking}`)
        .bind(who,token,guest,row.session,who,who,...bookingKeys([slot],who,guest,row.session)).run();
      if (!result.meta.changes) fail("claim_conflict",409);
    } else {
      if (slot.start<=Date.now()) fail("closed",409);
      const [result]=await db.batch([
        db.prepare("DELETE FROM court_entries WHERE spare_id=? AND player=?").bind(token,who),
        promoteNext(db,row.session,row.slot,slot),
      ]);
      if (!result.meta.changes) fail("closed",409);
    }
  } else fail("not_found",404);
  return reply({ok:true});
}

async function manageSpare(db,row,who,v,slot,action) {
  if (row.host!==who) fail("forbidden",403);
  if (action==="revoke") {
    if (!uuid.test(v.token)) fail("invalid_session");
    const result=await db.prepare(`DELETE FROM spare_places WHERE session=? AND slot=? AND token=?
      AND EXISTS(SELECT 1 FROM court_sessions WHERE id=? AND host=?)`)
      .bind(row.id,v.slot,v.token,row.id,who).run();
    if (!result.meta.changes) fail("closed",409);
    return;
  }
  if (v.confirmed!==true || !slot.format || typeof JSON.parse(row.details).booked!=="boolean")
    fail("invalid_session");
  if (slot.start<=Date.now()) fail("closed",409);
  const token=crypto.randomUUID();
  const [,result]=await db.batch([
    db.prepare(`DELETE FROM spare_places WHERE session=? AND EXISTS(SELECT 1 FROM court_sessions s WHERE s.id=? AND
      json_extract(s.details,'$.slots['||spare_places.slot||'].start')<=?)`).bind(row.id,row.id,Date.now()),
    db.prepare(`INSERT INTO spare_places(token,session,slot)
    SELECT ?,id,? FROM court_sessions WHERE id=? AND host=? AND cancelled=0
    AND (SELECT count(*) FROM court_entries WHERE session=? AND slot=?)<?
    ON CONFLICT(session) DO NOTHING`)
    .bind(token,v.slot,row.id,who,row.id,v.slot,availableCapacity(slot)),
    recordFinderPost(db,token,"spare_places"),
  ]);
  if (!result.meta.changes) fail("closed",409);
  return token;
}
