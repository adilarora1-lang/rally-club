function leagueView(row, doc, guest) {
  const index = doc.seats.findIndex((s) => s.member === guest);
  return {
    league: doc.league,
    results: doc.results,
    revision: row.revision,
    player: doc.league.people[index] ?? null,
    organizer: row.owner === guest,
    invites:
      row.owner === guest
        ? doc.seats.map((s) => (s.member ? null : s.invite))
        : [],
  };
}
function leagueDefinition(v) {
  const l = {
    id: v.id,
    name: string(v.name, 60, true),
    club: string(v.club, 60, true),
    date: v.date,
  };
  if (
    !uuid.test(l.id) ||
    !/^\d{4}-\d\d-\d\d$/.test(l.date) ||
    !Number.isFinite(Date.parse(l.date)) ||
    new Date(l.date).toISOString().slice(0, 10) !== l.date ||
    !Array.isArray(v.people) ||
    v.people.length !== 8
  )
    fail("invalid_league");
  l.people = v.people.map((n) => string(n, 25, true));
  if (new Set(l.people).size !== 8) fail("invalid_league");
  for (const [k, n] of [
    ["venue", 80],
    ["meeting", 160],
    ["court", 30],
    ["details", 500],
  ])
    l[k] = string(v[k] ?? "", n);
  return l;
}
function importedScores(league, prior) {
  const results = {},
    finalDrafts = {};
  if (prior === undefined) return { results, finalDrafts };
  if (!Array.isArray(prior) || prior.length > 24) fail("invalid_league");
  const regular = leaguePairs(league.people);
  for (const item of prior) {
    if (!item || typeof item.sets !== "string" || !totalSets(item.sets))
      fail("invalid_score");
    const f = regular.find((f) => f.id === item.fixture);
    if (f && (f.a !== item.a || f.b !== item.b)) fail("invalid_league");
    if (
      !f &&
      (!/^final[0-3]$/.test(item.fixture) ||
        !league.people.includes(item.a) ||
        !league.people.includes(item.b) ||
        item.a === item.b)
    )
      fail("invalid_league");
    const entry = {
      sets: item.sets.trim(),
      winner: totalSets(item.sets) === 1 ? item.a : item.b,
      by: null,
      accepted: [],
      confirmed: false,
      version: crypto.randomUUID(),
    };
    if (f) results[f.id] = entry;
    else finalDrafts[item.fixture] = { a: item.a, b: item.b, entry };
  }
  return { results, finalDrafts };
}
async function leaguesAPI(r, env) {
  try {
    const url = new URL(r.url);
    const [, , , id, action, extra] = url.pathname.split("/");
    const cookie = (r.headers.get("cookie") || "").match(
      /(?:^|;\s*)rally_guest=([\da-f-]{36})(?:;|$)/i,
    )?.[1];
    const guest = uuid.test(cookie || "") ? await digest(cookie) : "";
    if (r.method !== "GET" && r.method !== "POST") fail("method", 405);
    if (
      r.method === "POST" &&
      (!guest || r.headers.get("origin") !== url.origin)
    )
      fail("forbidden", 403);
    if (extra || (id && !uuid.test(id))) fail("not_found", 404);
    const input = r.method === "POST" ? await readBody(r) : {};
    const db = env.DB;
    if (!id) {
      if (r.method !== "POST") fail("method", 405);
      const league = leagueDefinition(input);
      if (input.player && !league.people.includes(input.player))
        fail("unknown_player");
      const seats = league.people.map((n) => ({
        member: n === input.player ? guest : null,
        invite: crypto.randomUUID(),
      }));
      await db
        .prepare(
          "INSERT INTO leagues(id,owner,document) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING",
        )
        .bind(
          league.id,
          guest,
          JSON.stringify({
            league,
            seats,
            ...importedScores(league, input.prior),
          }),
        )
        .run();
      const row = await db
        .prepare("SELECT * FROM leagues WHERE id=?")
        .bind(league.id)
        .first();
      if (row.owner !== guest) fail("conflict", 409);
      return reply(leagueView(row, JSON.parse(row.document), guest), 201);
    }
    for (let attempt = 0; attempt < 4; attempt++) {
      const row = await db
        .prepare("SELECT * FROM leagues WHERE id=?")
        .bind(id)
        .first();
      if (!row) fail("not_found", 404);
      const doc = JSON.parse(row.document);
      const view = leagueView(row, doc, guest);
      if (!action && r.method === "GET") return reply(view);
      if (r.method !== "POST") fail("method", 405);
      if (action === "remove") {
        if (!view.organizer) fail("forbidden", 403);
        await db
          .prepare("DELETE FROM leagues WHERE id=? AND owner=?")
          .bind(id, guest)
          .run();
        return reply({ removed: true });
      }
      if (action === "join") {
        const seat = doc.seats.find((s) => s.invite === input.token);
        if (!seat) fail("invalid_invite", 403);
        if (seat.member === guest) return reply(view);
        if (seat.member || view.player) fail("seat_taken", 409);
        seat.member = guest;
      } else if (["score", "confirm", "dispute"].includes(action)) {
        const regular = leaguePairs(doc.league.people).map((f) => ({
          ...f,
          entry: doc.results[f.id],
        }));
        const fixture = [
          ...regular,
          ...leagueFinals(doc.league.people, regular),
        ].find((f) => f.id === input.fixture);
        if (
          !fixture ||
          !view.player ||
          ![fixture.a, fixture.b].includes(view.player)
        )
          fail("not_player", 403);
        const entry = doc.results[fixture.id];
        if (action === "score") {
          const sets = string(input.sets, 40, true).replace(/\s+/g, " ");
          const winner = totalSets(sets);
          if (!winner) fail("invalid_score");
          if (entry?.by === view.player && entry.sets === sets)
            return reply(view);
          if (entry) fail("already_scored", 409);
          doc.results[fixture.id] = {
            by: view.player,
            sets,
            winner: winner === 1 ? fixture.a : fixture.b,
            confirmed: false,
            version: crypto.randomUUID(),
          };
        } else {
          if (
            !entry ||
            entry.by === view.player ||
            entry.version !== input.version
          )
            fail("score_changed", 409);
          if (entry.confirmed && action === "confirm") return reply(view);
          if (entry.confirmed) fail("already_scored", 409);
          if (action === "dispute") delete doc.results[fixture.id];
          else if (entry.by) entry.confirmed = true;
          else {
            entry.accepted = [...new Set([...entry.accepted, view.player])];
            entry.confirmed = entry.accepted.length === 2;
          }
          if (entry.confirmed && Object.keys(doc.finalDrafts || {}).length) {
            const completed = regular.map((f) => ({
              ...f,
              entry: doc.results[f.id],
            }));
            for (const f of leagueFinals(doc.league.people, completed)) {
              const draft = doc.finalDrafts[f.id];
              if (
                draft &&
                f.a === draft.a &&
                f.b === draft.b &&
                !doc.results[f.id]
              )
                doc.results[f.id] = draft.entry;
              delete doc.finalDrafts[f.id];
            }
          }
        }
      } else fail("not_found", 404);
      const update = await db
        .prepare(
          "UPDATE leagues SET document=?,revision=revision+1 WHERE id=? AND revision=?",
        )
        .bind(JSON.stringify(doc), id, row.revision)
        .run();
      if (update.meta.changes)
        return reply(
          leagueView({ ...row, revision: row.revision + 1 }, doc, guest),
        );
    }
    fail("conflict", 409);
  } catch (e) {
    return reply(
      { error: e.status ? e.message : "service_error" },
      e.status || 500,
    );
  }
}
