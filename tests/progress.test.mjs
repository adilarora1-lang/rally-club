import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
function progress() {
  const store = new Map();
  const ctx = vm.createContext({
    document: { addEventListener() {} },
    txt: (_, en) => en,
    state: { practiceCue: "guest cue" },
    recordings: { scope: "guest" },
    localStorage: {
      getItem: (k) => store.get(k) || null,
      setItem: (k, v) => store.set(k, v),
    },
  });
  for (const name of ["player-review", "progress"])
    vm.runInContext(
      readFileSync(new URL("../dist/" + name + ".js", import.meta.url), "utf8"),
      ctx,
    );
  return ctx;
}
test("monthly journal counts logged attendance and decided matches only", () => {
  const c = progress();
  const logs = ["win", "loss", "practice", "other", "win"].map((result, i) => ({
    date: i === 4 ? "2026-11-30" : "2026-12-01",
    result,
    minutes: 90,
  }));
  assert.deepEqual(
    { ...c.journalMonth(logs, "2026-12") },
    { sessions: 4, minutes: 360, wins: 1, played: 2 },
  );
  assert.equal(
    c.readPractice().cue,
    "",
    "An old note without an owner must stay hidden",
  );
  c.recordings.scope = "a";
  assert.equal(c.readPractice().cue, "");
  assert.ok(c.savePractice({ logs, cue: "toss" }));
  c.recordings.scope = "b";
  assert.equal(c.readPractice().logs.length, 0);
  c.recordings.scope = "a";
  assert.equal(c.readPractice().cue, "toss");
});
test("review denominator ignores rally, serve, shot and opponent tags and suggestions", () => {
  const c = progress();
  const tags = c.ownMatchTags({
    tags: [
      { kind: "rally" },
      { kind: "shot" },
      { kind: "serve" },
      { kind: "error", side: "opponent" },
      { kind: "error", stroke: "backhand" },
      { kind: "forced" },
      { kind: "winner" },
    ],
    suggestions: [{ kind: "error" }],
  });
  assert.deepEqual(
    { ...c.reviewSummary(tags) },
    { top: null, endings: 3, errors: 1 },
  );
  tags.push(
    { kind: "error", stroke: "backhand" },
    { kind: "error", stroke: "forehand" },
  );
  assert.equal(c.reviewSummary(tags).top.key, "error/backhand");
  assert.equal(c.taggedMoments(tags, "error/backhand").length, 2);
  assert.equal(c.taggedMoments(tags, "error").length, 3);
  assert.equal(c.taggedMoments(tags, "forced").length, 1);
});
