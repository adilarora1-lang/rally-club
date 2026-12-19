// Integration contract for the 30-minute offer feature. Run explicitly after
// building the combined Worker. The v20 baseline has no timed rollover.
import test from "node:test";
import assert from "node:assert/strict";
import { workerFixture } from "../worker-fixture.mjs";

const release = Date.parse("2099-01-03T23:45:00+09:00");
const deadline = release + 30 * 60 * 1000;

async function queue(t) {
  t.mock.timers.enable({ apis: ["Date"], now: release });
  const { device } = workerFixture(t, "sessions");
  const host = device("host"),
    first = device(),
    next = device(),
    last = device("member"),
    newcomer = device();
  const created = await host("", {
    title: "Midnight rollover",
    date: "2099-01-04",
    venue: "Test park",
    hostName: "Local",
    requestKey: crypto.randomUUID(),
    slots: [
      {
        court: "A",
        hour: "09:00",
        duration: 60,
        capacity: 1,
        level: "5",
        fee: 500,
      },
    ],
  });
  assert.equal(created.status, 201);
  const path = "/" + (await created.json()).id;
  const view = async (p) => {
    const r = await p(path);
    assert.equal(r.status, 200);
    return (await r.json()).slots[0];
  };
  const join = (p, name) => p(path + "/join", { slot: 0, name });
  for (const [i, p] of [first, next, last].entries())
    assert.equal((await join(p, "Player " + i)).status, 200);
  assert.equal((await view(next)).position, 1);
  assert.equal((await view(last)).position, 2);
  assert.equal((await first(path + "/leave", { slot: 0 })).status, 200);
  const offered = await view(next);
  assert.equal(offered.mine, "offered");
  const respond = (p, entry, action = "accept") =>
    p(path + "/" + action, { slot: 0, entry });
  return { next, last, newcomer, join, respond, view, offered };
}

test("first guest can accept just before 30 minutes, confirmation survives deadline", async (t) => {
  const { next, last, respond, view, offered } = await queue(t);
  t.mock.timers.setTime(deadline - 1);
  assert.equal((await respond(next, offered.entry)).status, 200);
  t.mock.timers.setTime(deadline);
  assert.equal((await view(next)).mine, "confirmed");
  assert.equal((await view(last)).mine, "waiting");
});

test("after Tokyo midnight the Worker rejects the expired response without an intervening poll", async (t) => {
  const { next, last, respond, view, offered } = await queue(t);
  t.mock.timers.setTime(deadline);
  assert.equal(
    (await respond(next, offered.entry)).status,
    409,
    "expired guest accepted at the deadline",
  );
  assert.equal((await respond(next, offered.entry, "decline")).status, 409);
  const current = await view(last);
  assert.equal(current.mine, "offered");
  assert.equal((await respond(last, current.entry)).status, 200);
  assert.equal((await view(last)).mine, "confirmed");
});

test("simultaneous refresh and late join cannot steal or duplicate the rollover", async (t) => {
  const { next, last, newcomer, join, view } = await queue(t);
  t.mock.timers.setTime(deadline + 1);
  const [a, b, late] = await Promise.all([
    view(last),
    view(last),
    join(newcomer, "Late"),
  ]);
  assert.equal(late.status, 200);
  assert.equal(a.mine, "offered");
  assert.equal(b.mine, "offered");
  assert.equal(a.entry, b.entry);
  assert.notEqual((await view(next)).mine, "offered");
  const tail = await view(newcomer);
  assert.equal(tail.mine, "waiting");
  assert.equal(tail.position, 1);
  assert.equal(tail.open, 0);
});
