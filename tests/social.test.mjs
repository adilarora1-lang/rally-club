import test from "node:test";
import assert from "node:assert/strict";
import { workerFixture } from "./worker-fixture.mjs";

async function setup(t) {
  const { device } = workerFixture(t, "profiles");
  async function player(name, level = "5", listed = true) {
    const api = device("private-owner-" + name);
    const profile = async (flag) =>
      (await (await api("/me", { name, level, years: 4, listed: flag })).json()).profile;
    const { id } = await profile(listed);
    const act = async (action, body = {}, status = 200) => {
      const response = await api("/social", { action, actor: id, ...body });
      const data = await response.json();
      assert.equal(response.status, status, action + " " + JSON.stringify(data));
      return data;
    };
    const get = async (view = "public") => await (await api("/social?view=" + view)).json();
    return {
      api,
      id,
      get,
      act,
      profile,
      friend: async (other, action) =>
        assert.equal((await api("/friends", { action, id: other.id })).status, 200),
      post: (audience, extras = {}, status) =>
        act(
          "publish",
          { audience, confirm: true, name, content: { text: "Great serve" }, ...extras },
          status,
        ),
    };
  }
  const guest = device();
  const a = await player("Ace"),
    b = await player("Baseline"),
    c = await player("Crosscourt", "2"),
    d = await player("Drop", "5", false);
  const connect = async (x, y) => {
    await x.friend(y, "request");
    await y.friend(x, "accept");
  };
  return { a, b, c, d, guest, connect };
}

test("Share requires explicit consent, whitelists opt-in journal fields and binds identity", async (t) => {
  const { a, b, d, guest } = await setup(t);
  assert.equal((await guest("/social", { action: "publish" })).status, 401);
  for (const invalid of [{ actor: b.id }, { name: "Someone else" }]) await a.post("public", invalid, 409);
  for (const invalid of [
    { confirm: false },
    { audience: "private" },
    { audience: undefined },
    { team: crypto.randomUUID() },
    ...[
      {},
      { wins: 2 },
      { month: "2026-04", losses: -1 },
      { month: "2026-04", minutes: "30" },
      { text: "Hi", opponent: "B" },
      { email: "x" },
      { text: "mail@example.test" },
      { text: "０９０ １２３４ ５６７８" },
      { text: "https://example.test/secret" },
      { text: "#session/secret" },
    ].map((content) => ({ content })),
  ])
    await a.post("public", invalid, 400);
  await d.post("public", {}, 409);
  const content = { month: "2026-04", wins: 0, minutes: 45 };
  const { id } = await a.post("public", { content });
  const res = await guest("/social");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const data = await res.json();
  assert.deepEqual(data.items[0].content, content);
  assert.doesNotMatch(JSON.stringify(data), /private-owner|library|losses|years|session|friendships/);
  await b.act("revoke", { id }, 409);
  await a.profile(false);
  await a.profile(true);
  assert.deepEqual((await b.get()).items, []);
  assert.deepEqual((await a.get("mine")).items, []);
  const found = await (await a.api("?level=5")).json();
  assert.deepEqual(found.items.map((p) => p.name).sort(), ["Ace", "Baseline"]);
});

test("current mutual friendship governs profile posts and anonymous reaction totals", async (t) => {
  const { a, b, c, guest } = await setup(t);
  const { id } = await a.post("friends");
  const profile = "author&author=" + a.id;
  assert.equal((await a.get("mine")).items.length, 1);
  await a.friend(b, "request");
  assert.deepEqual((await b.get(profile)).items, []);
  assert.deepEqual((await (await guest("/social?view=" + profile)).json()).items, []);
  await b.act("react", { id, kind: "fire" }, 409);
  await b.friend(a, "accept");
  assert.equal((await b.get(profile)).items[0].id, id);
  await b.act("react", { id, kind: "fire" });
  await b.act("react", { id, kind: "clap" });
  const post = (await b.get("friends")).items[0];
  assert.equal(post.clap, 1);
  assert.equal(post.fire, 0);
  assert.equal(post.reaction, "clap");
  assert.doesNotMatch(JSON.stringify((await a.get("mine")).items), /Baseline|private-owner/);
  await b.act("react", { id, kind: "" });
  assert.equal((await a.get("mine")).items[0].clap, 0);
  await c.act("react", { id, kind: "clap" }, 409);
  await a.friend(b, "remove");
  assert.deepEqual((await b.get("friends")).items, []);
  assert.deepEqual((await b.get(profile)).items, []);
  await b.act("react", { id, kind: "clap" }, 409);
  await a.act("revoke", { id });
  await b.friend(a, "request");
  await a.friend(b, "accept");
  assert.deepEqual((await b.get(profile)).items, []);
});

test("captain invites mutual friends, accepted members alone see roster and posts, access can be revoked", async (t) => {
  const { a, b, c, d, connect } = await setup(t);
  const { id } = await a.act("create", { name: "Sunday tennis" });
  const view = "team&team=" + id;
  await a.act("invite", { id, player: b.id }, 409);
  await c.act("accept", { id }, 409);
  await connect(a, b);
  await connect(d, a);
  await a.act("invite", { id, player: b.id });
  await a.act("invite", { id, player: d.id });
  await d.act("accept", { id });
  const post = await a.post("team", { team: id });
  assert.deepEqual((await b.get("teams")).teams[0].members, []);
  assert.deepEqual((await c.get("teams")).teams, []);
  assert.deepEqual((await b.get(view)).items, []);
  assert.deepEqual((await d.get("author&author=" + a.id)).items, []);
  await b.act("react", { id: post.id, kind: "fire" }, 409);
  await b.post("team", { team: id }, 409);
  await b.act("accept", { id });
  assert.equal((await b.get(view)).items[0].id, post.id);
  assert.ok((await b.get("teams")).teams[0].members.every((m) => m.player === null));
  await b.act("remove", { id, player: d.id }, 409);
  await b.act("invite", { id, player: c.id }, 409);
  await b.act("disband", { id }, 409);
  await b.post("team", { team: id });
  await a.act("remove", { id, player: b.id });
  assert.deepEqual((await b.get(view)).items, []);
  assert.deepEqual((await b.get("mine")).items, []);
  await a.act("invite", { id, player: b.id });
  await b.friend(a, "remove");
  await b.act("accept", { id }, 409);
  assert.deepEqual((await b.get("teams")).teams, []);
  await d.act("leave", { id });
  assert.deepEqual((await d.get(view)).items, []);
  await a.act("disband", { id });
  assert.deepEqual((await a.get("mine")).items, []);
});

test("Share pages older posts without repeating rows or mixing private content", async (t) => {
  const { a, b, c } = await setup(t);
  for (let i = 0; i < 11; i++) {
    await a.post("public");
    await b.post("public");
  }
  await c.post("friends");
  const first = await a.get(),
    last = await a.get("public&before=" + first.next);
  assert.equal(first.items.length, 20);
  assert.equal(last.next, null);
  assert.equal(new Set([...first.items, ...last.items].map((p) => p.id)).size, 22);
});

test("Share keeps contact details from appearing through a changed display name", async (t) => {
  const { a, b } = await setup(t);
  const post = await a.post("public");
  const email = "player@example.test";
  await a.api("/me", { name: email, level: "6", years: 1, listed: true });
  const shown = (await b.get()).items[0];
  assert.equal(shown.id, post.id);
  assert.equal(shown.name, "🎾");
  await a.post("public", { name: email }, 400);
  await a.act("create", { name: "Squad" }, 400);
});

test("Removed and declined invitations cannot be used and members cannot invite themselves", async (t) => {
  const { a, b, connect } = await setup(t);
  await connect(a, b);
  const { id } = await a.act("create", { name: "Saturday" });
  await a.act("invite", { id, player: b.id });
  await b.act("leave", { id });
  await b.act("accept", { id }, 409);
  await a.act("invite", { id, player: b.id });
  await a.act("remove", { id, player: b.id });
  await b.act("accept", { id }, 409);
  await b.act("invite", { id, player: b.id }, 400);
  await a.act("leave", { id }, 409);
  assert.equal((await a.get("teams")).teams[0].members.length, 1);
});

// Invitations target a snapshot, not everyone who might join in the future.
async function gameFixture(t) {
  const { a, b, c, d, guest, connect } = await setup(t);
  const { id } = await a.act("create", { name: "Early birds" });
  for (const p of [b, c, d]) {
    await connect(p, a);
    await a.act("invite", { id, player: p.id });
    if (p !== c) await p.act("accept", { id });
  }
  const preview = () => b.get("organise&team=" + id);
  const plan = await preview();
  const game = {
    requestKey: crypto.randomUUID(),
    teamInvite: { id, revision: plan.revision },
    hostName: "Host",
    title: "Practice",
    venue: "Yoga",
    date: "2099-07-04",
    meeting: "Private note",
    visibility: "unlisted",
    slots: [{ hour: "10:00", court: "1", duration: 60, capacity: 2, fee: 0, level: "5" }],
  };
  const create = (person = b, patch = {}) => person.api("", { ...game, ...patch }, "sessions");
  return { a, b, c, d, guest, id, preview, plan, game, create };
}
test("any accepted teammate can invite the whole roster once without reserving seats", async (t) => {
  const { a, b, c, d, guest, id, plan, create } = await gameFixture(t);
  assert.deepEqual(plan.recipients.sort(), ["Ace", "Drop"]);
  assert.ok(!JSON.stringify(plan).includes(d.id));
  assert.equal((await c.api("/social?view=organise&team=" + id)).status, 403);
  assert.equal((await create(c)).status, 403);
  assert.equal((await create(a)).status, 409);
  assert.equal((await create(b, { visibility: "public" })).status, 403);
  assert.equal((await create({ api: guest })).status, 403);
  assert.deepEqual((await a.get("inbox")).items, []);
  const result = await create();
  assert.equal(result.status, 201);
  const { id: event, invited } = await result.json();
  assert.equal(invited, 2);
  assert.deepEqual((await b.get("inbox")).items, []);
  assert.deepEqual((await c.get("inbox")).items, []);
  assert.equal((await b.get("teams")).games[0].hosting, 1);
  for (const recipient of [a, d]) {
    const { items } = await recipient.get("inbox");
    assert.deepEqual(
      items.map((g) => g.id),
      [event],
    );
    assert.doesNotMatch(JSON.stringify(items), /Private note|private-owner|Baseline/);
  }
  const session = await (await guest("/" + event, undefined, "sessions")).json();
  assert.doesNotMatch(JSON.stringify(session), /Early birds|teamInvite|revision|Ace|Drop/);
  assert.equal(session.slots[0].open, 2);
  assert.deepEqual((await (await guest("/public", undefined, "sessions")).json()).items, []);
  await a.act("dismissGame", { id: event });
  assert.deepEqual(await (await create()).json(), { id: event, invited: 2 });
  assert.deepEqual((await a.get("inbox")).items, []);
  assert.equal((await a.get("teams")).games.length, 1);
  assert.equal((await d.get("inbox")).items.length, 1);
  assert.equal((await d.api("/" + event + "/join", { name: "Player", slot: 0 }, "sessions")).status, 200);
  assert.deepEqual((await d.get("inbox")).items, []);
  assert.equal((await d.get("teams")).games.length, 1);
  await c.act("accept", { id });
  assert.deepEqual((await c.get("teams")).games, []);
  await a.act("remove", { id, player: d.id });
  assert.deepEqual((await d.get("inbox")).items, []);
  await a.act("invite", { id, player: d.id });
  await d.act("accept", { id });
  assert.deepEqual((await d.get("teams")).games, []);
  assert.equal((await (await d.api("/" + event, undefined, "sessions")).json()).slots[0].mine, "confirmed");
  await b.api("/" + event + "/cancel", {}, "sessions");
  assert.deepEqual((await a.get("teams")).games, []);
});
test("stale roster fails before game creation, and leaving withdraws the host's team invitations", async (t) => {
  const { a, b, c, d, id, preview, create } = await gameFixture(t);
  await c.act("accept", { id });
  assert.equal((await create()).status, 409);
  assert.deepEqual((await a.get("inbox")).items, []);
  const { revision } = await preview();
  const result = await create(b, { teamInvite: { id, revision } });
  assert.equal(result.status, 201);
  assert.equal((await result.json()).invited, 3);
  await b.act("leave", { id });
  for (const p of [a, c, d]) assert.deepEqual((await p.get("inbox")).items, []);
  assert.equal((await create()).status, 403);
});
