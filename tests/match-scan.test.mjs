import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// Landmark traces isolate review thresholds from browser codecs and model downloads.
const context = vm.createContext({});
vm.runInContext(
  await readFile(new URL("../dist/match-scan.js", import.meta.url), "utf8"),
  context,
);
const { planMatch, confirmedPattern } = context;
function player(x, y, dx, dy) {
  return { x, y, size: 0.12, hands: [{ dx, dy }, null] };
}
function attempt(time, reply = false) {
  return [-0.7, -0.5, 0.25, 0.55, 0.5].map((dy, i) => ({
    at: time + i * 0.24,
    players: [
      player(0.4, 0.73, 0.7, dy),
      player(0.49, 0.32, reply && i === 4 ? 1.5 : 0.05, 0.4),
    ],
  }));
}
test("two overhead motions at the same end generate a review candidate only with a visible receiver and no observed return", () => {
  const job = {
    type: "serve",
    start: 2,
    firstEnd: 4,
    secondStart: 10,
    end: 12,
  };
  const windows = [attempt(2), attempt(10)];
  assert.equal(confirmedPattern(job, windows, 20)?.kind, "fault");
  assert.equal(
    confirmedPattern(job, [attempt(2), attempt(10, true)], 20),
    null,
  );
  assert.equal(
    confirmedPattern(
      job,
      windows.map((frames) =>
        frames.map((f) => ({ ...f, players: f.players.slice(0, 1) })),
      ),
      20,
    ),
    null,
  );
  const otherEnd = attempt(10).map((f) => ({
    ...f,
    players: f.players.map((p) => ({ ...p, x: p.x + 0.22 })),
  }));
  assert.equal(confirmedPattern(job, [windows[0], otherEnd], 20), null);
});
test("a winner candidate needs a last swing following a different player's swing plus a pause", () => {
  const job = { type: "ending", start: 0, end: 3, rest: 4 };
  const frames = Array.from({ length: 13 }, (_, i) => ({
    at: i * 0.24,
    players: [
      player(0.4, 0.75, i >= 9 ? 1.1 : 0, 0.2),
      player(0.55, 0.32, i >= 3 ? 1.1 : 0, 0.2),
    ],
  }));
  assert.equal(confirmedPattern(job, [frames], 9)?.kind, "winner");
  assert.equal(confirmedPattern({ ...job, rest: 0.5 }, [frames], 9), null);
  assert.equal(
    confirmedPattern(
      job,
      [frames.map((f) => ({ ...f, players: f.players.slice(0, 1) }))],
      9,
    ),
    null,
  );
});
test("ranking covers late play and returns no suggestions for still footage", () => {
  const signals = Array.from({ length: 400 }, (_, i) =>
    i >= 310 && i < 330 ? [18, 28] : [0, 0],
  );
  const { items } = planMatch(signals, 200);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "rally");
  assert(items[0].start > 150);
  assert.equal(
    planMatch(
      Array.from({ length: 400 }, () => [0, 0]),
      200,
    ).items.length,
    0,
  );
});

test("stroke calls use anatomical side and racket hand across mirrored views", () => {
  for (const hand of ["right", "left"])
    for (const view of [1, -1])
      for (const expected of ["forehand", "backhand"]) {
        const dir =
          (hand === "right" ? 1 : -1) *
          view *
          (expected === "forehand" ? 1 : -1);
        const points = [1, -0.2, -0.4].map((v, i) => {
          const wrist = { dx: dir * v, dy: 0.3, lateral: dir * v };
          return {
            at: i * 0.16,
            axis: 0.5 * view,
            hands: hand === "right" ? [null, wrist] : [wrist, null],
          };
        });
        assert.equal(context.strokeForHand({ points }, 1, hand), expected);
        assert.equal(
          context.strokeForHand({ points }, 1, "unknown"),
          "unknown",
        );
        points[0].axis = 0.02;
        assert.equal(context.strokeForHand({ points }, 1, hand), "unknown");
      }
});

test("long uninterrupted practice reaches the last frame without inventing point endings", () => {
  for (const motion of [[20, 25], [0, 25]]) {
    const signals = Array.from({ length: 393 }, (_, i) => i < 108 ? [0, 0] : motion);
    const { jobs } = planMatch(signals, 196.25);
    assert(jobs.length > 1);
    assert(jobs.every((j) => j.type === "strokes" && j.end - j.start <= 20));
    assert(jobs[0].start <= 54);
    assert.equal(jobs.at(-1).end, 196.25);
    jobs.slice(1).forEach((j, i) => assert.equal(j.start, jobs[i].end));
  }
});

test("a completed legacy checkpoint is rescanned with reviewed suggestions preserved", async () => {
  context.state = {uploads: [{id: "old", matchDecisions: {keep: {dismissed: true}}}]};
  context.mediaDB = async () => ({strokeVersion: 1, finished: true, cursor: 394, jobs: [],
    items: [{id: "keep"}, {id: "unreviewed"}]});
  const fresh = await context.readMatchScan("old");
  assert.equal(fresh.cursor, 0);
  assert.equal(fresh.jobs, null);
  assert.equal(fresh.finished, false);
  assert.deepEqual(Array.from(fresh.items, x => x.id), ["keep"]);
  context.mediaDB = async () => fresh;
  assert.equal(await context.readMatchScan("old"), fresh);
});

test("cross-body shots survive hidden wrists, shoulder rotation and duplicate zoom detections", () => {
  for (const hand of ["right", "left"]) for (const view of [-1, 1]) {
    for (const kind of ["forehand", "backhand"]) {
      const dir = view * (kind === "backhand" ? 1 : -1) * (hand === "right" ? 1 : -1);
      const frames = [[-0.6, 0.65], null, null, [1.0, -0.2], [1.1, -0.18]].map((xy, i) => {
        const wrist = xy && {lateral: xy[0] * dir, dx: xy[0] * dir, dy: xy[1]};
        const p = {x: 0.5, y: 0.65, size: 0.14, axis: (i < 3 ? -0.2 : 0.5) * view,
          hands: hand === "right" ? [null, wrist] : [wrist, null]};
        return {at: i * 0.16, players: [p, {...p, x: 0.501}]};
      });
      const calls = context.groundstrokeEvents(frames, hand).filter(e => e[hand] !== "unknown");
      assert.equal(calls.length, 1);
      assert.equal(calls[0][hand], kind);
      assert(Math.abs(calls[0].at - 0.24) < 0.001);
    }
  }
});

test("practice highlights use detected strokes and keep gaps between drills", () => {
  const job = {passageStart: 52};
  const events = [1, 2, 20, 23, 26].map(at => ({at, left: "unknown", right: "backhand"}));
  const clip = context.practiceHighlight(events, job, 27);
  assert.equal(clip.strokeCount, 3);
  assert.equal(clip.start, 18.8);
  assert.equal(clip.end, 27);
  assert.equal(context.practiceHighlight(events.slice(0,2), job, 27), null);
});
test("fixed camera reviews refresh near-only results and retain decisions",async()=>{
  context.state={uploads:[{id:"old",courtView:"right",matchDecisions:{saved:{kind:"shot"}}}]};
  context.mediaDB=async()=>({strokeVersion:3,finished:true,items:[{id:"saved"},{id:"other"}]});
  const scan=await context.readMatchScan("old");
  assert.equal(scan.strokeVersion,4);
  assert.equal(scan.finished,false);
  assert.deepEqual(Array.from(scan.items,x=>x.id),["saved"]);
  context.mediaDB=async()=>scan;
  assert.equal(await context.readMatchScan("old"),scan);
});
