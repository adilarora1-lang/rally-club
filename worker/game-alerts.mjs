// Index each new public listing in the same transaction as its creation.
// Fresh UUIDs on idempotent retries have no corresponding listing.
function recordFinderPost(db,id,table) {
  const key=table==="spare_places"?"token":"id";
  return db.prepare(`INSERT INTO finder_posts(ref) SELECT ${key} FROM ${table} WHERE ${key}=?`).bind(id);
}

function finderMatcher(row) {
  const params=new URLSearchParams();
  for (const area of JSON.parse(row.places)) params.append("area",area);
  const {level,flex,windows=[]}=JSON.parse(row.preferences || "{}");
  if (level) { params.set("level",level); params.set("flex",flex); }
  for (const w of windows) params.append("window",w);
  const filter=publicGameFilter(params);
  return item=>publicSessionMatches(item,params,filter);
}

// Resolve against live inventory. Never cache meeting notes, guest names,
// private invitation IDs or a player's contact details in the alerts feed.
async function finderListings(db,after,ref=null) {
  const now=Date.now();
  const rows=await db.prepare(`WITH posts AS (
      SELECT seq,ref FROM finder_posts WHERE seq>? AND (? IS NULL OR ref=?)
    ), courts AS (
      SELECT p.seq,s.id,s.details,s.host,NULL token,j.key slot
      FROM posts p JOIN court_sessions s ON s.id=p.ref JOIN json_each(s.details,'$.slots') j
      WHERE s.cancelled=0 AND json_extract(s.details,'$.visibility')='public' AND json_extract(j.value,'$.start')>?
      UNION ALL
      SELECT p.seq,s.id,s.details,s.host,o.token,o.slot FROM posts p JOIN spare_places o ON o.token=p.ref
      JOIN court_sessions s ON s.id=o.session WHERE s.cancelled=0
      AND json_extract(s.details,'$.slots['||o.slot||'].start')>?
    )
    SELECT p.seq,g.id,g.event details,g.host,NULL token,NULL slot,
      (SELECT json_group_array(guest) FROM bookings b WHERE b.game=g.id) players
      FROM posts p JOIN games g ON g.id=p.ref WHERE g.cancelled=0 AND g.visibility='public' AND g.starts>?
    UNION ALL
    SELECT c.*,(SELECT json_group_array(player) FROM court_entries e WHERE e.session=c.id AND e.slot=c.slot)
      FROM courts c ORDER BY seq DESC`).bind(after,ref,ref,now,now,now).all();
  const listings=[];
  for (const row of rows.results) {
    const {seq,id,host,token,slot}=row, players=JSON.parse(row.players);
    const d=JSON.parse(row.details), s=slot===null ? d : d.slots[slot];
    const remaining=(slot===null ? s.open : availableCapacity(s))-players.length;
    if (remaining<=0) continue;
    const item=token ? {...spareView(row),spare:true,remaining:1} : {
      id,station:d.station||d.venue,venue:d.venue,booked:d.booked,date:d.date,
      court:s.court,hour:s.hour,duration:s.duration,format:s.format,fee:s.fee,level:s.level,remaining,
      ...(slot===null ? {} : {session:true,slot,start:s.start,end:s.end})
    };
    listings.push({seq,host,players,item});
  }
  return listings;
}
function eligibleFinderListing(listing,player,match) {
  return listing.host!==player && !listing.players.includes(player) && match(listing.item);
}

async function finderAlertsAPI(request,db,owner) {
  if (!owner) fail("sign_in",401);
  const scope=await videoLibraryScope(owner);
  if (request.method==="POST") {
    if(request.headers.get("origin")!==new URL(request.url).origin) fail("origin",403);
    const b=await readBody(request);
    if (b.scope!==scope) fail("account_changed",409);
    if (b.action==="on") {
      await db.prepare(`UPDATE finder_places SET alerts_after=(SELECT coalesce(max(seq),0) FROM finder_posts)
        WHERE owner=? AND alerts_after IS NULL`).bind(owner).run();
    } else if (b.action==="off") {
      await db.batch([
        db.prepare("UPDATE finder_places SET alerts_after=NULL,read_through=0 WHERE owner=?").bind(owner),
        db.prepare("DELETE FROM finder_devices WHERE owner=?").bind(owner)
      ]);
    } else if (b.action==="read" && Number.isSafeInteger(b.seq) && b.seq>=0) {
      await db.prepare(`UPDATE finder_places SET read_through=max(read_through,?)
        WHERE owner=? AND alerts_after IS NOT NULL AND ?<=(SELECT coalesce(max(seq),0) FROM finder_posts)`)
        .bind(b.seq,owner,b.seq).run();
    } else if (b.action==="device-off" && typeof b.endpoint==="string") {
      await db.prepare("DELETE FROM finder_devices WHERE owner=? AND endpoint=?").bind(owner,b.endpoint).run();
    } else if (b.action==="subscribe" || b.action==="key") {
      if (!await db.prepare("SELECT 1 FROM finder_places WHERE owner=? AND alerts_after IS NOT NULL").bind(owner).first())
        fail("alerts_disabled",409);
      const keys=await finderKeys(db);
      if (b.action==="key") return reply({scope,publicKey:keys.public_key});
      const device=await registerFinderPush(db,owner,b);
      if (b.test===true) {
        try {
          await sendFinderPush(db,device,keys,new URL(request.url).origin,true);
        } catch {
          await db.prepare("DELETE FROM finder_devices WHERE owner=? AND endpoint=?").bind(owner,device.endpoint).run();
          fail("push_unavailable",503);
        }
      }
    } else fail("invalid_alert");
  } else if (request.method!=="GET") fail("method",405);
  const row=await db.prepare("SELECT * FROM finder_places WHERE owner=?").bind(owner).first();
  const data={scope,saved:!!row,enabled:row?.alerts_after!=null,devices:[],unread:0,items:[]};
  if (!data.enabled) return reply(data);
  const devices=await db.prepare("SELECT endpoint FROM finder_devices WHERE owner=?").bind(owner).all();
  data.devices=await Promise.all(devices.results.map(d=>digest(d.endpoint)));
  const player="account:"+await digest(owner), match=finderMatcher(row);
  const listings=await finderListings(db,row.alerts_after);
  for (const listing of listings) {
    if (!eligibleFinderListing(listing,player,match)) continue;
    const unread=listing.seq>row.read_through;
    data.items.push({...listing.item,seq:listing.seq,unread});
    if (unread) data.unread++;
  }
  return reply(data);
}

// A persistent application key per deployment, generated only after explicit
// opt-in. Only the public part is returned to a subscribing browser.
async function finderKeys(db) {
  const read=()=>db.prepare("SELECT * FROM finder_push_keys WHERE id=?").bind(1).first();
  const existing=await read();
  if(existing) return existing;
  const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const pub=new Uint8Array(await crypto.subtle.exportKey("raw",pair.publicKey));
  const priv=await crypto.subtle.exportKey("jwk",pair.privateKey);
  await db.prepare("INSERT OR IGNORE INTO finder_push_keys(id,public_key,private_key) VALUES(1,?,?)")
    .bind(btoa(String.fromCharCode(...pub)).replaceAll("+","-").replaceAll("/","_").replaceAll("=",""),priv.d).run();
  return read();
}

// Never use arbitrary user-provided URLs as outbound request targets.
function allowedFinderEndpoint(endpoint) {
  return typeof endpoint==="string" && endpoint.length<=2048 &&
    /^https:\/\/(?:fcm\.googleapis\.com\/(?:fcm\/send|wp)\/|updates\.push\.services\.mozilla\.com\/wpush\/v[12]\/|web\.push\.apple\.com\/|[a-z0-9-]+\.notify\.windows\.com\/wpush\/v2\/)[A-Za-z0-9_:=~%-]+$/.test(endpoint);
}
async function registerFinderPush(db,owner,b) {
  const {endpoint,keys}=b.subscription || {};
  if (!allowedFinderEndpoint(endpoint) || !["ja","en"].includes(b.lang) ||
      typeof keys?.p256dh!=="string" || typeof keys?.auth!=="string" ||
      !/^[\w-]{87}$/.test(keys.p256dh) || !/^[\w-]{22}$/.test(keys?.auth)) fail("invalid_device");
  try {
    const raw=Uint8Array.from(atob(keys.p256dh.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
    await crypto.subtle.importKey("raw",raw,{name:"ECDH",namedCurve:"P-256"},false,[]);
  } catch { fail("invalid_device"); }
  const result=await db.prepare(`INSERT INTO finder_devices(owner,endpoint,keys,language)
    SELECT owner,?,?,? FROM finder_places WHERE owner=? AND alerts_after IS NOT NULL
    AND (SELECT count(*) FROM finder_devices WHERE owner=? AND endpoint<>?)<5
    ON CONFLICT(endpoint) DO UPDATE SET owner=excluded.owner,keys=excluded.keys,language=excluded.language`)
    .bind(endpoint,JSON.stringify({auth:keys.auth,p256dh:keys.p256dh}),b.lang,owner,owner,endpoint).run();
  if(!result.meta.changes) fail("device_limit",409);
  return {endpoint,keys:JSON.stringify(keys),language:b.lang,owner};
}

// One encrypted message per post and subscribed browser, even if several
// courts or search terms match. No names, locations or dates on lock screens.
async function dispatchFinderPush(db,ref,origin) {
  const devices=await db.prepare(`SELECT d.*,f.places,f.preferences FROM finder_devices d
    JOIN finder_places f ON d.owner=f.owner JOIN finder_posts p ON p.ref=?
    WHERE f.alerts_after IS NOT NULL AND p.seq>f.alerts_after`).bind(ref).all();
  if (!devices.results.length) return;
  const listings=await finderListings(db,0,ref);
  if (!listings.length) return;
  const key=await finderKeys(db);
  const send=async d=>{
    if(!allowedFinderEndpoint(d.endpoint)) return;
    const player="account:"+await digest(d.owner), match=finderMatcher(d);
    if (!listings.some(l=>eligibleFinderListing(l,player,match))) return;
    await sendFinderPush(db,d,key,origin);
  };
  for(let i=0;i<devices.results.length;i+=5) {
    const results=await Promise.allSettled(devices.results.slice(i,i+5).map(send));
    if(results.some(r=>r.status==="rejected")) console.warn("Game push delivery failed");
  }
}

async function sendFinderPush(db,d,key,origin,test=false) {
  if (!allowedFinderEndpoint(d.endpoint)) throw Error("invalid_device");
  const vapid={publicKey:key.public_key,privateKey:key.private_key,subject:origin+"/"};
  const sub={endpoint:d.endpoint,keys:JSON.parse(d.keys)};
  const payload=await webPush.buildPushPayload({data:{lang:d.language,test},options:{ttl:test?60:900}},sub,vapid);
  delete payload.headers["content-length"];
  const res=await fetch(d.endpoint,{...payload,redirect:"error",signal:AbortSignal.timeout(6000)});
  if (res.status===404 || res.status===410)
    await db.prepare("DELETE FROM finder_devices WHERE endpoint=? AND owner=?").bind(d.endpoint,d.owner).run();
  if (!res.ok) throw Error("push_rejected");
}
