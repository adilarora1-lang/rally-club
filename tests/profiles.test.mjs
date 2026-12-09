import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import worker from "../dist/server/index.js";

async function profileTestApi() {
  const db = new DatabaseSync(":memory:");
  for (const filename of ["0005_rapid_the_captain.sql", "0006_smiling_princess_powerful.sql"]) {
    db.exec(await readFile(new URL("../drizzle/" + filename, import.meta.url), "utf8"));
  }
  const env = {
    DB: {
      prepare(sql) {
        const st = db.prepare(sql);
        return {
          bind(...args) {
            return {
              run: () => st.run(...args),
              first: () => st.get(...args) ?? null,
              all: () => ({ results: st.all(...args) }),
            };
          },
        };
      },
    },
  };
  const api = (path, user, body) =>
    worker.fetch(
      new Request("https://club.test/api/profiles" + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin: "https://club.test",
          "content-type": "application/json",
          ...(user ? { "oai-authenticated-user-id": user } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
    );
  return { db, api };
}

test("only the signed-in owner can publish their profile and unlisting revokes public reads", async () => {
  const { db, api } = await profileTestApi();
  const player = { name: "QA", years: 4, level: "intermediate", listed: false };
  assert.equal((await api("/me", null, player)).status, 401);
  const first = await (await api("/me", "player-a", player)).json();
  const path = "/" + first.profile.id;
  assert.equal((await api(path)).status, 404);
  assert.equal((await (await api("/me", "player-b")).json()).profile, null);
  await api("/me", "player-a", { ...player, listed: true });
  assert.equal((await (await api("")).json()).items.length, 1);
  assert.deepEqual(await (await api(path)).json(), {
    id: first.profile.id,
    name: "QA",
    years: 4,
    level: "5",
  });
  await api("/me", "player-a", player);
  assert.equal((await api(path)).status, 404);
  assert.deepEqual((await (await api("")).json()).items, []);
  db.close();
});

test("friend requests require mutual consent and only involve the two players", async () => {
  const { db, api } = await profileTestApi();
  const save = async (user, listed) => (await (await api("/me", user, {
    name: user, listed, level: "7", years: 2,
  })).json()).profile.id;
  const a = await save("Alice", false), b = await save("Bob", true);
  await save("Other", true);
  const act = (user, id, action) => api("/friends", user, { id, action });
  const list = async (user) => (await (await api("/friends", user)).json()).items;
  assert.equal((await act(null, b, "request")).status, 401);
  assert.equal((await act("Alice", a, "request")).status, 400);
  assert.equal((await act("Bob", a, "request")).status, 404);
  await act("Alice", b, "request");
  await act("Alice", b, "request");
  await act("Alice", b, "accept");
  const incoming = await list("Bob");
  assert.equal(incoming.length, 1);
  assert.deepEqual(incoming[0], {id: a, name: "Alice", listed: 0, status: "received"});
  assert.equal((await list("Alice"))[0].status, "sent");
  assert.deepEqual(await list("Other"), []);
  await act("Bob", a, "decline");
  assert.deepEqual(await list("Alice"), []);
  await act("Alice", b, "request");
  await act("Alice", b, "cancel");
  assert.deepEqual(await list("Bob"), []);
  await act("Alice", b, "request");
  await act("Bob", a, "accept");
  await act("Alice", b, "cancel");
  assert.equal((await list("Alice"))[0].status, "friends");
  assert.equal((await list("Bob"))[0].status, "friends");
  assert.equal((await api("/" + a)).status, 404);
  await act("Bob", a, "remove");
  assert.deepEqual(await list("Alice"), []);
  assert.deepEqual(await list("Bob"), []);
  db.close();
});
