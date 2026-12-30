import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import worker from "../dist/server/index.js";

function videoFixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const dir = new URL("../drizzle/", import.meta.url);
  for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort())
    db.exec(readFileSync(new URL(file, dir), "utf8"));
  const DB = {
    prepare(sql) {
      const query = db.prepare(sql);
      return { bind: (...args) => ({
        first: () => query.get(...args),
        all: () => ({ results: query.all(...args) }),
        run: () => ({ meta: query.run(...args) }),
      }) };
    },
  };
  const files = new Map();
  const BUCKET = {
    put: (key, data) => files.set(key, data),
    head: key => files.has(key) && { size: files.get(key).length },
    get: key => files.has(key) && { body: files.get(key) },
    delete: key => files.delete(key),
  };
  const client = (account, cookie = crypto.randomUUID()) => async (path, body, expected = 200) => {
    const origin = "https://club.test";
    const media = body instanceof Uint8Array;
    const response = await worker.fetch(new Request(origin + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        origin, cookie: "rally_guest=" + cookie,
        ...(account ? { "oai-authenticated-user-id": account } : {}),
        "content-type": media ? "video/webm" : "application/json",
        ...(media ? { "content-length": String(body.length) } : {}),
      },
      body: media ? body : JSON.stringify(body),
    }), { DB, BUCKET });
    assert.equal(response.status, expected, path);
    return response.json();
  };
  return client;
}
const bytes = new Uint8Array([26, 69, 223, 163, 0, 0, 0, 0]);
const draft = { title: "Practice", mime: "video/webm", bytes: bytes.length, duration: 5 };
const publish = { tags: [], consent: true, audience: "unlisted" };

test("RC-02 account ownership survives cookie changes and denies another user on the same browser", async t => {
  const client = videoFixture(t);
  const cookie = crypto.randomUUID();
  const owner = client("A", cookie), second = client("A");
  const signedOut = client(null, cookie), other = client("B", cookie);
  const { library } = await owner("profiles/me");
  assert.ok(library);
  assert.equal((await second("profiles/me")).library, library);
  assert.notEqual((await other("profiles/me")).library, library);
  const clip = await owner("videos", { ...draft, library }, 201);
  const path = "videos/" + clip.id;
  assert.equal(clip.recovery, null);
  await signedOut(path + "/media", bytes, 404);
  await other(path + "/media", bytes, 404);
  await second(path + "/media", bytes);
  await owner(path + "/publish", publish);
  assert.equal((await second(path)).isOwner, true);
  assert.deepEqual((await second("videos/mine")).items.map(v => v.id), [clip.id]);
  for (const stranger of [signedOut, other]) {
    await stranger("videos", { ...draft, library }, 403);
    assert.equal((await stranger(path)).isOwner, false);
    assert.deepEqual((await stranger("videos/mine")).items, []);
    await stranger(path + "/publish", { ...publish, audience: "public" }, 403);
    await stranger(path + "/remove", { key: crypto.randomUUID() }, 403);
  }
  assert.deepEqual((await other("videos")).items, []);
  await second(path + "/remove", {});
  await owner(path, undefined, 404);
  await other(path + "/media", undefined, 404);
});

test("RC-01 guest can recover original shares from the browser and revoke by private link elsewhere", async t => {
  const client = videoFixture(t);
  const cookie = crypto.randomUUID();
  const guest = client(null, cookie), reopened = client(null, cookie), viewer = client(null);
  const { id, recovery } = await guest("videos", draft, 201);
  assert.ok(recovery);
  const path = "videos/" + id;
  await guest(path + "/media", bytes);
  await guest(path + "/publish", { ...publish, audience: "public" },403);
  await guest(path + "/publish", { ...publish, audience: "public", solo:true });
  assert.deepEqual((await reopened("videos/mine")).items.map(v => v.id), [id]);
  assert.deepEqual((await client("B", cookie)("videos/mine")).items, []);
  await client("B", cookie)(path + "/publish", publish, 403);
  await reopened(path + "/publish", publish);
  assert.deepEqual((await viewer("videos")).items, []);
  assert.deepEqual((await reopened("videos/mine")).items.map(v => v.id), [id]);
  await viewer(path + "/remove", {}, 403);
  await viewer(path + "/remove", { key: recovery });
  await viewer(path, undefined, 404);
  await viewer(path + "/media", undefined, 404);
  assert.deepEqual((await reopened("videos/mine")).items, []);
});
