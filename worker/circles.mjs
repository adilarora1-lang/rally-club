// Private lists of accepted friends, never returned with a public event.
// Inviting grants the existing link, it does not reserve a place.
async function circlesAPI(r, db, account, who) {
  if (!account) fail("sign_in", 401);
  const me = (
    await db
      .prepare("SELECT id FROM player_profiles WHERE owner=?")
      .bind(account)
      .first()
  )?.id;
  if (!me) fail("create_profile", 409);
  const now = Date.now();
  const mutual =
    "SELECT CASE WHEN low=? THEN high ELSE low END AS id FROM friendships WHERE accepted=1 AND (low=? OR high=?)";
  const friends = (await db.prepare(mutual).bind(me, me, me).all()).results.map(
    (f) => f.id,
  );
  const current = (value) =>
    JSON.parse(value).filter((id) => friends.includes(id));
  if (r.method === "GET") {
    const groups = (
      await db
        .prepare(
          "SELECT id,name,members FROM regular_groups WHERE owner=? ORDER BY name,id",
        )
        .bind(me)
        .all()
    ).results.map((g) => ({ ...g, members: current(g.members) }));
    if (groups.length && new URL(r.url).searchParams.has("history")) {
      const { results } = await db
        .prepare(
          `SELECT h.group_id,h.kind,h.event,
        COALESCE(json_extract(s.details,'$.title'),json_extract(g.event,'$.station')) AS title,
        COALESCE(json_extract(s.details,'$.date'),json_extract(g.event,'$.date')) AS date,
        (SELECT COUNT(*) FROM videos v WHERE v.session_id=s.id AND v.audience IN ('unlisted','public')) AS clips
        FROM group_events h JOIN regular_groups c ON c.id=h.group_id
        LEFT JOIN court_sessions s ON h.kind='session' AND s.id=h.event AND s.host=? AND s.cancelled=0
        LEFT JOIN games g ON h.kind='live' AND g.id=h.event AND g.host=? AND g.cancelled=0
        WHERE c.owner=? AND (s.id IS NOT NULL OR g.id IS NOT NULL)
        ORDER BY h.starts DESC LIMIT 120`,
        )
        .bind(who, who, me)
        .all();
      for (const g of groups)
        g.history = results.filter((e) => e.group_id === g.id).slice(0, 6);
    }
    const invitations = (
      await db
        .prepare(
          `SELECT i.event, i.kind, p.name
      FROM group_invites i JOIN player_profiles p ON p.id=i.sender
      WHERE i.recipient=? AND i.dismissed=0 AND i.expires>? AND i.sender IN (${mutual})
      AND ((i.kind='session' AND EXISTS(SELECT 1 FROM court_sessions s WHERE s.id=i.event AND s.cancelled=0))
        OR (i.kind='live' AND EXISTS(SELECT 1 FROM games g WHERE g.id=i.event AND g.cancelled=0)))
      ORDER BY i.expires LIMIT 50`,
        )
        .bind(me, now, me, me, me)
        .all()
    ).results;
    return reply({ groups, invitations });
  }
  const b = await readBody(r);
  if (b.action === "dismiss" && uuid.test(b.event)) {
    await db
      .prepare(
        "UPDATE group_invites SET dismissed=1 WHERE recipient=? AND event=?",
      )
      .bind(me, b.event)
      .run();
    return reply({ ok: true });
  }
  if (b.id !== undefined && (typeof b.id !== "string" || !uuid.test(b.id)))
    fail("invalid_group");
  const group =
    b.id &&
    (await db
      .prepare("SELECT members FROM regular_groups WHERE id=? AND owner=?")
      .bind(b.id, me)
      .first());
  if (b.id !== undefined && !group) fail("not_found", 404);
  if (b.action === "delete" && group) {
    await db
      .prepare("DELETE FROM regular_groups WHERE id=? AND owner=?")
      .bind(b.id, me)
      .run();
    return reply({ ok: true });
  }
  const ids = b.members;
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 50 ||
    new Set(ids).size !== ids.length ||
    !ids.every((id) => friends.includes(id))
  )
    fail("check_members", 409);
  if (b.action === "save") {
    const name = string(b.name, 60, true),
      id = b.id || crypto.randomUUID();
    if (group)
      await db
        .prepare(
          "UPDATE regular_groups SET name=?, members=? WHERE id=? AND owner=?",
        )
        .bind(name, JSON.stringify(ids), id, me)
        .run();
    else {
      const result = await db
        .prepare(
          `INSERT INTO regular_groups(id,owner,name,members)
        SELECT ?,?,?,? WHERE (SELECT count(*) FROM regular_groups WHERE owner=?)<30`,
        )
        .bind(id, me, name, JSON.stringify(ids), me)
        .run();
      if (!result.meta.changes) fail("group_limit", 409);
    }
    return reply({ id });
  }
  if (
    b.action !== "invite" ||
    !group ||
    !uuid.test(b.event) ||
    !["live", "session"].includes(b.kind)
  )
    fail("invalid_group");
  const members = current(group.members);
  if (members.length !== ids.length || !members.every((id) => ids.includes(id)))
    fail("check_members", 409);
  const session = b.kind === "session";
  const row = await db
    .prepare(
      session
        ? "SELECT details FROM court_sessions WHERE id=? AND host=? AND cancelled=0"
        : "SELECT starts FROM games WHERE id=? AND host=? AND cancelled=0",
    )
    .bind(b.event, who)
    .first();
  if (!row) fail("forbidden", 403);
  const expires = session
    ? Math.max(...JSON.parse(row.details).slots.map((s) => s.start))
    : row.starts;
  if (expires <= now) fail("past_game", 409);
  // A single statement for the entire approved audience. Repeating an invite
  // cannot reset an earlier dismissal or silently expand a stale selection.
  const [sent] = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO group_invites(sender,recipient,event,kind,expires)
    SELECT ?,value,?,?,? FROM json_each(?) WHERE value IN (${mutual})`,
      )
      .bind(me, b.event, b.kind, expires, JSON.stringify(ids), me, me, me),
    db
      .prepare(
        "INSERT OR IGNORE INTO group_events(group_id,event,kind,starts) SELECT id,?,?,? FROM regular_groups WHERE owner=? AND id=?",
      )
      .bind(b.event, b.kind, expires, me, b.id),
  ]);
  return reply({ sent: sent.meta.changes });
}
