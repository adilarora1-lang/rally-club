// Run explicitly against the built Worker. Each test starts with a migrated, empty database.
import test from "node:test";
import assert from "node:assert/strict";
import { workerFixture } from "../worker-fixture.mjs";

const slot = {
  court: "TBD",
  hour: "16:00",
  duration: 60,
  capacity: 4,
  level: "5",
  fee: 0,
  format: "doubles",
};
function draft(fields = {}, overrides = {}) {
  return {
    title: "Test game",
    hostName: "Test host",
    date: "2099-01-04",
    venue: "Yoga",
    station: "Yoga",
    booked: false,
    requestKey: crypto.randomUUID(),
    slots: [{ ...slot, ...overrides }],
    ...fields,
  };
}
async function json(request, status = 200, error) {
  const r = await request;
  const body = await r.json();
  assert.equal(
    r.status,
    status,
    "expected HTTP " +
      status +
      ", got " +
      r.status +
      " (" +
      (body.error || "success") +
      ")",
  );
  if (error) assert.equal(body.error, error);
  return body;
}
async function create(host, fields, overrides) {
  const { id } = await json(host("", draft(fields, overrides)), 201);
  assert.ok(id);
  return "/" + id;
}
const join = (p, path, name = "Hidden player") =>
  p(path + "/join", { slot: 0, name });
const view = async (p, path) => (await json(p(path))).slots[0];
const mine = async (p) => (await json(p("/mine", undefined, "games"))).items;

test("HOST-01 one court counts the host and two filled places once, including retries and FIFO release", async (t) => {
  const { device } = workerFixture(t, "sessions"),
    host = device("host"),
    a = device(),
    b = device(),
    c = device();
  const data = draft({}, { reserved: 2, reserveSelf: true });
  const { id } = await json(host("", data), 201),
    path = "/" + id;
  assert.equal((await json(host("", data), 201)).id, id);
  assert.equal((await view(host, path)).mine, "confirmed");
  assert.equal((await view(a, path)).open, 1);
  assert.equal((await json(join(a, path))).slots[0].mine, "confirmed");
  assert.equal((await json(join(b, path))).slots[0].position, 1);
  assert.equal((await json(join(c, path))).slots[0].position, 2);
  await json(a(path + "/leave", { slot: 0 }));
  const offer = await view(b, path);
  assert.equal(offer.mine, "offered");
  assert.equal((await view(c, path)).position, 1);
  assert.equal(
    (await json(b(path + "/accept", { slot: 0, entry: offer.entry }))).slots[0]
      .mine,
    "confirmed",
  );
  assert.equal((await view(a, path)).open, 0);
  assert.equal((await view(c, path)).roster, undefined);
});

test("HOST-02 waitlist off rejects the next guest, then permits a fresh join after withdrawal", async (t) => {
  const { device } = workerFixture(t, "sessions"),
    host = device(),
    a = device(),
    b = device();
  const path = await create(host, { waitlist: false }, { capacity: 1 });
  await json(join(a, path));
  await json(join(b, path), 409, "full");
  assert.deepEqual(await mine(b), []);
  assert.equal((await view(host, path)).waiting, 0);
  await json(a(path + "/leave", { slot: 0 }));
  assert.equal((await json(join(b, path))).slots[0].mine, "confirmed");
});

for (const [name, fields, overrides] of [
  ["negative count", {}, { reserved: -1 }],
  ["noninteger", {}, { reserved: 0.5 }],
  ["over capacity with host", {}, { reserved: 4, reserveSelf: true }],
  ["demo audience", { visibility: "demo" }, {}],
  ["string for waitlist", { waitlist: "false" }, {}],
])
  test("HOST-03 reject " + name + " without writing a booking", async (t) => {
    const host = workerFixture(t, "sessions").device("host");
    await json(host("", draft(fields, overrides)), 400);
    assert.deepEqual(await mine(host), []);
  });

test("HOST-04 only host may update TBD courts, preserving status, times, capacity and queue across devices", async (t) => {
  const { device } = workerFixture(t, "sessions"),
    host = device("host"),
    otherHost = device("host"),
    player = device("a"),
    next = device();
  const path = await create(host, {
    slots: [
      { ...slot, capacity: 1 },
      { ...slot, hour: "17:00" },
    ],
  });
  await json(join(player, path));
  await json(join(next, path));
  const change = {
    venue: "New park",
    booked: true,
    courts: ["Court A", "Court B"],
  };
  await json(next(path + "/location", change), 403);
  await json(host(path + "/location", { ...change, courts: ["A"] }), 400);
  assert.equal((await json(host(path))).venue, "Yoga");
  const updated = await json(otherHost(path + "/location", change));
  assert.equal(updated.id, path.slice(1));
  assert.equal(updated.booked, true);
  assert.deepEqual(
    updated.slots.map((s) => [s.court, s.hour, s.capacity]),
    [
      ["Court A", "16:00", 1],
      ["Court B", "17:00", 4],
    ],
  );
  const reread = await json(next(path));
  assert.equal(reread.venue, "New park");
  assert.equal(reread.slots[0].position, 1);
  assert.equal(reread.slots[0].roster, undefined);
  const [game] = await mine(device("a"));
  assert.equal(game.venue, "New park");
  assert.equal(game.slots[0].court, "Court A");
  assert.equal(game.slots[0].mine, "confirmed");
  await json(player(path + "/leave", { slot: 0 }));
  assert.equal((await view(next, path)).mine, "offered");
});

test("PRIV-01 unlisted by default, public choice retained, public session omits roster and attached link-only footage", async (t) => {
  const { device, DB } = workerFixture(t, "sessions"),
    host = device("host"),
    guest = device(),
    stranger = device();
  const priv = await create(host, { meeting: "Hidden instructions" });
  const pub = await create(host, {
    visibility: "public",
    meeting: "Main gate",
  });
  await json(join(guest, pub));
  // Metadata-only fixture emulates an existing attachment. No actual media or storage calls.
  const video = crypto.randomUUID();
  DB.prepare(
    "INSERT INTO videos(id,owner,title,duration,mime,bytes,audience,created,session_id) VALUES(?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      video,
      "synthetic",
      "Hidden clip",
      5,
      "video/webm",
      1,
      "unlisted",
      Date.now(),
      pub.slice(1),
    )
    .run();
  const publicView = await json(stranger(pub));
  assert.equal(publicView.visibility, "public");
  assert.equal((await json(host(priv))).visibility, "unlisted");
  assert.equal(publicView.meeting, "Main gate");
  assert.equal(publicView.slots[0].roster, undefined);
  for (const data of [publicView, await json(guest(pub)), await mine(guest)]) {
    const text = JSON.stringify(data);
    assert.ok(!text.includes(video));
    assert.doesNotMatch(text, /Hidden (clip|instructions)|requestKey/);
  }
  assert.ok(!JSON.stringify(publicView).includes("Hidden player"));
  assert.equal((await view(host, pub)).roster[0].name, "Hidden player");
  assert.deepEqual(await mine(stranger), []);
});

async function event(device, kind, hour) {
  const host = device(crypto.randomUUID());
  if (kind === "sessions") return create(host, {}, { hour });
  const data = { ...draft(), ...slot, hour, visibility: "unlisted", open: 2 };
  delete data.slots;
  const { id } = await json(host("", data, "games"), 201);
  return "/" + id;
}
function book(p, kind, path) {
  return p(
    path + "/join",
    kind === "games"
      ? { name: "Test player" }
      : { slot: 0, name: "Test player" },
    kind,
  );
}
for (const first of ["sessions", "games"])
  for (const second of ["sessions", "games"])
    for (const signed of [true, false])
      test(
        "TIME-01 " +
          first +
          " to " +
          second +
          " " +
          (signed ? "account across devices" : "guest in same browser") +
          " rejects partial overlap but allows adjacent play and rebooking",
        async (t) => {
          const { device } = workerFixture(t, "sessions"),
            p = signed ? device("player") : device(),
            again = signed ? device("player") : p;
          const one = await event(device, first, "16:00"),
            two = await event(device, second, "16:30"),
            adjacent = await event(device, second, "17:00");
          await json(book(p, first, one));
          await json(book(again, second, two), 409, "schedule_conflict");
          assert.deepEqual(
            (await mine(p)).map((g) => g.id),
            [one.slice(1)],
          );
          await json(book(again, second, adjacent));
          assert.equal((await mine(p)).length, 2);
          await json(
            again(
              adjacent + "/leave",
              second === "games" ? {} : { slot: 0 },
              second,
            ),
          );
          await json(
            p(one + "/leave", first === "games" ? {} : { slot: 0 }, first),
          );
          await json(book(again, second, two));
          assert.deepEqual(
            (await mine(p)).map((g) => g.id),
            [two.slice(1)],
          );
        },
      );

test("TIME-02 simultaneous requests from two devices cannot confirm overlapping courts", async (t) => {
  const { device } = workerFixture(t, "sessions");
  const paths = await Promise.all(
    ["16:00", "16:30"].map((hour) => event(device, "sessions", hour)),
  );
  const responses = await Promise.all(
    paths.map((path) => join(device("player"), path)),
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    (await responses.find((r) => r.status === 409).json()).error,
    "schedule_conflict",
  );
  assert.equal((await mine(device("player"))).length, 1);
});

test("TIME-03 a public spare cannot bypass another confirmed session, private data stays hidden", async (t) => {
  const { device } = workerFixture(t, "sessions"),
    host = device("host"),
    p = device("player");
  const privatePath = await create(
    host,
    { meeting: "Hidden instructions", title: "Hidden title" },
    { capacity: 1 },
  );
  await json(host(privatePath + "/publish", { slot: 0, confirmed: true }));
  const { items } = await json(p("/spares"));
  assert.equal(items.length, 1);
  const [{ token }] = items;
  assert.ok(token && !JSON.stringify(items).includes(privatePath.slice(1)));
  assert.doesNotMatch(JSON.stringify(items), /Hidden|roster|meeting/);
  const booked = await event(device, "sessions", "16:30");
  await json(join(p, booked));
  await json(
    p("/spares/" + token + "/join", { name: "Test player" }),
    409,
    "schedule_conflict",
  );
  assert.equal((await view(host, privatePath)).open, 1);
  assert.equal((await mine(p)).length, 1);
});

test("TIME-04 adjacent legacy and session blocks allow the same player, cancellation frees the old interval", async (t) => {
  const { device } = workerFixture(t, "sessions"),
    host = device("owner"),
    p = device("player");
  const one = await create(host),
    two = await event(device, "games", "17:00");
  await json(join(p, one));
  await json(book(p, "games", two));
  assert.equal((await mine(p)).length, 2);
  await json(host(one + "/cancel", {}));
  const replacement = await event(device, "sessions", "16:00");
  assert.equal((await json(join(p, replacement))).slots[0].mine, "confirmed");
});

test("PRIV-02 a private session cannot be found by id, station, note, title or roster in discovery", async (t) => {
  const { device } = workerFixture(t, "sessions"),
    host = device("host"),
    outsider = device();
  const path = await create(host, {
    title: "Hidden title",
    meeting: "Hidden note",
    station: "Hidden station",
    venue: "Hidden venue",
  });
  await json(join(device(), path));
  const { id } = await json(
    host(
      "",
      {
        station: "Visible",
        hostName: "Visible host",
        visibility: "public",
        date: "2099-01-04",
        hour: "19:00",
        duration: 60,
        open: 2,
        booked: false,
        format: "doubles",
        level: "5",
        fee: 0,
        requestKey: crypto.randomUUID(),
      },
      "games",
    ),
    201,
  );
  for (const query of ["", "?preview=1"]) {
    const feed = await json(outsider(query, undefined, "games"));
    assert.ok(feed.items.some((g) => g.id === id));
    assert.ok(!JSON.stringify(feed).includes(path.slice(1)));
    assert.doesNotMatch(JSON.stringify(feed), /Hidden|roster|requestKey/);
  }
  assert.deepEqual((await json(outsider("/spares"))).items, []);
  assert.deepEqual(await mine(outsider), []);
});

test("FIND-01 equivalent station and ward searches find a Japanese public game, never its private twin", async (t) => {
  const { device } = workerFixture(t),
    host = device("host"),
    p = device();
  // Yoga station, Setagaya municipal court. The display names are intentionally Japanese.
  const post = async (visibility) =>
    (
      await json(
        host("", {
          station: "用賀",
          venue: "世田谷区立テニスコート",
          date: "2099-01-04",
          hour: "19:00",
          format: "doubles",
          duration: 60,
          fee: 0,
          open: 1,
          booked: true,
          hostName: "Hidden organizer",
          level: "5",
          visibility,
          requestKey: crypto.randomUUID(),
        }),
        201,
      )
    ).id;
  const publicId = await post("public"),
    privateId = await post("unlisted");
  const misses = [];
  for (const area of [
    "用賀",
    "用賀駅",
    "Yoga",
    "Yoga Station",
    "世田谷",
    "Setagaya",
  ]) {
    const feed = await json(
      p("?" + new URLSearchParams({ area, format: "doubles" })),
    );
    assert.ok(!JSON.stringify(feed).includes(privateId));
    assert.doesNotMatch(
      JSON.stringify(feed),
      /Hidden organizer|roster|requestKey/,
    );
    if (feed.items.length !== 1 || feed.items[0].id !== publicId)
      misses.push(area);
  }
  assert.deepEqual(
    misses,
    [],
    "Missed equivalent queries: " + misses.join(", "),
  );
});

test("PRIV-03 public slot feed excludes private spares and adjacent private slots even after a location change", async (t) => {
  const { device } = workerFixture(t, "sessions"),
    owner = device("host"),
    viewer = device();
  const priv = await create(owner, {
    meeting: "Hidden gate",
    venue: "Hidden venue",
    slots: [
      { ...slot, court: "A" },
      { ...slot, court: "Hidden court", hour: "17:00" },
    ],
  });
  await json(owner(priv + "/publish", { slot: 0, confirmed: true }));
  const pub = await create(owner, {
    visibility: "public",
    meeting: "Visible on invitation only",
    slots: [
      { ...slot, hour: "17:00", court: "Y", reserved: 1 },
      { ...slot, hour: "15:00", court: "X", reserveSelf: true, reserved: 1 },
    ],
  });
  const list = async () => {
    const rows = (await json(viewer("/public"))).items;
    const text = JSON.stringify(rows);
    assert.ok(!text.includes(priv.slice(1)));
    assert.doesNotMatch(
      text,
      /Hidden|Visible on invitation only|roster|meeting|hostName|requestKey|token/,
    );
    return rows;
  };
  assert.deepEqual(
    (await list()).map((x) => [x.id, x.hour, x.remaining]),
    [
      [pub.slice(1), "15:00", 2],
      [pub.slice(1), "17:00", 3],
    ],
  );
  await json(
    owner(pub + "/location", {
      venue: "New park",
      booked: true,
      courts: ["Y2", "X2"],
    }),
  );
  assert.deepEqual(
    (await list()).map((x) => x.court),
    ["X2", "Y2"],
  );
  await json(owner(pub + "/cancel", {}));
  assert.deepEqual(await list(), []);
  const spare = (await json(viewer("/spares"))).items;
  assert.equal(spare.length, 1);
  assert.ok(!JSON.stringify(spare).includes(priv.slice(1)));
  assert.doesNotMatch(JSON.stringify(spare), /Hidden gate|Hidden court/);
});

test("TIME-05 a guest booking crossing Tokyo midnight blocks a later signed-in legacy RSVP from the same browser", async (t) => {
  const { device } = workerFixture(t, "sessions"),
    cookie = crypto.randomUUID(),
    guest = device(null, cookie),
    linked = device("player", cookie);
  const late = await create(
    device("host"),
    { date: "2099-01-03" },
    { hour: "23:45", duration: 60 },
  );
  const early = await event(device, "games", "00:30");
  await json(join(guest, late));
  await json(book(linked, "games", early), 409, "schedule_conflict");
  assert.equal((await view(guest, late)).mine, "confirmed");
  await json(linked(late + "/claim", { slot: 0 }));
  assert.equal((await view(guest, late)).mine, null);
  await json(book(device("player"), "games", early), 409, "schedule_conflict");
});
