import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const ctx = vm.createContext({
  document: { addEventListener() {} },
  matchSuggestions: (s) => s.match.items,
});
for (const path of [
  "dist/league-rules.js",
  "dist/reels.js",
  "worker/leagues.mjs",
])
  vm.runInContext(
    await readFile(new URL("../" + path, import.meta.url), "utf8"),
    ctx,
  );
const people = Array.from("ABCDEFGH");
test("league refresh waits for the last deferred script before handling focus or polling", async () => {
  const listeners = new Map(), timers = [];
  const page = {
    addEventListener: (event, callback) => listeners.set(event, callback),
  };
  const scope = vm.createContext({
    window: page, document: page,
    setInterval: (fn, delay) => timers.push({fn, delay}),
  });
  vm.runInContext(await readFile(new URL("../dist/league.js", import.meta.url), "utf8"), scope);
  assert.equal(listeners.has("focus"), false);
  assert.equal(timers.length, 0);
  let checks = 0;
  scope.route = () => { checks++; return "welcome"; };
  listeners.get("DOMContentLoaded")();
  await listeners.get("focus")();
  assert.equal(timers[0].delay, 5000);
  await timers[0].fn();
  assert.equal(checks, 4);
});
test("pending results preserve standings and finals require twenty confirmed matches", () => {
  const matches = ctx.leaguePairs(people);
  assert.equal(matches.length, 20);
  assert.equal(
    new Set(matches.map((m) => [m.a, m.b].sort().join(""))).size,
    20,
  );
  for (const f of matches) f.entry = { winner: f.a, confirmed: true };
  matches[0].entry.confirmed = false;
  assert.equal(ctx.leagueFinals(people, matches).length, 0);
  assert.equal(
    ctx.leagueRanks(people, matches).reduce((n, r) => n + r.w, 0),
    19,
  );
  matches[0].entry.confirmed = true;
  assert.equal(
    new Set(ctx.leagueFinals(people, matches).flatMap((m) => [m.a, m.b])).size,
    8,
  );
});
test("a personal winner edit selects confirmed shots on the requested side", () => {
  const s = {
    duration: 20,
    record: {
      tags: [
        { kind: "winner", at: 2, side: "opponent", stroke: "forehand" },
        { kind: "winner", at: 10, side: "player", stroke: "forehand" },
        { kind: "winner", at: 15, side: "player", stroke: "backhand" },
      ],
    },
  };
  assert.equal(
    JSON.stringify(
      ctx.suggestReel(s, "my 3 forehand winners under 45 seconds"),
    ),
    JSON.stringify([{ start: 8, end: 12 }]),
  );
});
test("only tags within selected ranges are copied and are placed on the edited timeline", () => {
  const record = {
    tags: [
      { at: 2, kind: "shot", side: "player", stroke: "backhand" },
      { at: 6, kind: "winner" },
      { at: 10, kind: "rally" },
    ],
  };
  assert.equal(
    JSON.stringify(
      ctx
        .editTags(record, [
          { start: 9, end: 11 },
          { start: 1, end: 4 },
        ])
        .map((t) => [t.kind, t.at]),
    ),
    JSON.stringify([
      ["rally", 1],
      ["shot", 3],
    ]),
  );
});
test("forced errors stay separate from unforced errors in an edit", () => {
  const s = {
    duration: 40,
    record: {
      tags: [
        { kind: "forced", at: 8 },
        { kind: "error", at: 25 },
      ],
    },
  };
  for (const prompt of ["my forced errors", "フォーストエラー"])
    assert.equal(ctx.suggestReel(s, prompt)[0].start, 6);
  for (const prompt of ["my unforced errors", "アンフォーストエラー"])
    assert.equal(ctx.suggestReel(s, prompt)[0].start, 23);
});

test("clip-only sharing rejects the full recording and invalid or excessive ranges",()=>{
  for (const [a,b] of [[0,60],[-1,5],[5,61],[2,2.2],[7,3],[0,Infinity],[NaN,2]])
    assert.equal(ctx.pointRange(a,b,60),null);
  assert.equal(ctx.pointRange(3,94,120),null);
  assert.deepEqual({...ctx.pointRange(1.25,3.75,60)},{start:1.25,end:3.75});
});

test("Clip export limits every frame to the selected rectangle and rejects invalid boundaries",()=>{
  const calls=[];
  const video={videoWidth:1280,videoHeight:720};
  const canvas={canvas:{width:640,height:180},drawImage:(...args)=>calls.push(args.slice(1))};
  for(const edge of ["bottom","right","top","left"])
    ctx.paintClip(canvas,video,{edge,keep:50});
  assert.deepEqual(calls.map(c=>c.slice(0,4)),[[0,360,1280,360],[640,0,640,720],[0,0,1280,360],[0,0,640,720]]);
  for(const keep of [NaN,0,14,90,101])assert.throws(()=>ctx.paintClip(canvas,video,{edge:"top",keep}));
});
