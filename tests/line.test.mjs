import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { workerFixture } from "./worker-fixture.mjs";
import worker from "../dist/server/index.js";
const user = "U" + "a".repeat(32),
  other = "U" + "b".repeat(32);
const url = "https://club.test/api/line/";
const now = Date.parse("2099-01-03T23:45:00+09:00");
async function setup(t, enabled = true) {
  t.mock.timers.enable({ apis: ["Date"], now });
  const env = enabled
    ? {
        LINE_CHANNEL_SECRET: "only-in-test",
        LINE_CHANNEL_ACCESS_TOKEN: "simulated",
        LINE_TICK_SECRET: "test-clock",
        LINE_OFFICIAL_ID: "@example",
      }
    : {};
  const { device, DB } = workerFixture(t, "sessions", env);
  const host = device("host"),
    first = device("first"),
    second = device(),
    third = device("member");
  const pushes = [],
    replies = [],
    responses = [];
  t.mock.method(globalThis, "fetch", async (address, options) => {
    const payload = JSON.parse(options.body);
    if (address.endsWith("/push")) {
      pushes.push({ ...payload, key: options.headers["X-Line-Retry-Key"] });
      const status = responses.shift() ?? 200;
      if (!status) throw Error("offline");
      return new Response("{}", { status });
    }
    replies.push(payload.messages[0].text);
    return new Response("{}");
  });
  const path =
    "/" +
    (
      await (
        await host("", {
          title: "Hidden name",
          date: "2099-01-04",
          venue: "Secret club",
          meeting: "Locker 23",
          hostName: "Private",
          requestKey: crypto.randomUUID(),
          slots: [
            {
              court: "Hidden",
              hour: "10:00",
              duration: 60,
              capacity: 1,
              fee: 500,
              level: "5",
            },
          ],
        })
      ).json()
    ).id;
  const view = async (p) => (await (await p(path)).json()).slots[0];
  for (const [n, p] of [first, second, third].entries())
    assert.equal(
      (await p(path + "/join", { slot: 0, name: "Person " + n })).status,
      200,
    );
  const hook = (event, uid = user, source = "user", valid = true) => {
    const body = JSON.stringify({
      events: event
        ? [
            {
              ...event,
              source: { type: source, userId: uid },
              replyToken: "local",
            },
          ]
        : [],
    });
    const signature = createHmac("sha256", env.LINE_CHANNEL_SECRET || "missing")
      .update(body)
      .digest("base64");
    return worker.fetch(
      new Request(url + "webhook", {
        method: "POST",
        headers: { "x-line-signature": signature },
        body: valid ? body : body + " ",
      }),
      { DB, ...env },
    );
  };
  const msg = (text) => ({ type: "message", message: { type: "text", text } });
  async function start(p, lang = "en") {
    const { entry } = await view(p);
    const res = await p(path + "/line-on", { slot: 0, entry, lang });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(
      data.url,
      "https://line.me/R/oaMessage/%40example/?" +
        encodeURIComponent(data.code),
    );
    return data.code;
  }
  async function connect(p = second, uid = user, lang = "en") {
    assert.equal((await hook(msg(await start(p, lang)), uid)).status, 200);
    assert.equal((await view(p)).lineAlert, "pending");
  }
  const release = () => first(path + "/leave", { slot: 0 });
  const tick = (secret = env.LINE_TICK_SECRET) =>
    worker.fetch(
      new Request(url + "tick", {
        method: "POST",
        headers: { authorization: "Bearer " + secret },
      }),
      { DB, ...env },
    );
  const answer = (i, pass = false, uid = user) =>
    hook(
      {
        type: "postback",
        postback: {
          data: pushes[i].messages[0].template.actions[pass ? 1 : 0].data,
        },
      },
      uid,
    );
  return {
    DB,
    env,
    host,
    first,
    second,
    third,
    path,
    view,
    hook,
    msg,
    start,
    connect,
    release,
    tick,
    answer,
    pushes,
    replies,
    responses,
  };
}
test("LINE disabled by default and a booking still works", async (t) => {
  const { hook, second, view, path, release, pushes } = await setup(t, false);
  assert.equal((await hook(null)).status, 404);
  assert.equal((await view(second)).lineAlert, undefined);
  assert.equal(
    (await second(path + "/line-on", { slot: 0, entry: 2 })).status,
    503,
  );
  await release();
  assert.equal((await view(second)).mine, "offered");
  assert.equal(pushes.length, 0);
});
test("Only a waiting owner can pair. Require signed, direct messages and a fresh single-use code", async (t) => {
  const {
    host,
    first,
    second,
    third,
    view,
    path,
    start,
    hook,
    msg,
    release,
    pushes,
  } = await setup(t);
  assert.equal((await hook(null)).status, 200);
  for (const p of [first, host, third])
    assert.equal(
      (
        await p(path + "/line-on", {
          slot: 0,
          entry: (await view(second)).entry,
        })
      ).status,
      409,
    );
  const code = await start(second);
  assert.equal((await hook(msg(code), user, "user", false)).status, 403);
  await hook(msg(code), user, "group");
  assert.equal((await view(second)).lineAlert, "off");
  t.mock.timers.tick(600001);
  await hook(msg(code));
  assert.equal((await view(second)).lineAlert, "off");
  const active = await start(second);
  await hook(msg(active));
  await hook(msg(active), other);
  assert.equal((await view(second)).lineAlert, "pending");
  assert.doesNotMatch(
    JSON.stringify(await view(host)),
    /lineAlert|recipient|RC /,
  );
  assert.equal((await view(third)).lineAlert, "off");
  await release();
  assert.equal(pushes[0].to, user);
});
test("Closed browser: private push, no shared link, wrong user denied, one acceptance and no replay", async (t) => {
  const {
    connect,
    release,
    answer,
    second,
    third,
    view,
    pushes,
    path,
    DB,
    tick,
  } = await setup(t);
  await connect();
  await release();
  assert.equal(pushes.length, 1);
  const body = JSON.stringify(pushes[0]);
  assert.ok(!body.includes(path.slice(1)));
  assert.doesNotMatch(body, /Secret|Hidden|Private|Locker|Person|https:/);
  assert.match(body, /01\/04 00:15 JST/);
  await answer(0, false, other);
  assert.equal((await view(second)).mine, "offered");
  await answer(0);
  await answer(0, true);
  assert.equal((await view(second)).mine, "confirmed");
  assert.equal((await view(third)).mine, "waiting");
  assert.equal(
    (await DB.prepare("SELECT count(*) n FROM line_waitlist").bind().first()).n,
    0,
  );
  await tick();
  assert.equal(pushes.length, 1);
});
test("LINE pass sends the next person their own localized offer", async (t) => {
  const { connect, release, answer, second, third, view, pushes } =
    await setup(t);
  await connect();
  await connect(third, other, "ja");
  await release();
  await answer(0, true);
  assert.equal(pushes.length, 2);
  assert.equal(pushes[1].to, other);
  assert.match(pushes[1].messages[0].altText, /日本時間/);
  await answer(1, false, other);
  assert.equal((await view(second)).mine, null);
  assert.equal((await view(third)).mine, "confirmed");
});
test("Scheduled expiry with no page open advances the queue, rejects late acceptance and deduplicates concurrent ticks", async (t) => {
  const {
    connect,
    release,
    answer,
    second,
    third,
    view,
    pushes,
    tick,
    env,
    DB,
  } = await setup(t);
  await connect();
  await connect(third, other);
  await release();
  t.mock.timers.tick(1800000);
  assert.equal((await tick("wrong")).status, 403);
  assert.equal(pushes.length, 1);
  await Promise.all([worker.scheduled({}, { ...env, DB }), tick()]);
  assert.equal(pushes.length, 2);
  assert.equal(pushes[1].to, other);
  await answer(0);
  assert.equal((await view(second)).mine, null);
  assert.equal((await view(third)).mine, "offered");
});
test("Transient failure reuses the original LINE retry key. Already-accepted 409 ends retry", async (t) => {
  const { connect, release, second, view, responses, pushes, tick } =
    await setup(t);
  responses.push(0, 409);
  await connect();
  await release();
  assert.equal((await view(second)).mine, "offered");
  assert.equal(pushes.length, 1);
  t.mock.timers.tick(60001);
  await tick();
  assert.equal(pushes.length, 2);
  assert.equal(pushes[0].key, pushes[1].key);
  t.mock.timers.tick(120000);
  await tick();
  assert.equal(pushes.length, 2);
  assert.equal((await view(second)).lineAlert, "sent");
});
for (const reason of [
  "stop",
  "unfollow",
  "line-off",
  "cancel",
  "leave",
  "accept",
]) {
  test("No LINE delivery after " + reason, async (t) => {
    const {
      connect,
      release,
      second,
      host,
      path,
      view,
      hook,
      msg,
      tick,
      pushes,
      responses,
      DB,
    } = await setup(t);
    await connect();
    responses.push(500);
    await release();
    const { entry } = await view(second);
    if (reason === "stop") await hook(msg("STOP"));
    else if (reason === "unfollow") await hook({ type: "unfollow" });
    else if (reason === "cancel") await host(path + "/cancel", {});
    else
      assert.equal(
        (await second(path + "/" + reason, { slot: 0, entry })).status,
        200,
      );
    t.mock.timers.tick(60001);
    await tick();
    assert.equal(pushes.length, 1);
    assert.equal(
      (await DB.prepare("SELECT count(*) n FROM line_waitlist").bind().first())
        .n,
      0,
    );
  });
}

test("A delayed LINE tap cannot skip the next player even if the clock job missed a tick", async (t) => {
  const { connect, release, answer, second, third, view, pushes } =
    await setup(t);
  await connect();
  await connect(third, other);
  await release();
  t.mock.timers.tick(1800001);
  await answer(0);
  assert.equal(pushes.length, 2);
  assert.equal(pushes[1].to, other);
  assert.equal((await view(second)).mine, null);
  assert.equal((await view(third)).mine, "offered");
});
test("A rejected push never forfeits a spot and a cancelled button can no longer act", async (t) => {
  const {
    connect,
    release,
    second,
    view,
    responses,
    pushes,
    tick,
    host,
    path,
    answer,
  } = await setup(t);
  responses.push(401);
  await connect();
  await release();
  assert.equal((await view(second)).lineAlert, "failed");
  t.mock.timers.tick(120000);
  await tick();
  assert.equal(pushes.length, 1);
  assert.equal((await view(second)).mine, "offered");
  await host(path + "/cancel", {});
  await answer(0);
  assert.notEqual((await view(second)).mine, "confirmed");
});
