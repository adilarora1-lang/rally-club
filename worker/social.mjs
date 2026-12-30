// Share has no joins to private games, recordings or saved searches.
// Check audiences at read and interaction time, including for profile feeds.
const socialFriend = `EXISTS(SELECT 1 FROM friendships f
  WHERE f.low=min(viewer.id,p.author) AND f.high=max(viewer.id,p.author) AND f.accepted=1)`;
const socialAccess = `FROM social_posts p JOIN player_profiles a ON a.id=p.author
  LEFT JOIN player_profiles viewer ON viewer.id=?
  LEFT JOIN social_teams t ON t.id=p.team
  WHERE (p.author=viewer.id OR (p.audience='public' AND a.listed=1)
    OR (p.audience='friends' AND ${socialFriend})
    OR (p.audience='team' AND EXISTS(SELECT 1 FROM social_members m
      WHERE m.team=p.team AND m.player=viewer.id AND m.accepted=1)))`;

async function socialFeed(db, me, params) {
  const view = params.get("view") || "public";
  const author = params.get("author"),
    team = params.get("team"),
    before = params.get("before");
  const filters = {
    public: "p.audience='public' AND a.listed=1",
    friends: "p.audience IN ('public','friends') AND " + socialFriend,
    mine: "p.author=viewer.id",
    author: "a.listed=1 AND p.author=? AND p.audience IN ('public','friends')",
    team: "p.team=? AND p.audience='team'",
  };
  if (
    !Object.hasOwn(filters, view) ||
    (view === "author" && !uuid.test(author)) ||
    (view === "team" && !uuid.test(team)) ||
    (before && !uuid.test(before))
  )
    fail("invalid_view");
  const args = [me];
  if (view === "author") args.push(author);
  if (view === "team") args.push(team);
  if (before) args.push(...args, before);
  const rows = (
    await db
      .prepare(
        `SELECT p.id,p.audience,p.created,p.content,a.name,t.name AS team,
      CASE WHEN a.listed=1 AND p.audience!='team' THEN a.id END AS profile,
      coalesce(p.author=viewer.id,0) AS mine,
      (SELECT count(*) FROM social_cheers WHERE post=p.id AND kind='clap') AS clap,
      (SELECT count(*) FROM social_cheers WHERE post=p.id AND kind='fire') AS fire,
      (SELECT kind FROM social_cheers WHERE post=p.id AND player=viewer.id) AS reaction
      ${socialAccess} AND ${filters[view]}
      ${before ? `AND (p.created,p.id)<(SELECT p.created,p.id ${socialAccess} AND ${filters[view]} AND p.id=?)` : ""}
      ORDER BY p.created DESC,p.id DESC LIMIT 21`,
      )
      .bind(...args)
      .all()
  ).results;
  return {
    items: rows
      .slice(0, 20)
      .map((p) => ({ ...p, name: socialDisplayName(p.name), content: JSON.parse(p.content) })),
    next: rows.length > 20 ? rows[19].id : null,
  };
}

// A pending invitation reveals only the team name and the inviting friend.
// One query binds roster visibility to the current membership, even on refresh.
async function socialTeamsFor(db, me) {
  const rows = (
    await db
      .prepare(
        `SELECT t.id,t.name,c.name AS host,t.captain=? AS admin,s.accepted,
      p.name AS member,m.accepted AS joined,m.player=t.captain AS captain,
      CASE WHEN t.captain=? THEN m.player END AS player
    FROM social_members s JOIN social_teams t ON s.team=t.id JOIN player_profiles c ON t.captain=c.id
    LEFT JOIN social_members m ON s.accepted=1 AND m.team=s.team AND (m.accepted=1 OR t.captain=?)
    LEFT JOIN player_profiles p ON p.id=m.player
    WHERE s.player=? ORDER BY t.name,t.id,m.accepted DESC,p.name`,
      )
      .bind(me, me, me, me)
      .all()
  ).results;
  const teams = new Map();
  for (const { id, name, host, admin, accepted, member, joined, captain, player } of rows) {
    if (!teams.has(id))
      teams.set(id, { id, name, host: socialDisplayName(host), admin, accepted, members: [] });
    if (member) teams.get(id).members.push({ name: socialDisplayName(member), joined, captain, player });
  }
  return [...teams.values()];
}

function socialContact(text) {
  return /[@#]|https?:|www\.|(?:\d[\s().+-]*){9}|(?:^|\s)line\s*id|[\w-]+\.[a-z]{2,}\b/i.test(
    text.normalize("NFKC"),
  );
}
function socialDisplayName(name) {
  // A renamed profile must not turn an old post into a contact card.
  return socialContact(name) ? "🎾" : name;
}
function socialText(value, limit, required = false) {
  const text = string(value, limit, required);
  // Do not turn posts or team names into invitation links or contact cards.
  if (socialContact(text)) fail("contact_details");
  return text;
}
function socialSnapshot(content) {
  if (!content || typeof content !== "object" || Array.isArray(content)) fail("invalid_post");
  const snapshot = {};
  for (const [key, value] of Object.entries(content)) {
    if (key === "text") snapshot.text = socialText(value, 280, true);
    else if (key === "month" && typeof value === "string" && /^\d{4}-(0[1-9]|1[012])$/.test(value))
      snapshot.month = value;
    else if (
      ["sessions", "minutes", "wins", "losses"].includes(key) &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 100000
    )
      snapshot[key] = value;
    else fail("invalid_post");
  }
  const stats = Object.keys(snapshot).some((k) => k !== "text" && k !== "month");
  if (stats !== Boolean(snapshot.month) || (!stats && !snapshot.text)) fail("invalid_post");
  return JSON.stringify(snapshot);
}

async function socialAPI(request, db, owner) {
  const me =
    owner &&
    (await db.prepare("SELECT id,name,listed FROM player_profiles WHERE owner=?").bind(owner).first());
  if (request.method === "GET") {
    const params = new URL(request.url).searchParams;
    if (params.get("view") === "organise")
      return reply((await teamGamePreview(db, me?.id, params.get("team"))).preview);
    if (params.get("view") === "inbox")
      return reply({
        me: me?.id || null,
        items: me ? await upcomingTeamGames(db, me.id, "account:" + await digest(owner)) : [],
      });
    if (params.get("view") === "teams")
      return reply({
        me: me?.id || null,
        teams: me ? await socialTeamsFor(db, me.id) : [],
        games: me ? await upcomingTeamGames(db, me.id) : [],
      });
    return reply({ me: me?.id || null, ...(await socialFeed(db, me?.id || null, params)) });
  }
  if (request.method !== "POST") fail("method", 405);
  if (request.headers.get("origin") !== new URL(request.url).origin) fail("origin", 403);
  if (!owner) fail("sign_in", 401);
  if (!me) fail("create_profile", 409);
  const b = await readBody(request);
  const self = me.id;
  if (b.actor !== self) fail("account_changed", 409);
  const run = async (stmt) => {
    const result = await stmt.run();
    if (!(result.meta ?? result).changes) fail("unavailable", 409);
    return reply({ ok: true });
  };
  const { action, id, player } = b;
  if (action === "publish") {
    const { audience, team = null } = b;
    if (
      !["public", "friends", "team"].includes(audience) ||
      b.confirm !== true ||
      (audience === "team" ? !uuid.test(team) : team !== null)
    )
      fail("invalid_post");
    if (socialContact(me.name)) fail("contact_name");
    const content = socialSnapshot(b.content);
    const post = crypto.randomUUID();
    await run(
      db
        .prepare(
          `INSERT INTO social_posts(id,author,audience,team,content,created)
      SELECT ?,id,?,?,?,? FROM player_profiles WHERE id=? AND name=?
      AND (?!='public' OR listed=1)
      AND (?!='team' OR EXISTS(SELECT 1 FROM social_members WHERE team=? AND player=? AND accepted=1))
      AND (SELECT count(*) FROM social_posts WHERE author=? AND created>?)<20`,
        )
        .bind(
          post,
          audience,
          team,
          content,
          Date.now(),
          self,
          b.name || "",
          audience,
          audience,
          team,
          self,
          self,
          Date.now() - 3600000,
        ),
    );
    return reply({ id: post });
  }
  if (action === "create") {
    if (socialContact(me.name)) fail("contact_name");
    const team = crypto.randomUUID(),
      name = socialText(b.name, 40, true);
    await db.batch([
      db.prepare("INSERT INTO social_teams(id,captain,name) VALUES(?,?,?)").bind(team, self, name),
      db.prepare("INSERT INTO social_members(team,player,accepted) VALUES(?,?,1)").bind(team, self),
    ]);
    return reply({ id: team });
  }
  if (!uuid.test(id)) fail("invalid_id");
  if (action === "dismissGame")
    return run(
      db
        .prepare("UPDATE social_game_invites SET dismissed=1 WHERE session=? AND player=? AND sender!=player")
        .bind(id, self),
    );
  if (action === "revoke")
    return run(db.prepare("DELETE FROM social_posts WHERE id=? AND author=?").bind(id, self));
  if (action === "react") {
    if (!["clap", "fire", ""].includes(b.kind)) fail("invalid_reaction");
    if (!b.kind) return run(db.prepare("DELETE FROM social_cheers WHERE post=? AND player=?").bind(id, self));
    return run(
      db
        .prepare(
          `INSERT INTO social_cheers(post,player,kind)
      SELECT p.id,viewer.id,? ${socialAccess} AND p.id=? AND p.author!=viewer.id
      ON CONFLICT(post,player) DO UPDATE SET kind=excluded.kind`,
        )
        .bind(b.kind, self, id),
    );
  }
  if (action === "invite" && uuid.test(player) && player !== self)
    return run(
      db
        .prepare(
          `INSERT INTO social_members(team,player)
      SELECT id,? FROM social_teams WHERE id=? AND captain=? AND EXISTS
      (SELECT 1 FROM friendships WHERE low=min(?,?) AND high=max(?,?) AND accepted=1)
      ON CONFLICT DO NOTHING`,
        )
        .bind(player, id, self, self, player, self, player),
    );
  if (action === "accept" && socialContact(me.name)) fail("contact_name");
  if (action === "accept")
    return run(
      db
        .prepare(
          `UPDATE social_members SET accepted=1 WHERE team=? AND player=? AND accepted=0
      AND EXISTS(SELECT 1 FROM social_teams t JOIN friendships f ON f.accepted=1
        AND f.low=min(t.captain,?) AND f.high=max(t.captain,?) WHERE t.id=?)`,
        )
        .bind(id, self, self, self, id),
    );
  if (action === "disband")
    return run(db.prepare("DELETE FROM social_teams WHERE id=? AND captain=?").bind(id, self));
  if (action === "leave" || (action === "remove" && uuid.test(player) && player !== self)) {
    const target = action === "leave" ? self : player;
    const auth = `EXISTS(SELECT 1 FROM social_teams WHERE id=? AND captain!=? AND (captain=? OR ?=?))`;
    const args = [id, target, self, self, target];
    const result = await db.batch([
      db.prepare(`DELETE FROM social_posts WHERE team=? AND author=? AND ${auth}`).bind(id, target, ...args),
      db
        .prepare(`DELETE FROM social_members WHERE team=? AND player=? AND ${auth}`)
        .bind(id, target, ...args),
    ]);
    if (!(result[1].meta ?? result[1]).changes) fail("unavailable", 409);
    return reply({ ok: true });
  }
  fail("invalid_action");
}

// Bind the preview to the exact accepted roster, including the host. Other
// members' IDs never leave the Worker. Recheck in the session insert as well.
const teamRosterSql = `SELECT json_group_array(json_array(player,name)) FROM (
  SELECT m.player,p.name FROM social_members m JOIN player_profiles p ON p.id=m.player
  WHERE m.team=? AND m.accepted=1 ORDER BY m.player)`;

async function teamGamePreview(db, actor, id) {
  if (!actor || !uuid.test(id)) fail("team_unavailable", 403);
  const row = await db
    .prepare(
      `SELECT t.name,(${teamRosterSql}) AS roster
    FROM social_teams t JOIN social_members m ON m.team=t.id
    WHERE t.id=? AND m.player=? AND m.accepted=1`,
    )
    .bind(id, id, actor)
    .first();
  if (!row) fail("team_unavailable", 403);
  const recipients = JSON.parse(row.roster)
    .filter(([p]) => p !== actor)
    .map(([, n]) => socialDisplayName(n));
  const revision = await digest(JSON.stringify([id, actor, row.roster]));
  return { roster: row.roster, preview: { id, actor, name: row.name, recipients, revision } };
}

async function teamGamePlan(db, request, invite, details) {
  const account = request.headers.get("oai-authenticated-user-id");
  if (!account || !invite || details.visibility !== "unlisted") fail("team_unavailable", 403);
  const me = await db.prepare("SELECT id FROM player_profiles WHERE owner=?").bind(account).first();
  const { roster, preview } = await teamGamePreview(db, me?.id, invite.id);
  if (!preview.recipients.length || preview.revision !== invite.revision) fail("team_changed", 409);
  return { roster, ...preview };
}

function teamGameInvites(db, plan, session, details) {
  // The sender's row is the organiser's calendar entry, never an invitation
  // to themselves. A retried request's new candidate session does not exist.
  const expires = Math.max(...details.slots.map((slot) => slot.start));
  return db
    .prepare(
      `INSERT INTO social_game_invites(session,team,sender,player,expires)
    SELECT s.id,m.team,?,m.player,? FROM court_sessions s JOIN social_members m ON m.team=?
    WHERE s.id=? AND m.accepted=1`,
    )
    .bind(plan.actor, expires, plan.id, session);
}

async function upcomingTeamGames(db, player, inboxAccount = null) {
  const now = Date.now();
  const rows = await db
    .prepare(
      `SELECT i.session AS id,i.team,t.name,i.sender=i.player AS hosting,i.dismissed,
    json_extract(s.details,'$.venue') AS venue,json_extract(s.details,'$.date') AS date,
    (SELECT min(json_extract(j.value,'$.start')) FROM json_each(s.details,'$.slots') j
      WHERE json_extract(j.value,'$.start')>?) AS starts
    FROM social_game_invites i JOIN social_teams t ON t.id=i.team
    JOIN court_sessions s ON s.id=i.session AND s.cancelled=0
    JOIN social_members m ON m.team=i.team AND m.player=i.player AND m.accepted=1
    JOIN social_members h ON h.team=i.team AND h.player=i.sender AND h.accepted=1
    WHERE i.player=? AND i.expires>?
    ${inboxAccount ? `AND i.sender!=i.player AND i.dismissed=0 AND NOT EXISTS(
      SELECT 1 FROM court_entries e WHERE e.session=i.session AND e.player=?)` : ""}
    ORDER BY starts,i.session`,
    )
    .bind(now, player, now, ...(inboxAccount ? [inboxAccount] : []))
    .all();
  return rows.results;
}
