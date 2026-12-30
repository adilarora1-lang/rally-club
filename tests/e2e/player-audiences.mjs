// These cases depend on the new routes. Run separately from the released baseline.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fixture, visible, layout, submit } from "./helpers.mjs";

async function network(options) {
  const f = fixture(options);
  const people = await Promise.all(
    ["Alex", "Bo", "Cam"].map(async (name) => {
      const p = await f.page(crypto.randomUUID());
      const save = async (listed) =>
        (await f.api(p, "profiles/me", { name, listed, level: "5", years: 3 }))
          .profile.id;
      return { p, id: await save(true), name, save };
    }),
  );
  const [a, b, c] = people;
  const friendship = (from, to, action) =>
    f.api(from.p, "profiles/friends", { action, id: to.id });
  await friendship(a, b, "request");
  await friendship(b, a, "accept");
  return { ...f, a, b, c, friendship, guest: await f.page() };
}

export async function privateGoal(options) {
  const { page, go, signIn, check } = fixture(options);
  const a = crypto.randomUUID(),
    b = crypto.randomUUID(),
    p = await page(a);
  const cue = "Keep the toss steady",
    other = "Keep the elbow relaxed";
  const writes = [];
  p.on("request", (r) => {
    if (r.method() === "POST") writes.push(new URL(r.url()).pathname);
  });
  const field = "#im-goal [name=cue]";
  await go(p, "improve", "main");
  assert.ok(await p.locator("#im-workspace").count(), "Improve route missing");
  await visible(p, field);
  assert.equal(await p.inputValue(field), "");
  const save = async (text) => {
    await p.fill(field, text);
    await p.click("#im-goal button:not([data-clear])");
    await p
      .locator("#im-workspace .focusNote")
      .filter({ hasText: text })
      .waitFor({ state: "visible" });
  };
  const switchTo = async (who, expected) => {
    await signIn(p, who);
    await go(
      p,
      "account",
      who ? "#player-settings" : '#player-content a[href^="/signin"]',
    );
    await go(p, "improve", field);
    assert.equal(await p.inputValue(field), expected);
  };
  await save(cue);
  await p.reload();
  await visible(p, field);
  assert.equal(await p.inputValue(field), cue);
  await switchTo(undefined, "");
  await switchTo(b, "");
  await save(other);
  await switchTo(a, cue);
  await p.click("#im-goal [data-clear]");
  await p.reload();
  await visible(p, field);
  assert.equal(await p.inputValue(field), "");
  await switchTo(b, other);
  assert.deepEqual(writes, []);
  await p.click("#im-workspace [data-a=practice]");
  await visible(p, "#uploadform");
  await layout(p, options.lang);
  check();
}

export async function teamBoundary(options) {
  const { a, b, c, guest, api, go, check } = await network(options);
  const call = (person, action, fields = {}, status = 200) =>
    api(
      person.p,
      "profiles/social",
      { actor: person.id, action, ...fields },
      status,
    );
  const teams = async (person) =>
    (await api(person.p, "profiles/social?view=teams")).teams;
  const { id } = await call(a, "create", { name: "Weekend doubles" });
  const post = async (who, text) =>
    call(who, "publish", {
      name: who.name,
      audience: "team",
      team: id,
      content: { text },
      confirm: true,
    });
  const feed = async (p) =>
    (await api(p, "profiles/social?view=team&team=" + id)).items;
  await call(a, "invite", { id, player: b.id });
  const { id: note } = await post(a, "Private court rotation");
  const [pending] = await teams(b);
  assert.equal(pending.accepted, 0);
  assert.deepEqual(pending.members, []);
  for (const p of [b.p, c.p, guest]) assert.deepEqual(await feed(p), []);
  await call(c, "accept", { id }, 409);
  await go(b.p, "share?view=teams", "#social");
  const accept = '[data-social=accept][data-id="' + id + '"]';
  await visible(b.p, accept);
  assert.ok(
    !(await b.p.locator("#social").innerText()).includes(
      "Private court rotation",
    ),
  );
  await submit(b.p, accept, "/profiles/social");
  const link = 'a[href="#share?view=team&team=' + id + '"]';
  await b.p.click(link);
  await visible(b.p, '[data-post="' + note + '"]');
  await layout(b.p, options.lang);
  assert.equal((await feed(b.p))[0].id, note);
  await call(b, "react", { id: note, kind: "clap" });
  assert.equal((await feed(a.p))[0].clap, 1);
  const { id: reply } = await post(b, "I can play after lunch");
  await call(c, "remove", { id, player: b.id }, 409);
  await call(a, "remove", { id, player: b.id });
  assert.deepEqual(await feed(b.p), []);
  assert.deepEqual(await teams(b), []);
  await call(b, "react", { id: note, kind: "fire" }, 409);
  assert.ok(!(await feed(a.p)).some((p) => p.id === reply));
  for (const path of [
    "profiles/social",
    "profiles/social?view=author&author=" + a.id,
  ]) {
    const data = JSON.stringify(await api(guest, path));
    assert.ok(!data.includes(note) && !data.includes(id));
  }
  await go(a.p, "share", '#social a[href="#share?view=teams"]');
  await layout(a.p, options.lang);
  await call(a, "disband", { id });
  assert.deepEqual(await teams(a), []);
  check();
}

async function uploadSample(a, api, options) {
  const data = await readFile(
    new URL("../../dist/assets/point-0.webm", import.meta.url),
  );
  const { id } = await api(
    a.p,
    "videos",
    {
      bytes: data.length,
      duration: 4,
      mime: "video/webm",
      title: "Synthetic point",
    },
    201,
  );
  const path = "videos/" + id;
  const media = options.origin + "/api/" + path + "/media";
  const upload = await a.p.context().request.post(media, {
    headers: { origin: options.origin, "content-type": "video/webm" },
    data,
    maxRedirects: 0,
  });
  assert.equal(upload.status(), 200);
  return { id, path, media, data };
}
export async function friendFilm(options) {
  const { a, b, c, guest, api, go, friendship, check } = await network(options);
  const { id, path, media, data } = await uploadSample(a, api, options);
  const share = { audience: "friends", tags: [], consent: true, solo: true };
  await api(a.p, path + "/publish", { ...share, solo: false }, 403);
  await api(a.p, path + "/publish", share);
  const range = async (p, status) => {
    const r = await p.context().request.get(media, {
      headers: { range: "bytes=0-31" },
      maxRedirects: 0,
    });
    assert.equal(r.status(), status);
    if (status === 206) {
      assert.deepEqual(await r.body(), data.subarray(0, 32));
      assert.match(r.headers()["cache-control"], /no-store/);
    }
  };
  const denied = async (p) => {
    await api(p, path, undefined, 404);
    await range(p, 404);
    assert.ok(!(await api(p, "videos/friends")).items.some((v) => v.id === id));
  };
  await denied(guest);
  await denied(c.p);
  await range(b.p, 206);
  assert.ok((await api(b.p, "videos/friends")).items.some((v) => v.id === id));
  assert.ok(!(await api(guest, "videos")).items.some((v) => v.id === id));
  const comment = { at: 1, author: "Bo", body: "Private note" };
  await api(b.p, path + "/comments", comment);
  await api(a.p, path + "/publish", { ...share, audience: "public" }, 409);
  await go(b.p, "watch/" + id, "#video-reply");
  assert.equal((await api(a.p, path)).comments[0].body, comment.body);
  await friendship(a, b, "remove");
  await denied(b.p);
  await api(b.p, path + "/comments", comment, 404);
  await api(a.p, path + "/remove", {});
  await range(a.p, 404);
  check();
}

export async function featuredFilm(options) {
  const { a, guest, api, go, check } = await network(options);
  const { id, path } = await uploadSample(a, api, options);
  const listed = async () =>
    (await api(guest, "videos/featured/" + a.id)).items.map((v) => v.id);
  const feature = path + "/feature";
  const consent = { solo: true, consent: true },
    publish = { ...consent, tags: [], audience: "public" };
  await api(a.p, path + "/publish", { ...publish, audience: "unlisted" });
  await api(a.p, feature, { ...consent, featured: true }, 409);
  await api(a.p, path + "/publish", publish);
  assert.deepEqual(await listed(), []);
  await api(a.p, feature, { featured: true, solo: true }, 403);
  await api(a.p, feature, { featured: true, consent: true, solo: false }, 403);
  assert.deepEqual(await listed(), []);
  await api(a.p, feature, { ...consent, featured: true });
  assert.deepEqual(await listed(), [id]);
  await go(guest, "player/" + a.id, 'a[href="#watch/' + id + '"]');
  await a.save(false);
  await api(guest, "profiles/" + a.id, undefined, 404);
  assert.deepEqual(await listed(), []);
  await a.save(true);
  assert.deepEqual(await listed(), []);
  await api(a.p, path + "/remove", {});
  await api(guest, path, undefined, 404);
  check();
}

export async function stalePreview(options) {
  const { a, b, api, signIn, go, check } = await network(options);
  const p = a.p,
    marker = "Private practice plan";
  await go(p, "share", ".social-compose summary");
  await p.click(".social-compose summary");
  assert.equal(await p.inputValue("#social-draft [name=audience]"), "");
  await p.fill("#social-draft textarea", marker);
  await p.selectOption("#social-draft [name=audience]", "friends");
  await p.click("#social-draft button.primary");
  await visible(p, "[data-social=publish]");
  assert.match(
    await p.locator("#social-preview").innerText(),
    /Private practice plan/,
  );
  const mine = async (person) =>
    (await api(person.p, "profiles/social?view=mine")).items;
  assert.deepEqual(await mine(a), []);
  // A's preview is still open when the active session becomes C. The Worker must
  // check who approved the preview even before a focus event can reload this tab.
  const newAccount = "switch-" + crypto.randomUUID();
  await signIn(p, newAccount);
  await api(p, "profiles/me", {
    name: "Alex",
    listed: true,
    years: 3,
    level: "5",
  });
  await submit(p, "[data-social=publish]", "/profiles/social", 409);
  assert.deepEqual(await mine(a), []);
  assert.ok(
    !JSON.stringify(await api(b.p, "profiles/social?view=friends")).includes(
      marker,
    ),
  );

  await p.reload();
  await visible(p, ".social-compose summary");
  assert.equal(await p.inputValue("#social-draft textarea"), "");
  check();
}
