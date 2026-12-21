// Check the account and its current guest cookie in the booking write itself.
// A waitlist entry is not a commitment. Recheck at offer acceptance. A host
// organising a court without taking a seat must remain free to play elsewhere.
const clashesWithBooking = `EXISTS (
  SELECT 1 FROM json_each(?) planned
  JOIN (
    SELECT g.id AS event_id, g.starts AS starts,
      g.starts+60000*json_extract(g.event,'$.duration') AS ends
    FROM bookings b JOIN games g ON g.id=b.game
    WHERE b.guest IN (?,?) AND g.cancelled=0
    UNION ALL
    SELECT s.id, json_extract(s.details,'$.slots['||e.slot||'].start'),
      json_extract(s.details,'$.slots['||e.slot||'].end')
    FROM court_entries e JOIN court_sessions s ON s.id=e.session
    WHERE e.player IN (?,?) AND e.confirmed=1 AND s.cancelled=0
  ) busy ON busy.event_id<>?
    AND busy.starts<json_extract(planned.value,'$.end')
    AND busy.ends>json_extract(planned.value,'$.start')
)`;
function bookingKeys(slots,who,guest,except="") {
  return [JSON.stringify(slots.map(({start,end})=>({start,end}))),who,guest,who,guest,except];
}
async function checkBusy(db, keys) {
  if ((await db.prepare("SELECT "+clashesWithBooking+" AS busy").bind(...keys).first()).busy)
    fail("schedule_conflict",409);
}

function availableCapacity(slot) {
  return slot.capacity - (slot.reserved || 0);
}

// Listings never return session details wholesale. In particular a private
// spare continues to use its opaque token and never enters this query.
async function publicSessionSlots(db, now, excludePlayer="") {
  const rows=await db.prepare(`SELECT s.id, s.details, j.key AS slot,
    (SELECT count(*) FROM court_entries e WHERE e.session=s.id AND e.slot=j.key) AS used
    FROM court_sessions s, json_each(s.details,'$.slots') j
    WHERE s.cancelled=0 AND json_extract(s.details,'$.visibility')='public'
      AND json_extract(j.value,'$.start')>?
      AND s.host<>? AND NOT EXISTS(SELECT 1 FROM court_entries e
        WHERE e.session=s.id AND e.slot=j.key AND e.player=?)
    ORDER BY json_extract(j.value,'$.start'),s.id,j.key`).bind(now,excludePlayer,excludePlayer).all();
  const items=[];
  for(const row of rows.results){
    const d=JSON.parse(row.details), s=d.slots[row.slot];
    const remaining=Math.max(0, availableCapacity(s)-row.used);
    if(!remaining && d.waitlist===false) continue;
    items.push({id:row.id,slot:row.slot,station:d.station||d.venue,venue:d.venue,
      court:s.court,date:d.date,hour:s.hour,duration:(s.end-s.start)/60000,
      start:s.start,end:s.end,format:s.format,level:s.level,booked:d.booked,
      fee:s.fee,remaining,waitlist:d.waitlist!==false});
  }
  return items;
}
async function findPublicSessions(db,params) {
  const items=await publicSessionSlots(db,Date.now());
  return items.filter(item=>publicSessionMatches(item,params));
}

function checkCourts(slots) {
  if(slots.some((s,i)=>slots.slice(0,i).some(o=>o.court.toLowerCase()===s.court.toLowerCase() &&
    overlapsSlot(s,o)))) fail("court_conflict");
}
async function changeLocation(db,row,who,v) {
  if(row.host!==who) fail("forbidden",403);
  const d=JSON.parse(row.details);
  if(row.cancelled || d.slots.every(s=>s.end<=Date.now())) fail("closed",409);
  if(typeof v.booked!=="boolean" || !Array.isArray(v.courts) || v.courts.length!==d.slots.length)
    fail("invalid_session");
  d.venue=string(v.venue,80,true);
  d.booked=v.booked;
  d.slots.forEach((s,i)=>{s.court=string(v.courts[i],60,true);});
  checkCourts(d.slots);
  const result=await db.prepare(`UPDATE court_sessions SET details=?
    WHERE id=? AND host=? AND cancelled=0 AND details=?`)
    .bind(JSON.stringify(d),row.id,who,row.details).run();
  if(!result.meta.changes) fail("closed",409);
}
