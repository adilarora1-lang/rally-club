import test from "node:test";
import assert from "node:assert/strict";
import { workerFixture } from "./worker-fixture.mjs";

const slot = {
  court: "A",
  hour: "09:00",
  duration: 60,
  capacity: 2,
  fee: 500,
  level: "5",
};
const date = "2099-01-04";
const draft = () => ({
  title: "Sunday practice",
  date,
  venue: "Test park",
  hostName: "Host",
  requestKey: crypto.randomUUID(),
  slots: [
    slot,
    { ...slot, court: "B", hour: "09:30" },
    { ...slot, hour: "10:00" },
  ],
});
async function call(client, path, body, status = 200) {
  const response = await client(path, body);
  assert.equal(response.status, status, path);
  return response.json();
}

test("25 distinct guests race for two places, duplicate joins and simultaneous releases keep FIFO", async (t) => {
  const { device } = workerFixture(t, "sessions");
  const host = device("host"),
    players = Array.from({ length: 25 }, () => device());
  const session = draft();
  const ids = await Promise.all([1, 2].map(() => call(host, "", session, 201)));
  assert.equal(ids[0].id, ids[1].id);
  const path = "/" + ids[0].id,
    place = { slot: 0 };
  const view = async (client) => (await call(client, path)).slots[0];
  const join = (client, i, slot = 0) =>
    call(client, path + "/join", { slot, name: "P" + i });
  await Promise.all(
    players.flatMap((client, i) => [join(client, i), join(client, i)]),
  );
  const { roster, open, waiting } = await view(host);
  assert.equal(open, 0);
  assert.equal(waiting, 23);
  assert.equal(new Set(roster.map((p) => p.name)).size, 25);
  assert.deepEqual(
    roster.map((p) => p.status),
    ["confirmed", "confirmed", ...Array(23).fill("waiting")],
  );
  assert.deepEqual(
    roster.slice(2).map((p) => p.position),
    Array.from({ length: 23 }, (_, i) => i + 1),
  );
  // Use the committed order. Network completion order does not determine who is next.
  const [a, b, c, d, e, f] = roster.map(
    (p) => players[Number(p.name.slice(1))],
  );
  assert.equal((await view(c)).roster, undefined);
  await call(c, path + "/cancel", {}, 403);
  await call(c, path + "/join", { name: "Overlap", slot: 1 }, 409);
  await join(c, 26, 2);
  await Promise.all([a, b].map((p) => call(p, path + "/leave", place)));
  const late = device();
  await join(late, 27);
  assert.equal((await view(late)).position, 22);
  assert.equal((await view(c)).mine, "offered");
  assert.equal((await view(d)).mine, "offered");
  const ticket = { slot: 0, entry: (await view(c)).entry };
  await call(e, path + "/accept", ticket, 409);
  await call(c, path + "/decline", ticket);
  assert.equal((await view(e)).mine, "offered");
  await call(c, path + "/decline", ticket, 409);
  await call(d, path + "/accept", place);
  await call(
    d,
    path + "/decline",
    { slot: 0, entry: (await view(d)).entry },
    409,
  );
  assert.equal((await view(d)).mine, "confirmed");
  assert.equal((await view(f)).position, 1);
  const active = await view(e);
  await call(host, path + "/cancel", {});
  await call(e, path + "/accept", { ...place, entry: active.entry }, 409);
  await call(e, path + "/decline", { ...place, entry: active.entry }, 409);
  await call(a, path + "/join", { ...place, name: "Late" }, 409);
});

test("a simultaneous accept and decline resolves once, stale entry cannot affect a new reservation", async (t) => {
  const { device } = workerFixture(t, "sessions");
  const host = device("host"),
    first = device(),
    next = device();
  const { id } = await call(
    host,
    "",
    { ...draft(), slots: [{ ...slot, capacity: 1 }] },
    201,
  );
  const path = "/" + id,
    data = { slot: 0, name: "Player" };
  await call(first, path + "/join", data);
  const old = (await call(next, path + "/join", data)).slots[0].entry;
  await call(first, path + "/leave", data);
  const ticket = { slot: 0, entry: old };
  const results = await Promise.all(
    ["accept", "decline"].map((action) => next(path + "/" + action, ticket)),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const result = (await call(next, path)).slots[0];
  if (results[0].status === 200) {
    assert.equal(result.mine, "confirmed");
    await call(next, path + "/leave", ticket);
  } else assert.equal(result.mine, null);
  const current = (await call(next, path + "/join", data)).slots[0];
  assert.notEqual(current.entry, old);
  for (const action of ["accept", "decline", "leave"])
    await call(next, path + "/" + action, ticket, 409);
  assert.equal((await call(next, path)).slots[0].mine, "confirmed");
});

test("Tokyo start closes offers and joins exactly at the boundary, adjacent court stays open", async (t) => {
  // v20 has no earlier timed expiry. Only mock the Worker clock in this test.
  const start = Date.parse(date + "T09:00:00+09:00");
  t.mock.timers.enable({ apis: ["Date"], now: start - 10 * 60 * 1000 });
  const { device } = workerFixture(t, "sessions");
  const host = device("host"),
    a = device(),
    b = device(),
    c = device();
  const { id } = await call(
    host,
    "",
    {
      ...draft(),
      slots: [
        { ...slot, capacity: 1 },
        { ...slot, hour: "10:00" },
      ],
    },
    201,
  );
  const path = "/" + id,
    data = { slot: 0, name: "Player" };
  await call(a, path + "/join", data);
  const entry = (await call(b, path + "/join", data)).slots[0].entry;
  await call(a, path + "/leave", data);
  t.mock.timers.setTime(start - 1);
  const before = (await call(b, path)).slots[0];
  assert.equal(before.mine, "offered");
  assert.equal(before.closed, false);
  assert.equal(before.start, start);
  t.mock.timers.setTime(start);
  assert.equal((await call(b, path)).slots[0].closed, true);
  for (const action of ["accept", "decline"])
    await call(b, path + "/" + action, { slot: 0, entry }, 409);
  await call(c, path + "/join", data, 409);
  assert.equal(
    (await call(c, path + "/join", { ...data, slot: 1 })).slots[1].mine,
    "confirmed",
  );
});

test("one public spare place survives race, withdrawal and cancellation without revealing invite-only details", async (t) => {
  const { device } = workerFixture(t);
  const host = device("host"),
    a = device(),
    b = device("player"),
    observer = device();
  const game = {
    date,
    hour: "09:00",
    duration: 60,
    station: "Test station",
    venue: "Test court",
    court: "A",
    hostName: "Private name",
    meeting: "Private meeting",
    details: "Private detail",
    level: "5",
    format: "singles",
    booked: true,
    open: 1,
    fee: 500,
    visibility: "public",
    requestKey: crypto.randomUUID(),
  };
  const path = "/" + (await call(host, "", game, 201)).id;
  await call(
    host,
    "",
    { ...game, requestKey: crypto.randomUUID(), visibility: "unlisted" },
    201,
  );
  const discover = async () =>
    (await call(observer, "?area=station&format=singles&level=5")).items;
  const list = await discover();
  assert.deepEqual(
    list.map((x) => "/" + x.id),
    [path],
  );
  assert.doesNotMatch(JSON.stringify(list), /Private|roster|requestKey/);
  const responses = await Promise.all(
    [a, b].map((p) => p(path + "/join", { name: "Private player" })),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(await discover(), []);
  assert.equal((await call(observer, path)).roster, undefined);
  assert.deepEqual((await call(observer, "/mine")).items, []);
  const winner = responses[0].status === 200 ? a : b;
  await call(winner, path + "/leave", {});
  assert.equal((await discover())[0].remaining, 1);
  await call(host, path + "/cancel", {});
  assert.deepEqual(await discover(), []);
});

test("league score needs distinct opponent, rejects stale confirmation after dispute", async (t) => {
  const { device } = workerFixture(t, "leagues");
  const a = device(),
    b = device(),
    viewer = device();
  const people = Array.from("ABCDEFGH");
  const { league, invites } = await call(
    a,
    "",
    {
      id: crypto.randomUUID(),
      name: "Test season",
      club: "Test group",
      date,
      people,
      player: "A",
    },
    201,
  );
  const path = "/" + league.id;
  assert.deepEqual((await call(viewer, path)).invites, []);
  await call(b, path + "/join", { token: invites[7] });
  await call(viewer, path + "/join", { token: invites[7] }, 409);
  const fixture = "r1p1",
    score = { fixture, sets: "6-4 6-3" };
  const submit = async (sets) =>
    (await call(a, path + "/score", { fixture, sets })).results[fixture];
  const pending = await submit(score.sets);
  assert.equal(pending.confirmed, false);
  const old = { fixture, version: pending.version };
  await call(a, path + "/confirm", old, 409);
  await call(viewer, path + "/confirm", old, 403);
  await call(b, path + "/dispute", old);
  const correction = await submit("4-6 3-6");
  await call(b, path + "/confirm", old, 409);
  const current = { fixture, version: correction.version };
  await call(b, path + "/confirm", current);
  await call(b, path + "/confirm", current);
  const final = (await call(viewer, path)).results[fixture];
  assert.equal(final.confirmed, true);
  assert.equal(final.winner, "H");
});
