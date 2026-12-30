async function profilesAPI(request, env) {
  const url = new URL(request.url);
  const route = url.pathname.slice("/api/profiles".length);
  const owner = request.headers.get("oai-authenticated-user-id");
  const db = env.DB;
  const columns = "id,name,years,level";
  try {
    if (route === "/game-alerts") return await finderAlertsAPI(request,db,owner);
    if (route === "/places") return await savedPlacesAPI(request, db, owner);
    if (route === "/discovery") return await playerDiscoveryAPI(request, db, owner);
    if (route === "/social") return await socialAPI(request, db, owner);
    if (route === "/friends") return await profileFriends(request, db, owner);
    if (route === "/me") {
      if (!owner)
        return reply({ signedIn: false }, request.method === "GET" ? 200 : 401);
      if (request.method === "POST") {
        if (request.headers.get("origin") !== url.origin) fail("origin", 403);
        const v = await readBody(request);
        const name = string(v.name, 40, true);
        if (
          !Number.isInteger(v.years) ||
          v.years < 0 ||
          v.years > 100 ||
          !tennisLevel(v.level) ||
          typeof v.listed !== "boolean"
        )
          fail("invalid_profile");
        const save = db
          .prepare(
            "INSERT INTO player_profiles(owner,id,name,years,level,listed) VALUES(?,?,?,?,?,?) ON CONFLICT(owner) DO UPDATE SET name=excluded.name,years=excluded.years,level=excluded.level,listed=excluded.listed",
          )
          .bind(
            owner,
            crypto.randomUUID(),
            name,
            v.years,
            tennisLevel(v.level),
            Number(v.listed),
          );
        if (v.listed) await save.run();
        else await db.batch([
          save,
          db.prepare("UPDATE videos SET shared_by=NULL,featured_at=NULL WHERE shared_by=(SELECT id FROM player_profiles WHERE owner=?) AND audience='public'").bind(owner),
          db.prepare("DELETE FROM social_posts WHERE audience='public' AND author=(SELECT id FROM player_profiles WHERE owner=?)").bind(owner),
          db.prepare("DELETE FROM player_discovery WHERE player=(SELECT id FROM player_profiles WHERE owner=?)").bind(owner),
        ]);
      } else if (request.method !== "GET") fail("method", 405);
      const profile = await db
        .prepare(
          "SELECT " + columns + ",listed FROM player_profiles WHERE owner=?",
        )
        .bind(owner)
        .first();
      return reply({ signedIn: true, profile, library: await videoLibraryScope(owner) });
    }
    if (request.method !== "GET") fail("method", 405);
    if (!route) {
      const level = tennisLevel(url.searchParams.get("level"));
      const after = url.searchParams.get("after") || "";
      if (after && !uuid.test(after)) fail("invalid_cursor");
      const { results } = await db
        .prepare(
          "SELECT " +
            columns +
            " FROM player_profiles WHERE listed=1 AND id>? AND instr(lower(name),lower(?))>0 AND (?='' OR level=?) ORDER BY id LIMIT 31",
        )
        .bind(after, (url.searchParams.get("q") || "").trim().slice(0, 40), level, level)
        .all();
      return reply({
        items: results.slice(0, 30),
        next: results.length > 30 ? results[29].id : null,
      });
    }
    const id = route.slice(1);
    if (!uuid.test(id)) fail("not_found", 404);
    const profile = await db
      .prepare(
        "SELECT " + columns + " FROM player_profiles WHERE id=? AND listed=1",
      )
      .bind(id)
      .first();
    if (!profile) fail("not_found", 404);
    return reply(profile);
  } catch (e) {
    return reply(
      { error: e.status ? e.message : "service_error" },
      e.status || 500,
    );
  }
}

// A saved set is private even when the player has a public profile.
// Bind ownership to the authenticated request, never an ID from the form.
async function savedPlacesAPI(request, db, owner) {
  if (!owner) fail("sign_in",401);
  const scope = await videoLibraryScope(owner);
  if (request.method === "GET") {
    const row = await db.prepare("SELECT places,preferences FROM finder_places WHERE owner=?").bind(owner).first();
    return reply({scope,places:row ? JSON.parse(row.places) : [],
      ...(row?.preferences ? {preferences:JSON.parse(row.preferences)} : {})});
  }
  if (request.method !== "POST") fail("method",405);
  if (request.headers.get("origin") !== new URL(request.url).origin) fail("origin",403);
  const body = await readBody(request);
  // Reject a save from a tab left open across an account switch.
  if (body.scope !== scope) fail("account_changed",409);
  if (!Array.isArray(body.places)) fail("invalid_places");
  const places = [...new Set(body.places.map(name=>string(name,80,true)))];
  if (body.preferences!==undefined) {
    const {level,flex,windows}=body.preferences || {};
    if (typeof level!=="string" || !/^[1-9]?$/.test(level) || !["0","1","2"].includes(flex) ||
        !Array.isArray(windows) || windows.some(w=>!parseFinderWindow(w)) ||
        !(places.length || level || windows.length)) fail("invalid_preferences");
    const preferences={level,flex:level?flex:"0",windows:[...new Set(windows)]};
    await db.prepare(`INSERT INTO finder_places(owner,places,preferences) VALUES(?,?,?)
      ON CONFLICT(owner) DO UPDATE SET places=excluded.places,preferences=excluded.preferences,
      alerts_after=CASE WHEN alerts_after IS NOT NULL AND (places<>excluded.places OR preferences IS NOT excluded.preferences)
        THEN (SELECT coalesce(max(seq),0) FROM finder_posts) ELSE alerts_after END`)
      .bind(owner,JSON.stringify(places),JSON.stringify(preferences)).run();
    return reply({scope,places,preferences});
  } else if (places.length) {
    // Older clients can still update just their places.
    await db.prepare(`INSERT INTO finder_places(owner,places) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET places=excluded.places,
      alerts_after=CASE WHEN alerts_after IS NOT NULL AND places<>excluded.places
        THEN (SELECT coalesce(max(seq),0) FROM finder_posts) ELSE alerts_after END`)
      .bind(owner,JSON.stringify(places)).run();
  } else {
    await db.batch([db.prepare("DELETE FROM finder_devices WHERE owner=?").bind(owner),
      db.prepare("DELETE FROM finder_places WHERE owner=?").bind(owner)]);
  }
  return reply({scope,places});
}

async function profileFriends(request, db, owner) {
  const reading = request.method === "GET";
  if (!reading && request.method !== "POST") fail("method", 405);
  if (!reading && request.headers.get("origin") !== new URL(request.url).origin)
    fail("origin", 403);
  if (!owner) {
    if (!reading) fail("sign_in", 401);
    return reply({ signedIn: false, me: null, items: [] });
  }
  const me = await db.prepare("SELECT id FROM player_profiles WHERE owner=?").bind(owner).first();
  if (reading) {
    const items = me ? (await db.prepare(
      `SELECT p.id,p.name,p.listed,CASE WHEN f.accepted=1 THEN 'friends'
       WHEN f.sender=? THEN 'sent' ELSE 'received' END AS status
       FROM friendships f JOIN player_profiles p
       ON p.id=CASE WHEN f.low=? THEN f.high ELSE f.low END
       WHERE f.low=? OR f.high=? ORDER BY p.name,p.id`
    ).bind(me.id, me.id, me.id, me.id).all()).results : [];
    return reply({ signedIn: true, me: me?.id || null, items });
  }
  if (!me) fail("create_profile", 409);
  const { id, action, actor } = await readBody(request);
  if (actor!==undefined && actor!==me.id) fail("account_changed",409);
  if (!uuid.test(id) || id === me.id) fail("invalid_player");
  const [low, high] = [me.id, id].sort();
  if (action === "request") {
    const target = await db.prepare("SELECT id FROM player_profiles WHERE id=? AND listed=1").bind(id).first();
    if (!target) fail("not_found", 404);
    await db.prepare(`INSERT INTO friendships(low,high,sender)
      SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM player_profiles WHERE id=? AND listed=1)
      ON CONFLICT(low,high) DO NOTHING`).bind(low, high, me.id, id).run();
  } else if (action === "accept") {
    await db.prepare("UPDATE friendships SET accepted=1 WHERE low=? AND high=? AND sender=? AND accepted=0")
      .bind(low, high, id).run();
  } else if (action === "cancel" || action === "decline") {
    await db.prepare("DELETE FROM friendships WHERE low=? AND high=? AND sender=? AND accepted=0")
      .bind(low, high, action === "cancel" ? me.id : id).run();
  } else if (action === "remove") {
    await db.batch([
      db.prepare(`DELETE FROM social_members WHERE accepted=0 AND
        ((player=? AND team IN (SELECT id FROM social_teams WHERE captain=?))
        OR (player=? AND team IN (SELECT id FROM social_teams WHERE captain=?)))`).bind(low,high,high,low),
      db.prepare("DELETE FROM friendships WHERE low=? AND high=? AND accepted=1").bind(low, high),
      db.prepare(`UPDATE hit_invites SET status='cancelled' WHERE status IN ('pending','accepted')
        AND ((sender=? AND recipient=?) OR (sender=? AND recipient=?))
        AND EXISTS (SELECT 1 FROM player_discovery WHERE player IN (?,?) AND audience='friends')`)
        .bind(low,high,high,low,low,high),
    ]);
  } else fail("invalid_action");
  return reply({ ok: true });
}

// Only return shared windows. A directory listing by itself never opts anyone in.
const discoveryDay = 86400000;
const discoveryJST = ms => new Date(ms + 9 * 3600000).toISOString().slice(0, 16);
function discoveryPlan(v, now) {
  const area = string(v.area, 40, true).normalize("NFKC");
  const [key] = areaKeys(area);
  if (!/^[\p{L}\p{M} .・ー'-]{1,40}$/u.test(area) || !/\p{L}/u.test(key) ||
      !["any", "singles", "doubles"].includes(v.preference) ||
      !["all", "friends", "off"].includes(v.audience) ||
      ![0, 1, 2].includes(v.tolerance) || typeof v.alerts !== "boolean" ||
      !Array.isArray(v.windows) || !v.windows.length || v.windows.length > 7)
    fail("invalid_plan");
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
  const mins = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const windows = v.windows.map(slot => {
    const { day, from, until } = slot || {};
    if (![day, from, until].every(s => typeof s === "string") ||
        !clock.test(from) || !clock.test(until) || mins(until) - mins(from) < 30)
      fail("invalid_window");
    if (!/^[0-6]$/.test(day)) {
      const start = Date.parse(day + "T" + from + ":00+09:00");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(start) ||
          start <= now || discoveryJST(start) !== day + "T" + from ||
          day > discoveryJST(now + 27 * discoveryDay).slice(0, 10)) fail("invalid_window");
    }
    return { day, from, until };
  });
  return [area, key, v.preference, v.tolerance, JSON.stringify(windows), v.audience, Number(v.alerts)];
}

// Reuse the same consent check for search, invitation creation, inbox and replies.
// A new revision prevents stale invitations reappearing after an opt-out.
// Match v21 keys on both sides without rewriting anyone's saved plan. Guard
// the caller's key too in case a concurrent save changed the matching area.
const discoveryPairs = `WITH locations AS (SELECT value FROM json_each(?)), pairs AS (
  SELECT a.player AS me, a.revision AS mine, b.revision AS theirs,
    p.id, p.name, p.level, a.windows AS myTimes, b.windows AS theirTimes,
    CASE WHEN a.preference='any' THEN b.preference ELSE a.preference END AS preference,
    coalesce(f.accepted,0) AS friend
  FROM player_discovery a JOIN player_profiles self ON self.id=a.player AND self.listed=1
  JOIN player_discovery b ON b.area_key IN (SELECT value FROM locations) AND b.player<>a.player
  JOIN player_profiles p ON p.id=b.player AND p.listed=1
  LEFT JOIN friendships f ON f.low=min(a.player,b.player) AND f.high=max(a.player,b.player)
  WHERE a.player=? AND a.area_key IN (SELECT value FROM locations) AND a.audience<>'off' AND b.audience<>'off'
    AND ((a.audience='all' AND b.audience='all') OR f.accepted=1)
    AND (a.preference='any' OR b.preference='any' OR a.preference=b.preference)
    AND abs(CAST(self.level AS INTEGER)-CAST(p.level AS INTEGER))<=min(a.tolerance,b.tolerance)
    AND NOT EXISTS (SELECT 1 FROM discovery_mutes
      WHERE (player=a.player AND muted=b.player) OR (player=b.player AND muted=a.player))
)`;
const discoveryTimes = discoveryPairs + `, overlaps AS (
  SELECT me,mine,theirs,pairs.id,name,level,preference,friend,
    d.value||'T'||max(json_extract(x.value,'$.from'),json_extract(y.value,'$.from')) AS starts,
    min(json_extract(x.value,'$.until'),json_extract(y.value,'$.until')) AS until
  FROM pairs JOIN json_each(myTimes) x JOIN json_each(theirTimes) y JOIN json_each(?) d
  WHERE json_extract(x.value,'$.day') IN (d.value,strftime('%w',d.value))
    AND json_extract(y.value,'$.day') IN (d.value,strftime('%w',d.value))
), hits AS (
  SELECT * FROM overlaps WHERE starts>? AND time(substr(starts,12),'+30 minutes')<=until||':00'
)`;
const discoveryInbox = discoveryPairs + `, inbox AS (
  SELECT i.id, i.starts, i.until, i.status, i.sender=me AS sent, p.name, p.id AS player, p.preference
  FROM pairs p JOIN hit_invites i ON
    (i.sender=me AND i.recipient=p.id AND i.sender_revision=mine AND i.recipient_revision=theirs)
    OR (i.recipient=me AND i.sender=p.id AND i.recipient_revision=mine AND i.sender_revision=theirs)
  WHERE i.starts>? AND i.status IN ('pending','accepted','declined')
)`;

// Existing alert plans treat station aliases as areas. Keep their original
// scope even when the interactive finder requests one particular station.
function alertLocationFilter(area) {
  const matches = publicAreaFilter(area);
  return item => [item.station,item.venue,item.court].some(matches);
}
async function discoveryGames(db, owner, player, now, area) {
  if (!area) return [];
  const account = "account:" + await digest(owner);
  const results = await gameRows(db, `SELECT g.id,g.event,g.starts,
      g.capacity-(SELECT count(*) FROM bookings WHERE game=g.id) AS remaining
    FROM games g JOIN player_discovery a ON a.player=? AND a.alerts=1 AND a.area=?
    JOIN player_profiles p ON p.id=a.player AND p.listed=1
    WHERE g.visibility='public' AND g.cancelled=0 AND g.starts>? AND g.starts<?
      AND g.host<>? AND NOT EXISTS (SELECT 1 FROM bookings WHERE game=g.id AND guest=?)
      AND remaining>0
      AND (a.preference='any' OR a.preference=json_extract(g.event,'$.format'))
      AND abs(p.level - CASE json_extract(g.event,'$.level')
        WHEN 'beginner' THEN 3 WHEN 'intermediate' THEN 5 WHEN 'advanced' THEN 7
        ELSE json_extract(g.event,'$.level') END)<=a.tolerance
      AND EXISTS (SELECT 1 FROM json_each(a.windows) w
        WHERE json_extract(w.value,'$.day') IN (json_extract(g.event,'$.date'),strftime('%w',json_extract(g.event,'$.date')))
        AND json_extract(w.value,'$.from')<=json_extract(g.event,'$.hour')
        AND g.starts + json_extract(g.event,'$.duration')*60000 <=
          unixepoch(json_extract(g.event,'$.date')||'T'||json_extract(w.value,'$.until')||':00+09:00')*1000)
    `, [player, area, now, now + 28 * discoveryDay, account, account], alertLocationFilter(area), 10);
  const games = results.map(({id,event,remaining}) => {
    const {station, venue, court, date, hour, duration, format, level, booked, fee} = JSON.parse(event);
    return {id, station, venue, court, date, hour, duration, format, level, booked, fee, remaining};
  });
  const plan = await db.prepare(`SELECT a.windows,a.preference,a.tolerance,p.level
    FROM player_discovery a JOIN player_profiles p ON p.id=a.player
    WHERE a.player=? AND a.area=? AND a.alerts=1 AND p.listed=1`).bind(player,area).first();
  if (!plan) return [];
  const slots = await publicSessionSlots(db, now, account);
  return matchingSessionAlerts(games,slots,{...plan,area,windows:JSON.parse(plan.windows)},now);
}

// Whitelist the same display fields for both kinds of public listing. An alert
// directs the player to the public session and never to a private spare link.
function matchingSessionAlerts(games,slots,plan,now) {
  const matches = alertLocationFilter(plan.area);
  const params = new URLSearchParams({level:plan.level,flex:String(plan.tolerance)});
  if (plan.preference!=="any") params.set("format",plan.preference);
  const items = games.slice();
  for (const s of slots) {
    if (s.remaining<=0 || s.start<=now || s.start>=now+28*discoveryDay || !publicSessionMatches(s,params) || !matches(s)) continue;
    const weekday = String(new Date(s.date+"T00:00:00Z").getUTCDay());
    if (!plan.windows.some(w=>(w.day===weekday || w.day===s.date) && w.from<=s.hour &&
        s.end<=Date.parse(s.date+"T"+w.until+":00+09:00"))) continue;
    const {id,slot,station,venue,court,date,hour,duration,format,level,booked,fee,remaining} = s;
    items.push({session:true,id,slot,station,venue,court,date,hour,duration,format,level,booked,fee,remaining});
  }
  return items.sort((a,b)=>(a.date+a.hour).localeCompare(b.date+b.hour)).slice(0,10);
}

async function playerDiscoveryAPI(request, db, owner) {
  const url = new URL(request.url), reading = request.method === "GET";
  if (!reading && request.method !== "POST") fail("method", 405);
  if (!reading && request.headers.get("origin") !== url.origin) fail("origin", 403);
  if (!owner) {
    if (reading) return reply({ signedIn: false });
    fail("sign_in", 401);
  }
  const me = await db.prepare(`SELECT p.id,p.listed,p.level,d.area FROM player_profiles p
    LEFT JOIN player_discovery d ON d.player=p.id WHERE p.owner=?`).bind(owner).first();
  if (!me?.listed) {
    if (reading) return reply({ signedIn: true, eligible: false });
    fail("public_profile", 403);
  }
  const now = Date.now(), current = discoveryJST(now), self = me.id;
  const keys = JSON.stringify(me.area ? areaKeys(me.area) : []);
  if (reading && url.searchParams.get("alerts")==="1")
    return reply({games:await discoveryGames(db,owner,self,now,me.area)});
  const days = Array.from({length:28}, (_,i) => discoveryJST(now + i * discoveryDay).slice(0,10));
  const v = reading ? {} : await readBody(request);
  const {action, id} = v;
  if (action === "save") {
    const plan = discoveryPlan(v, now);
    await db.prepare(`INSERT INTO player_discovery(player,revision,area,area_key,preference,tolerance,windows,audience,alerts)
      SELECT id,?,?,?,?,?,?,?,? FROM player_profiles WHERE id=? AND listed=1
      ON CONFLICT(player) DO UPDATE SET
        revision=CASE WHEN area_key IN (SELECT value FROM json_each(?)) AND preference=excluded.preference
          AND tolerance=excluded.tolerance AND windows=excluded.windows AND audience=excluded.audience
          THEN revision ELSE excluded.revision END,
        area=excluded.area,area_key=excluded.area_key,preference=excluded.preference,
        tolerance=excluded.tolerance,windows=excluded.windows,audience=excluded.audience,alerts=excluded.alerts`)
      .bind(crypto.randomUUID(), ...plan, self, JSON.stringify(areaKeys(plan[0]))).run();
  } else if (action === "off") {
    await db.prepare("DELETE FROM player_discovery WHERE player=?").bind(self).run();
  } else if (action === "alerts" && typeof v.alerts === "boolean") {
    await db.prepare("UPDATE player_discovery SET alerts=? WHERE player=?").bind(Number(v.alerts), self).run();
  } else if (!reading && action !== "search") {
    if (typeof id !== "string" || !uuid.test(id) || id === self) fail("invalid_player");
    if (action === "invite") {
      const date = String(v.starts).slice(0,10);
      if (!days.includes(date) || typeof v.starts !== "string" || typeof v.until !== "string" || v.until.length!==5)
        fail("invalid_window");
      // Discard expired history on the sender's next use, outside all cooldowns.
      await db.prepare("DELETE FROM hit_invites WHERE sender=? AND created<?")
        .bind(self,now-35*discoveryDay).run();
      // Atomic caps, including cancelled or invalidated requests. No free-text messages.
      const inserted = await db.prepare(discoveryTimes + `
        INSERT INTO hit_invites(id,sender,recipient,sender_revision,recipient_revision,starts,until,status,created)
        SELECT ?,me,id,mine,theirs,starts,until,'pending',? FROM hits h
        WHERE h.id=? AND starts=? AND until=?
          AND (SELECT count(*) FROM hit_invites WHERE sender=h.me AND created>?)<5
          AND (SELECT count(*) FROM hit_invites WHERE recipient=h.id AND created>?)<10
          AND NOT EXISTS (SELECT 1 FROM hit_invites i
            WHERE ((i.sender=h.me AND i.recipient=h.id) OR (i.sender=h.id AND i.recipient=h.me))
            AND (i.created>? OR (i.status='declined' AND i.created>?)
              OR (i.status IN ('pending','accepted') AND i.starts>?
                AND ((i.sender_revision=h.mine AND i.recipient_revision=h.theirs)
                  OR (i.sender_revision=h.theirs AND i.recipient_revision=h.mine)))))
        LIMIT 1 RETURNING id`)
        .bind(keys, self, JSON.stringify([date]), current, crypto.randomUUID(), now, id, v.starts, v.until,
          now-discoveryDay, now-discoveryDay, now-discoveryDay, now-7*discoveryDay, current).first();
      if (!inserted) fail("invite_unavailable", 409);
    } else if (["accept","decline","cancel"].includes(action)) {
      const state = {accept:"accepted",decline:"declined",cancel:"cancelled"}[action];
      const result = await db.prepare(discoveryInbox + `
        UPDATE hit_invites SET status=? WHERE id=? AND id IN
          (SELECT id FROM inbox WHERE (sent=0 AND status='pending' AND ?<>'cancel')
            OR (?='cancel' AND (status='accepted' OR (sent=1 AND status='pending'))))
        RETURNING id`).bind(keys, self, current, state, id, action, action).first();
      if (!result) fail("invite_unavailable", 409);
    } else if (action === "mute") {
      await db.batch([
        db.prepare(discoveryPairs + ` INSERT OR IGNORE INTO discovery_mutes(player,muted)
          SELECT me,id FROM pairs WHERE id=?`).bind(keys,self,id),
        db.prepare(`UPDATE hit_invites SET status='cancelled' WHERE status IN ('pending','accepted')
          AND ((sender=? AND recipient=?) OR (sender=? AND recipient=?))`).bind(self,id,id,self),
      ]);
    } else if (action === "unmute") {
      await db.prepare("DELETE FROM discovery_mutes WHERE player=? AND muted=?").bind(self,id).run();
    } else fail("invalid_action");
  }
  if (!reading && action !== "search") return reply({ok:true});
  const plan = await db.prepare(`SELECT area,preference,tolerance,windows,audience,alerts
    FROM player_discovery WHERE player=?`).bind(self).first();
  const muted = (await db.prepare(`SELECT p.id,p.name FROM discovery_mutes m
    JOIN player_profiles p ON p.id=m.muted AND p.listed=1 WHERE m.player=?`).bind(self).all()).results;
  const data = {signedIn:true, eligible:true, level:me.level, plan:plan || null, muted,
    people:[], inbox:[], games:[], today:days[0]};
  if (!plan) return reply(data);
  plan.windows = JSON.parse(plan.windows);
  if (plan.alerts) data.games = await discoveryGames(db, owner, self, now,plan.area);
  if (plan.audience === "off") return reply(data);
  if ((v.date && !days.includes(v.date)) || (v.level && !tennisLevel(v.level))) fail("invalid_filter");
  const query = string(v.q ?? "",40);
  const after = string(v.after ?? "",5);
  if (after && !/^([01]\d|2[0-3]):[0-5]\d$/.test(after)) fail("invalid_filter");
  data.people = (await db.prepare(discoveryTimes + `
    SELECT id,name,level,preference,friend,starts,until FROM (
      SELECT *,row_number() OVER (PARTITION BY id ORDER BY starts,until DESC) AS priority
      FROM hits WHERE instr(lower(name),lower(?))>0 AND (?='' OR level=?) AND friend>=? AND substr(starts,12)>=?
    ) WHERE priority=1 ORDER BY friend DESC, starts,name,id LIMIT 30`)
    .bind(keys, self, JSON.stringify(v.date ? [v.date] : days), current, query, v.level || "", v.level || "",
      Number(v.friends === true), after).all()).results;
  data.inbox = (await db.prepare(discoveryInbox + ` SELECT * FROM inbox
    WHERE status<>'declined' OR sent=1 ORDER BY starts,id`).bind(keys,self,current).all()).results;
  return reply(data);
}
