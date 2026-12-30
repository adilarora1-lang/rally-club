import { fixture, click, visible, layout } from "./helpers.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

// Real local playback, deterministic detections. Advice must disappear even
// if a correction is made while the pose model is still loading.
export async function runNetReviewFlow(options) {
  const { page, go, check } = fixture(options);
  const p = await page(crypto.randomUUID());
  const posts = [];
  p.on("request", r => {
    if (r.method() === "POST" && r.url().includes("/api/videos")) posts.push(r.url());
  });
  await go(p, "video", ".practiceEntry button");
  await click(p, ".practiceEntry button");
  const sample = new URL("../../dist/assets/sample.webm", import.meta.url);
  await p.locator("#uploadform input[type=file]").setInputFiles(fileURLToPath(sample));
  await click(p, "#uploadform button.primary");
  await visible(p, "[data-mode=forehand]");
  await p.waitForFunction(() => document.querySelector("#own-player")?.readyState >= 2);
  await click(p, "[data-mode=forehand]");
  await p.selectOption(".fh-hand", "right");
  await click(p, ".fh-scan details:has([data-net=frame]) > summary");
  const act = action => click(p, "[data-net=" + action + "]");
  await act("frame");
  const line = p.locator("#forehand-box details:has([data-net=frame]) canvas");
  const rect = await line.boundingBox();
  for (const x of [.2, .8]) {
    await line.click({ position: { x: rect.width * x, y: rect.height / 2 } });
  }
  await p.evaluate(() => {
    window.scanNetTape = async () => [{ netAt: 2, at: 1.4, score: 8 }];
    window.netSwings = async () => {};
    window.getPoseModel = async () => ({
      detect(video) {
        const pose = Array.from({length:33}, () => ({x:.5, y:.5, visibility:1}));
        for (const [i,x,y] of [
          [7,.46,.18],[8,.52,.18],[11,.42,.3],[12,.58,.3],
          [15,.28,.61],[16,.72,video.currentTime>2.7?.61:.48],
          [23,.44,.5],[24,.56,.5],[25,.44,.7],[26,.56,.7],[27,.44,.9],[28,.56,.9]
        ]) pose[i]={x,y,visibility:1};
        return {landmarks:[pose]};
      }
    });
  });
  const settle = () => p.waitForFunction(() => !document.querySelector("#own-player").seeking);
  const compare = async () => {
    await p.locator("#own-player").evaluate(v => {v.pause(); v.currentTime=3.7});
    await settle();
    await act("compare");
  };
  const cleared = async () => {
    assert.equal(await p.locator(".fh-result > *").count(), 0);
    assert.equal(await p.innerText(".fh-message"), "");
  };
  await act("start");
  await visible(p, ".net-choice");
  await settle();
  await act("near-backhand");
  await compare();
  await visible(p, ".fh-note");
  await act("contact");
  await settle();
  await act("far-backhand");
  await cleared();
  await compare();
  await visible(p, ".fh-pair");
  assert.equal(await p.locator(".fh-note").count(), 0);
  await layout(p, options.lang);
  await act("skip");
  assert.equal(await p.innerText(".fh-scan details:has([data-net=frame]) [role=status]"), "");
  await cleared();
  await act("undo");
  await act("contact");
  await settle();
  await act("near-backhand");
  await p.evaluate(() => {
    const model = window.getPoseModel;
    window.getPoseModel = () => new Promise(resolve => {
      window.finishPose = () => resolve(model());
    });
  });
  await compare();
  await p.waitForFunction(() => !!window.finishPose);
  await act("undo");
  assert.equal(await p.innerText(".fh-scan details:has([data-net=frame]) [role=status]"), "");
  await p.evaluate(() => window.finishPose());
  await cleared();
  assert.equal(await p.locator(".net-tip").count(), 0);
  assert.deepEqual(posts, []);
  check();
}
