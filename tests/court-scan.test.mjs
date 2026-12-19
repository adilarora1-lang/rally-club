import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const code = await readFile(
  new URL("../dist/court-scan.js", import.meta.url),
  "utf8",
);
const scope = vm.createContext({});
vm.runInContext(code, scope);
const { courtContacts, courtClips, courtServes } = scope;

// Two parabolas meeting at a synthetic racket contact. No match data.
function trace(mirror = 1) {
  return Array.from({ length: 17 }, (_, i) => {
    const t = i - 8;
    const x = 50 + t * (t <= 0 ? 18 : -32);
    const y = 254 + t * (t <= 0 ? 5 : -17) + 2 * t * t;
    return {
      at: i / 12,
      body: [500, 330, 220],
      balls: [[500 + mirror * x, y, 330]],
    };
  });
}

test("a reversal by a player produces one contact for either rear corner", () => {
  for (const sign of [1, -1]) {
    const frames = trace(sign);
    const hits = courtContacts(frames, 540, sign);
    assert.equal(hits.length, 1);
    assert.ok(Math.abs(hits[0].at - 8 / 12) < 0.1);
    const [shot] = courtClips(hits, [], 540, sign, 1.5);
    assert.equal(shot.strokeCall.right, sign === 1 ? "forehand" : "backhand");
    assert.notEqual(shot.strokeCall.left, shot.strokeCall.right);
    assert.equal(shot.start, 0);
    assert.equal(shot.end, 1.5);
  }
});

test("no player, adjacent flight and low straight-through bounces do not add strokes", () => {
  for (const mode of ["missing", "adjacent", "bounce", "still"]) {
    const frames = trace();
    for (const [i, f] of frames.entries()) {
      if (mode === "missing") f.body = null;
      if (mode === "adjacent") f.body[0] = 80;
      if (mode === "bounce")
        f.balls = [[500 + 10 * (i - 8), 325 - 12 * Math.abs(i - 8), 280]];
      if (mode === "still") f.balls = [[520, 265, 300]];
    }
    assert.equal(courtContacts(frames, 540).length, 0, mode);
  }
});

test("a high ball followed by a descending flight suggests a serve without a result", () => {
  const frames = Array.from({ length: 30 }, (_, i) => ({
    at: i / 12,
    body: [500, 330, 210],
    balls: [],
  }));
  frames[12].balls = [[498, 110, 300]];
  for (let i = 0; i < 5; i++)
    frames[18 + i].balls = [[450 - i * 42, 165 + 12 * i + 2 * i * i, 300]];
  const serves = courtServes(frames, 540, 1);
  assert.equal(serves.length, 1);
  const queue = courtClips([], serves, 540, 1, 3);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].kind, "serve");
  assert.equal(queue[0].strokeCall, undefined);
});

test("short sequences survive ranking, separate serves split play and borderline shots abstain", () => {
  const hits = [3, 6, 10, 30, 34, 51].map((at) => ({ at, side: -22 }));
  const queue = scope.rankCourtRallies(
    courtClips(
      hits,
      [{ at: 1 }, { at: 8 }, { at: 20 }, { at: 24 }],
      540,
      1,
      52,
    ),
    [],
    540,
    1,
    52,
  );
  assert.equal(queue[0].contacts, 3);
  assert.equal(queue.filter((x) => x.kind === "rally").length, 3);
  assert.equal(
    queue.find((x) => x.kind === "shot").strokeCall.right,
    "unknown",
  );
  assert.ok(
    queue.every(
      (x) =>
        x.start >= 0 &&
        x.end <= 52 &&
        !["winner", "error", "fault"].includes(x.kind),
    ),
  );
  assert.equal(new Set(queue.map((x) => x.id)).size, queue.length);
});

test("resume keeps previous samples, fills missing frames and drops scratch data at completion", async () => {
  let draws = 0;
  const pixels = new Uint8ClampedArray(960 * 540 * 4);
  const scope = vm.createContext({
    matchStep: 0.5,
    updateMatchProgress() {},
    saveMatchScan() {},
    document: {
      createElement: () => ({
        getContext: () => ({
          getImageData: () => ({ data: pixels }),
          drawImage() {
            draws++;
          },
        }),
      }),
    },
    usingMatchDecoder: async (s, signal, work) =>
      work({ videoWidth: 960, videoHeight: 540 }, async () => {}),
  });
  vm.runInContext(code, scope);
  const s = {
    duration: 1,
    record: { courtView: "left" },
    match: { courtFrames: trace().slice(0, 5) },
  };
  await scope.analyzeCourt(s, { aborted: false });
  assert.equal(draws, 5 + 7);
  assert.equal(s.match.cursor, 2);
  assert.equal(s.match.finished, true);
  assert.equal(s.match.courtFrames, undefined);
  assert.equal(s.match.items.length, 0);
});

test("shirt matching follows a swap, abstains on similar kits and accepts timed corrections", () => {
  const pair = [
    [30, 20, 10],
    [30, 80, 120],
  ];
  assert.equal(scope.compareEnds(pair, pair), false);
  assert.equal(scope.compareEnds(pair, pair.slice().reverse()), true);
  assert.equal(
    scope.compareEnds(pair, [
      [30, 20, 10],
      [24, 24, 24],
    ]),
    null,
  );
  assert.equal(scope.compareEnds(pair, [null, null]), null);
  const record = { startEnd: "near", courtChanges: [{ at: 30, end: "near" }] };
  const shot = { moment: 20, endOfCourt: "far", swapped: true };
  assert.equal(scope.courtOwner(shot, record), "player");
  assert.equal(scope.courtOwner({ ...shot, swapped: null }, record), "");
  assert.equal(scope.courtOwner({ ...shot, moment: 31 }, record), "opponent");
  assert.equal(scope.courtOwner(shot, {}), "");
});

test("a rising return after a broken bounce needs an incoming arc, unlike a feed", () => {
  for (const sign of [1, -1]) {
    const frames = Array.from({ length: 22 }, (_, i) => {
      const n = i - 9;
      const dx = -58 + (n < 0 ? 13 : -16) * n;
      const y = n < 0 ? 280 + 5 * n + n * n : 280 - 29 * n + 2 * n * n;
      return {
        at: i / 12,
        body: [500, 350, 220],
        balls: [[500 + sign * dx, y, 320]],
      };
    });
    const recovered = () =>
      scope.recoverContacts(
        frames,
        540,
        sign,
        [],
        [],
        scope.flightTracks(frames, 540, sign),
      );
    const hits = recovered();
    assert.equal(hits.length, 1);
    assert.equal(Math.sign(hits[0].side), -sign);
    frames.slice(0, 9).forEach((f) => (f.balls = []));
    assert.equal(recovered().length, 0);
  }
});

function farServiceFrames(secondX = 180) {
  return Array.from({ length: 168 }, (_, i) => {
    const x = i < 60 ? 180 : secondX;
    const t = i < 60 ? i - 20 : i - 96;
    const balls = Math.abs(t) <= 6 ? [[x + t, 168 + 0.8 * t * t, 285]] : [];
    return { at: i / 12, distant: [x, 240, 210], body: [530, 330, 220], balls };
  });
}
test("only paired same-position tosses yield a double-fault review with both attempts", () => {
  for (const x of [180, 290]) {
    const queue = scope.courtPassages(farServiceFrames(x), 540, 1, 14);
    assert.equal(queue.length, 2);
    assert(queue.every((q) => q.kind === "serve" && q.endOfCourt === "far"));
    assert.equal(queue[1].finish, x === 180 ? "fault" : undefined);
    if (x === 180)
      assert(
        queue[1].start < queue[0].moment && queue[1].end > queue[1].moment,
      );
  }
});
test("finish review distinguishes pressure and abstains if the recording cuts off", () => {
  const frames = Array.from({ length: 108 }, (_, i) => ({
    at: i / 12,
    body: [500, 330, 210],
    distant: [150, 240, 210],
    balls: [],
  }));
  const check = (duration) => {
    const last = { kind: "shot", endOfCourt: "near", moment: 4 };
    scope.checkFinish([{}, {}, last], frames, 540, duration, 1);
    return last.finish;
  };
  assert.equal(check(5), undefined);
  assert.equal(check(9), "error");
  frames.forEach((f, i) => {
    f.body[0] = 300 + Math.min(i, 48) * 10;
  });
  assert.equal(check(9), "forced");
  frames.forEach((f) => {
    f.distant = null;
  });
  assert.equal(check(9), "review");
});
test("the endings filter shares the original shot ID and respects player selection", () => {
  const item = {
    kind: "shot",
    finish: "winner",
    endOfCourt: "near",
    swapped: true,
  };
  const s = { record: { startEnd: "near" }, courtFilter: "player" };
  assert.equal(scope.courtMatches(item, "ending", s), false);
  s.courtFilter = "opponent";
  assert.equal(scope.courtMatches(item, "ending", s), true);
  assert.equal(scope.courtMatches(item, "shot", s), true);
  assert.equal(
    scope.courtMatches({ ...item, finish: null }, "ending", s),
    false,
  );
});
test("distant passing strokes use the reversal even if the first outbound sample is already across the body", () => {
  for (const sign of [1, -1]) {
    const frames = [0, 1, 2, 3].map(() => ({
      distant: [300, 240, 205],
      balls: [],
    }));
    frames[1].balls = [[300 - 8 * sign, 210, 235]];
    frames[2].balls = [[300 - 16 * sign, 210, 230]];
    const side = scope.distantSide(
      frames,
      3,
      [300 + 4 * sign, 208, 200],
      300,
      24,
      540,
      sign,
    );
    assert.equal(side, 16 * sign);
  }
});
