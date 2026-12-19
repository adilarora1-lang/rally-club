import test from "node:test";
import assert from "node:assert/strict";
import { workerFixture } from "../worker-fixture.mjs";

test("one Tokyo date meets a recurring window, duplicate invites and competing replies resolve once, opt-out revokes access", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2099-01-03T23:45:00+09:00"),
  });
  const { device } = workerFixture(t, "profiles");
  const a = device("account-a"),
    b = device("account-b"),
    stranger = device("unlisted"),
    guest = device();
  const date = "2099-01-04",
    weekday = String(new Date(date).getUTCDay());
  const plan = {
    action: "save",
    area: "Yoga",
    preference: "any",
    audience: "all",
    alerts: false,
    tolerance: 1,
    windows: [{ day: date, from: "08:00", until: "11:00" }],
  };
  const call = (p, data) => p("/discovery", data);
  const read = async (p, data) => {
    const r = await call(p, data);
    assert.equal(r.status, 200);
    return r.json();
  };
  const profile = async (p, name, listed, level = "5") =>
    (await (await p("/me", { name, years: 4, listed, level })).json()).profile
      .id;
  await profile(a, "Alpha", true);
  const id = await profile(b, "Bravo", true, "6");
  await profile(stranger, "Private", false);
  assert.equal((await call(stranger, plan)).status, 403);
  assert.equal((await call(guest, plan)).status, 401);
  await read(a, plan);
  const results = async () => (await read(a, { action: "search" })).people;
  assert.deepEqual(await results(), []);
  await read(b, {
    ...plan,
    preference: "singles",
    windows: [{ day: weekday, from: "09:00", until: "12:00" }],
  });
  const matches = await results();
  assert.equal(matches.length, 1);
  const [match] = matches;
  assert.equal(match.id, id);
  assert.equal(match.starts, date + "T09:00");
  assert.equal(match.until, "11:00");
  assert.doesNotMatch(
    JSON.stringify(matches),
    /Private|account-b|windows|12:00|alerts/,
  );
  const invite = {
    action: "invite",
    id,
    starts: match.starts,
    until: match.until,
  };
  const race = async (requests) =>
    assert.deepEqual(
      (await Promise.all(requests)).map((r) => r.status).sort(),
      [200, 409],
    );
  await race([call(a, invite), call(a, invite)]);
  const { inbox } = await read(b);
  assert.equal(inbox.length, 1);
  const accept = { action: "accept", id: inbox[0].id },
    decline = { ...accept, action: "decline" };
  assert.equal((await call(stranger, accept)).status, 403);
  assert.equal((await call(a, decline)).status, 409);
  await race([call(b, accept), call(b, decline)]);
  assert.equal((await call(b, accept)).status, 409);
  await read(b, { action: "off" });
  assert.deepEqual(await results(), []);
  assert.deepEqual((await read(a)).inbox, []);
  assert.equal((await call(a, invite)).status, 409);
  assert.deepEqual(await read(guest), { signedIn: false });
});
