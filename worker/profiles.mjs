async function profilesAPI(request, env) {
  const url = new URL(request.url);
  const route = url.pathname.slice("/api/profiles".length);
  const owner = request.headers.get("oai-authenticated-user-id");
  const db = env.DB;
  const columns = "id,name,years,level";
  try {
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
        await db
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
          )
          .run();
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
      const after = url.searchParams.get("after") || "";
      if (after && !uuid.test(after)) fail("invalid_cursor");
      const { results } = await db
        .prepare(
          "SELECT " +
            columns +
            " FROM player_profiles WHERE listed=1 AND id>? AND instr(lower(name),lower(?))>0 ORDER BY id LIMIT 31",
        )
        .bind(after, (url.searchParams.get("q") || "").trim().slice(0, 40))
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
  const { id, action } = await readBody(request);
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
    await db.prepare("DELETE FROM friendships WHERE low=? AND high=? AND accepted=1").bind(low, high).run();
  } else fail("invalid_action");
  return reply({ ok: true });
}
