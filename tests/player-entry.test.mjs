import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function browser(search = "") {
  const roots = new Map();
  const document = {
    addEventListener() {},
    querySelector: id => roots.get(id) || null,
  };
  roots.set("#dialog", {addEventListener() {}});
  const context = vm.createContext({
    URLSearchParams, URL, location: {search, hash: ""}, document,
    localStorage: {getItem() {}, setItem() {}},
    window: {addEventListener() {}},
  });
  const run = source => vm.runInContext(source, context);
  const read = name => readFileSync(new URL("../dist/" + name + ".js", import.meta.url), "utf8");
  for (const name of ["sessions", "live", "recordings", "studio", "levels"]) run(read(name));
  // Stop before initial navigation and the account request.
  run(read("app").split("const sharedOuting =")[0]);
  return {run, roots, context};
}

for (const [search, labels] of [
  ["", ["ゲームを探す", "ゲームを企画", "プレーを分析"]],
  ["?lang=en", ["Find a game", "Organise a game", "Analyse my game"]],
]) {
  test("Three player actions, real listings and separate demos " + (search || "default"), () => {
    const {run} = browser(search);
    const hero = run("homeHero()");
    for (const label of labels) assert.ok(hero.includes(label));
    assert.match(hero, /href="#play".*?data-a="postoptions".*?href="#video"/s);
    assert.equal(run("nav(true)").match(/<a /g).length, 5);
    assert.match(run("gameShelf()"), /id="public-games"[^>]*data-mode="preview"/);
    assert.doesNotMatch(run("gameShelf()"), /data-a="game"|demoTag/);
    assert.match(run("play()"), /id="public-games".*?href="#players".*?<details class="sampleGames".*?data-a="game"/s);
    assert.doesNotMatch(run("finderContent().search"), /data-a="game"|demoTag/);
    assert.match(run("videoHub()"), /data-a="upload".*?class="matchFormats".*?class="recordGuide".*?data-a="practice"/s);
  });
}

test("The preview follows the session demo without creating any booking", () => {
  const {run, roots} = browser();
  roots.set("#demo-status", {focus() {}});
  run("render = () => {}");
  for (const [action, state] of [
    ["join", "waiting"], ["release", "offered"], ["leave", "open"],
    ["join", "confirmed"], ["restart", "full"], ["join", "waiting"],
    ["release", "offered"], ["accept", "confirmed"],
  ]) {
    assert.ok(run("waitlistPreview()").includes('data-session-action="' + action + '"'));
    run('changeDemoBooking("' + action + '")');
    assert.equal(run("demoBooking"), state);
    assert.equal(run("state.joined"), undefined);
  }
});

test("Sample point buttons seek the existing recording without changing a match", () => {
  const {run, roots} = browser("?lang=en");
  const player = {play: async () => {}};
  roots.set(".exampleReplay video", player);
  roots.set(".exampleReplay [role=status]", {});
  for (const [index, seconds] of [[2,17], [1,12], [0,0]]) {
    run("playExamplePoint(" + index + ")");
    assert.equal(player.currentTime, seconds);
    assert.equal(run("matchTime"), 0);
  }
});

test("Finder extensions are independent and keep their roots through filter updates", async () => {
  const {run, roots, context} = browser();
  for (const id of ["#finder-search", "#finder-demos", "#spare-places", "#player-discovery"]) {
    roots.set(id, {isConnected:true, hasChildNodes: () => false});
  }
  run("mountFinderExtras()"); // Optional features absent.
  context.mountSparePlaces = () => { throw Error("offline"); };
  context.mountPlayerDiscovery = async root => {root.innerHTML = "draft";};
  run("mountFinderExtras()");
  await new Promise(resolve => setImmediate(resolve));
  const refreshed=[];
  context.mountSparePlaces = () => refreshed.push(run("gameFilters.format"));
  context.mountPlayerDiscovery = () => {roots.get("#player-discovery").innerHTML = "lost";};
  run('gameFilters = {format:"doubles"}; updateFinder()');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(refreshed, ["doubles"]);
  assert.ok(roots.get("#spare-places").textContent);
  assert.equal(roots.get("#player-discovery").innerHTML, "draft");
  assert.match(roots.get("#finder-search").innerHTML, /value="doubles" selected/);
  assert.match(roots.get("#finder-demos").innerHTML, /data-a="game"/);
});

test("Match setup distinguishes singles and doubles and keeps practice separate", () => {
  const {run, roots} = browser("?lang=en");
  const modal = {};
  roots.set("#modal", modal);
  roots.set("#dialog", {setAttribute() {}, showModal() {}});
  run("studioUpload(false)");
  assert.match(modal.innerHTML, /name="matchFormat".*?value="singles" selected.*?value="doubles"/s);
  assert.match(modal.innerHTML, /name="courtView".*?name="startEnd".*?name="racketHand"/s);
  run("studioUpload(true)");
  assert.doesNotMatch(modal.innerHTML, /matchFormat|courtView|startEnd|racketHand/);
});
