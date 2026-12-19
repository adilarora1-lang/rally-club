import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

test("an upgrade from the released schema preserves private games, profiles and waitlist order", (t) => {
  const root = new URL("../drizzle/", import.meta.url);
  const read = (file) => readFileSync(new URL(file, root), "utf8");
  const names = readdirSync(root)
    .filter((n) => n.endsWith(".sql"))
    .sort();
  const { entries } = JSON.parse(read("meta/_journal.json"));
  assert.deepEqual(
    names,
    entries.map((e) => e.tag + ".sql"),
  );
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys=ON");
  const now = Date.now();
  const details = {
    date: "2099-01-02",
    title: "Test",
    venue: "Park",
    hostName: "Captain",
    slots: [
      { start: now + 7200000, end: now + 10800000, capacity: 1, court: "A" },
      { start: now + 7200000, end: now + 10800000, capacity: 1, court: "B" },
    ],
  };
  for (const [i, file] of names.entries()) {
    assert.equal(file.slice(0, 4), String(i).padStart(4, "0"));
    if (i === 10) {
      db.exec(`INSERT INTO player_profiles VALUES ('profile','p','Fixture',1,'7',0);
        INSERT INTO games(id,host,request_key,event,starts,capacity,visibility)
          VALUES('g','host','request','{}',1,2,'unlisted');
        INSERT INTO bookings VALUES('g','guest','Fixture');`);
      db.prepare(
        "INSERT INTO court_sessions(id,host,request_key,details) VALUES('s','h','key',?)",
      ).run(JSON.stringify(details));
      const insert = db.prepare(
        "INSERT INTO court_entries(session,slot,player,name,confirmed) VALUES('s',?,?,?,?)",
      );
      for (const [slot, id, confirmed] of [
        [0, "one", 1],
        [0, "queued", 0],
        [1, "held", 0],
        [1, "next", 0],
      ])
        insert.run(slot, id, id, confirmed);
    }
    db.exec("BEGIN");
    for (const sql of read(file).split("--> statement-breakpoint"))
      if (sql.trim()) db.exec(sql);
    db.exec("COMMIT");
  }
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(
    db.prepare("SELECT listed FROM player_profiles").get().listed,
    0,
  );
  assert.equal(
    db
      .prepare(
        "SELECT visibility FROM games JOIN bookings ON bookings.game=games.id",
      )
      .get().visibility,
    "unlisted",
  );
  const rows = db.prepare("SELECT * FROM court_entries ORDER BY seq").all();
  assert.deepEqual(
    rows.map((r) => r.player),
    ["one", "queued", "held", "next"],
  );
  if ("offer_until" in rows[0]) {
    assert.deepEqual(
      rows.map((r) => !!r.offer_until),
      [false, false, true, false],
    );
    assert.ok(
      rows[2].offer_until > now && rows[2].offer_until <= Date.now() + 1800000,
    );
    assert.ok(rows.every((r) => !r.spare_id));
  }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM group_invites").get().n, 0);
});
