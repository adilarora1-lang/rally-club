import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
function progress() {
  const store = new Map();
  const clicks = [];
  const ctx = vm.createContext({
    document: {
      addEventListener(name, fn) {
        if (name === "click") clicks.push(fn);
      },
    },
    clicks,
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

test("use only completed confirmed slots and never treat the organiser as the opponent of a session", () => {
  const c = progress();
  const g = {
    session: true,
    id: "session",
    role: "session",
    date: "2026-12-18",
    venue: "Example",
    hostName: "Organiser",
  };
  const a = {
    mine: "confirmed",
    start: 0,
    end: 3600000,
    hour: "10:00",
    format: "singles",
  };
  const b = { ...a, start: a.end, end: 5400000, hour: "11:00" };
  const waiting = { ...b, mine: "waiting" };
  assert.equal(c.bookingDefaults(g, [a, b], a.end), null);
  assert.equal(c.bookingDefaults({ ...g, cancelled: true }, [a], a.end), null);
  assert.equal(
    c.bookingDefaults({ ...g, role: "host" }, [waiting], b.end),
    null,
  );
  assert.equal(c.bookingDefaults(g, [a, waiting], b.end).minutes, 60);
  assert.deepEqual(
    { ...c.bookingDefaults(g, [a, b], b.end) },
    {
      date: g.date,
      minutes: 90,
      hour: "10:00",
      venue: "Example",
      format: "singles",
      partner: "",
      attachment: "session",
      repeat: "",
    },
  );
  assert.equal(
    c.bookingDefaults({ ...g, role: "host" }, [a], a.end).repeat,
    "session/session",
  );
  assert.equal(
    c.bookingDefaults(g, [{ ...a, guestEntry: true }], a.end).attachment,
    "",
  );
  const spare = c.bookingDefaults({ ...g, spare: true }, [a], a.end);
  assert.equal(spare.attachment, "");
  assert.equal(spare.partner, "");
  assert.equal(spare.repeat, "");
});
test("only the authorised host sees confirmed names for this court", () => {
  const c = progress();
  const data = {
    hostName: "Host",
    slots: [
      { id: 0, roster: [{ name: "Other", status: "confirmed" }] },
      {
        id: 1,
        roster: [
          { name: "Confirmed player", status: "confirmed" },
          { name: "Waiter", status: "waiting" },
        ],
      },
    ],
  };
  assert.equal(c.bookingPeople(data, true, 1), "Host · Host");
  assert.equal(
    c.bookingPeople({ ...data, host: true }, true, 1),
    "Confirmed · Confirmed player",
  );
  const live = { hostName: "Host", roster: ["Player"] };
  assert.equal(c.bookingPeople(live, false), "Host · Host");
  assert.equal(
    c.bookingPeople({ ...live, isHost: true }, false),
    "Players · Player",
  );
});
test("pinning is local and falls back to a personal winner when the tag disappears", () => {
  const c = progress();
  const r = {
    id: "match",
    practiceId: "journal",
    tags: [
      { at: 1, kind: "winner" },
      { at: 5, kind: "error" },
      { at: 7, kind: "winner", side: "opponent" },
    ],
  };
  c.state.uploads = [r];
  assert.equal(c.recordingForLog("journal"), r);
  assert.equal(c.progressClip([r]).best.t.at, 1);
  assert.equal(
    c.progressClip([r], { record: "match", at: 7 }).selected,
    undefined,
  );
  c.savePractice({ pin: { record: "match", at: 5 } });
  assert.equal(c.progressClip([r], c.readPractice().pin).best.t.at, 5);
  r.tags.splice(1, 1);
  assert.equal(c.progressClip([r], c.readPractice().pin).best.t.at, 1);
  c.recordings.scope = "another";
  assert.equal(c.readPractice().pin, undefined);
});

test("a rematch delegates to the unified editor when available and passes only scheduling details", async () => {
  const c = progress();
  let draft;
  c.startRematchDraft = async (entry) => {
    draft = entry;
  };
  const schedule = {
    date: "2026-12-13",
    hour: "08:00",
    format: "singles",
    minutes: 60,
  };
  c.savePractice({
    logs: [
      {
        ...schedule,
        id: "private-link",
        partner: "Other player",
        note: "Private",
        venue: "Private location",
      },
    ],
  });
  const button = {
    dataset: { progress: "rematch", id: "private-link" },
    closest: () => null,
  };
  await c.clicks[0]({ target: { closest: () => button } });
  assert.deepEqual({ ...draft }, schedule);
});
