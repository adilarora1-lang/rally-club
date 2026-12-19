import test from "node:test";
import assert from "node:assert/strict";
import { workerFixture } from "../worker-fixture.mjs";

test("host plays, two public guests race, private queue wins withdrawal before a fresh public listing", async (t) => {
  const { device } = workerFixture(t, "sessions");
  const host = device("owner"),
    privateGuest = device(),
    guests = [device(), device()];
  const session = await host("", {
    title: "Hidden title",
    date: "2099-01-04",
    venue: "Test park",
    meeting: "Hidden instructions",
    hostName: "Hidden host",
    requestKey: crypto.randomUUID(),
    booked: true,
    slots: [
      {
        court: "A",
        hour: "09:00",
        duration: 60,
        capacity: 2,
        fee: 500,
        level: "5",
        format: "singles",
        reserveSelf: true,
      },
    ],
  });
  assert.equal(session.status, 201);
  const { id } = await session.json(),
    path = "/" + id;
  const publish = (p) => p(path + "/publish", { slot: 0, confirmed: true });
  const list = async () => {
    const r = await guests[0]("/spares?level=5");
    assert.equal(r.status, 200);
    return (await r.json()).items;
  };
  const privateFields = (value) => {
    const json = JSON.stringify(value);
    assert.ok(!json.includes(id));
    assert.doesNotMatch(
      json,
      /Hidden|roster|hostName|requestKey|meeting|sessionId/,
    );
  };
  assert.equal((await publish(privateGuest)).status, 403);
  assert.deepEqual(await list(), []);
  assert.equal((await publish(host)).status, 200);
  const items = await list();
  assert.equal(items.length, 1);
  privateFields(items);
  const { token } = items[0];
  assert.ok(token);
  const url = "/spares/" + token;
  const join = (p) => p(url + "/join", { name: "Public guest" });
  const results = await Promise.all(guests.map(join));
  const codes = results.map((r) => r.status);
  assert.deepEqual([...codes].sort(), [200, 409]);
  const winner = guests[codes.indexOf(200)],
    other = guests[codes.indexOf(409)];
  const mine = async (p) =>
    (await (await p("/mine", undefined, "games")).json()).items;
  const bookings = await mine(winner);
  assert.equal(bookings.length, 1);
  assert.equal(bookings[0].spare, true);
  privateFields(bookings);
  assert.deepEqual(await mine(other), []);
  assert.equal(
    (await privateGuest(path + "/join", { name: "Hidden player", slot: 0 }))
      .status,
    200,
  );
  const slot = async () => (await (await privateGuest(path)).json()).slots[0];
  assert.equal((await slot()).position, 1);
  assert.equal((await winner(url + "/leave", {})).status, 200);
  const offer = await slot();
  assert.equal(offer.mine, "offered");
  assert.equal((await publish(host)).status, 409);
  assert.deepEqual(await list(), []);
  assert.equal(
    (await privateGuest(path + "/decline", { slot: 0, entry: offer.entry }))
      .status,
    200,
  );
  assert.equal((await publish(host)).status, 200);
  const [fresh] = await list();
  assert.notEqual(fresh.token, token);
  assert.equal((await join(other)).status, 409);
  assert.equal(
    (await host(path + "/revoke", { slot: 0, token: fresh.token })).status,
    200,
  );
  assert.deepEqual(await list(), []);
  assert.equal(
    (await other("/spares/" + fresh.token + "/join", { name: "Late" })).status,
    409,
  );
});
