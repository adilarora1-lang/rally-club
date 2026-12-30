import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";

function improve() {
  const store = new Map();
  const c = vm.createContext({
    document: { addEventListener() {} },
    recordings: { scope: "guest" },
    localStorage: {
      getItem: (k) => store.get(k),
      setItem: (k, v) => store.set(k, v),
    },
    txt: (_, en) => en,
  });
  for (const name of ["player-review", "progress", "improve"])
    vm.runInContext(
      readFileSync(new URL("../dist/" + name + ".js", import.meta.url), "utf8"),
      c,
    );
  return c;
}
const mark = (at, kind, stroke = "forehand") => ({ at, kind, stroke });
const match = (id, changes = {}) => ({
  id,
  kind: "match",
  rallyFormat: "singles",
  fingerprint: id,
  tags: [mark(1, "winner")],
  ...changes,
});

test("only distinct personal outcome tags provide evidence, never opponent, scan or copied highlight tags", () => {
  const c = improve();
  const tags = [
    mark(1, "shot"),
    mark(2, "error"),
    mark(3, "forced"),
    { ...mark(4, "error"), side: "opponent" },
    mark(NaN, "error"),
    mark(-1, "error"),
    mark(2, "error"),
    mark(6, "error"),
    mark(6, "winner"),
  ];
  const r = match("a", { tags, suggestions: [mark(8, "error")] });
  assert.equal(c.improveOutcomes(r).length, 2);
  assert.equal(c.improveInsights(c.improveOutcomes(r), "overview").length, 0);
  assert.equal(c.improveOutcomes({ ...r, kind: "reel" }).length, 0);
  assert.equal(
    c.improveOutcomes(
      match("b", { coach: { mode: "rally" }, tags: [mark(1, "fault")] }),
    ).length,
    0,
  );
});
test("a focused pair uses exact timestamps and never assumes the cause of a miss", () => {
  const c = improve();
  const tags = [
    mark(1.234, "error"),
    mark(2, "error"),
    mark(3, "winner", "backhand"),
    mark(4.5, "winner"),
    mark(5, "winner"),
    mark(6, "fault"),
    mark(7, "fault"),
  ];
  const rows = c.improveInsights(tags, "overview");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].key, "error/forehand");
  assert.deepEqual(
    Array.from(rows[0].pair, (t) => t.at),
    [1.234, 4.5],
  );
  assert.equal(rows[1].key, "winner/forehand");
  assert.equal(c.improveInsights(tags, "strength")[0].kind, "winner");
  assert.equal(c.improveInsights(tags, "backhand").length, 0);
  assert.equal(c.improveInsights(tags, "serve")[0].key, "fault");
  tags.splice(1, 1);
  assert.equal(c.improveInsights(tags, "forehand").length, 1);
});
test("compare earlier uploads only within matching format, focus and session type, deduplicating imports", () => {
  const c = improve();
  const current = match("a");
  const library = [
    match("later"),
    current,
    match("a2", { fingerprint: "a" }),
    match("b", { kind: "practice" }),
    match("c", { rallyFormat: "doubles" }),
    match("d", { coach: { mode: "rally" } }),
    match("e", { tags: [mark(2, "winner", "backhand")] }),
    match("f"),
    match("g", { kind: "reel" }),
  ];
  assert.deepEqual(
    Array.from(
      c.improveComparable(library, current, "forehand"),
      (row) => row.r.id,
    ),
    ["a", "f"],
  );
  assert.equal(c.improveComparable(library, current, "backhand").length, 0);
  assert.equal(c.improveCohort({ kind: "match" }), null);
});
test("one scoped goal retains check marks across focus changes and clears them on goal replacement", () => {
  const c = improve();
  c.savePractice({ cue: "first" });
  c.savePractice({ goalChecks: ["first-match"] });
  c.savePractice({ improveFocus: { "first-match": "serve" } });
  c.recordings.scope = "second";
  assert.equal(c.readPractice().goalChecks, undefined);
  assert.equal(c.readPractice().improveFocus, undefined);
  c.recordings.scope = "guest";
  assert.equal(c.readPractice().goalChecks.length, 1);
  c.savePractice({ cue: "new from profile" });
  assert.equal(c.readPractice().goalChecks.length, 0);
});

test("older Coach and Stats duplicates count once without losing sub-second evidence", () => {
  const c = improve();
  for (const times of [
    [1, 1.25],
    [1.25, 1],
  ]) {
    const r = match("match", { tags: times.map((t) => mark(t, "winner")) });
    const outcomes = c.improveOutcomes(r);
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].at, 1.25);
    assert.equal(c.improveInsights(outcomes, "strength").length, 0);
    r.tags.push(mark(2.42, "winner"));
    assert.deepEqual(
      Array.from(
        c.improveInsights(c.improveOutcomes(r), "strength")[0].pair,
        (t) => t.at,
      ),
      [1.25, 2.42],
    );
    for (const mode of ["rally", "serve"]) {
      r.coach = { mode };
      assert.equal(c.improveOutcomes(r).length, 0);
    }
  }
  const conflict = match("mixed", {
    tags: [
      mark(1, "error"),
      mark(1.25, "winner"),
      mark(2, "error"),
      mark(2, "error", "backhand"),
    ],
  });
  assert.equal(c.improveOutcomes(conflict).length, 0);
});
