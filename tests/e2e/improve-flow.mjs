import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { fixture, visible, click, layout } from "./helpers.mjs";

const original = fileURLToPath(
  new URL("../../dist/assets/sample.webm", import.meta.url),
);
const short = fileURLToPath(
  new URL("../../dist/assets/point-0.webm", import.meta.url),
);
export async function runImproveFlow(options) {
  const { lang, mobile } = options;
  const { page, signIn, go, check } = fixture(options);
  const owner = crypto.randomUUID();
  const p = await page(owner);
  const requests = [];
  p.on("request", (req) => {
    if (req.method() !== "GET" && req.url().includes("/api/"))
      requests.push(req.url());
  });
  const home = "#im-workspace[aria-busy=false]";
  const back = async () => {
    await click(p, '#main > a[href="#improve"]');
    await visible(p, "#im-video");
    await layout(p, lang);
  };
  const upload = async (action, file) => {
    await click(p, ".im-library [data-a=" + action + "]");
    await p.locator("#uploadform input[type=file]").setInputFiles(file);
    await click(p, "#uploadform button.primary");
    await click(p, "[data-mode=stats]");
    await p.waitForFunction(
      () => document.querySelector("#own-player")?.duration > 0,
    );
  };
  async function mark(at, kind) {
    await p.locator("#own-player").evaluate((v, t) => {
      v.pause();
      v.currentTime = t;
    }, at);
    await p.selectOption("#manual-stroke", "backhand");
    await click(p, "[data-studio=tag][data-value=" + kind + "]");
  }
  await go(p, "improve", ".im-new");
  assert.equal(
    await p.innerText(".im-title h1"),
    lang === "ja" ? "上達サポート" : "Improve",
  );
  assert.equal(await p.locator(".im-insight").count(), 0);
  await upload("upload", original);
  await mark(2, "error");
  await back();
  assert.equal(await p.locator(".im-insight").count(), 0);
  await click(p, ".im-score .link");
  await p.waitForFunction(
    () => document.querySelector("#own-player")?.duration > 0,
  );
  await mark(4, "error");
  await mark(6, "winner");
  await mark(8, "winner");
  await back();
  assert.equal(await p.locator(".im-insight").count(), 2);
  assert.deepEqual(await p.locator(".im-stats strong").allTextContents(), [
    "2",
    "2",
    "—",
    "—",
  ]);
  await click(p, "[data-pair='0'] summary");
  await p.waitForFunction(() => {
    const frames = [...document.querySelectorAll(".im-frames video")];
    return (
      frames.length === 2 &&
      frames.every(
        (v, i) =>
          v.readyState >= 2 &&
          !v.seeking &&
          Math.abs(v.currentTime - [2, 6][i]) < 0.1,
      )
    );
  });
  await layout(p, lang);
  if (process.env.RALLY_SCREENSHOTS)
    await p.screenshot({
      path: ".local/improve-" + lang + "-" + mobile + ".png",
      fullPage: true,
    });
  await p.locator(".im-media button.btn").first().click();
  await p.waitForFunction(
    () => document.querySelector(".im-media video").currentTime < 1.95,
  );
  await p.locator(".im-media button.link").first().click();
  await p.selectOption("#im-focus", "strength");
  assert.equal(await p.locator(".im-insight").count(), 1);
  await click(p, "[data-drill]");
  const cue = await p.inputValue("#im-goal input");
  assert.ok(cue.length > 0);
  await click(p, "#im-tried");
  await p.reload();
  await visible(p, "#im-tried:checked");
  assert.equal(await p.inputValue("#im-focus"), "strength");
  await click(p, "[data-pair='0'] summary");
  await p.locator(".im-frame a").first().click();
  await visible(p, "#reattach-recording, #own-player");
  if (await p.locator("#reattach-recording").isVisible())
    await p.locator("#reattach-recording").setInputFiles(original);
  await visible(p, "#stats-box:visible");
  await p.waitForFunction(
    () => Math.abs(document.querySelector("#own-player").currentTime - 6) < 0.1,
  );
  await back();
  await upload("upload", short);
  await mark(1, "winner");
  await back();
  assert.equal(await p.locator(".im-prior").count(), 2);
  assert.equal(await p.locator(".im-done").count(), 1);
  assert.equal(await p.isChecked("#im-tried"), false);
  // Follow a prior comparison to an older recording, then reopen its own focus.
  await p.locator(".im-prior").last().locator(".actions a").first().click();
  await visible(p, "#stats-box:visible");
  await back();
  assert.equal(await p.inputValue("#im-focus"), "strength");
  assert.equal(await p.isChecked("#im-tried"), true);
  await upload("practice", short);
  await back();
  assert.equal(await p.locator("#im-video option").count(), 3);
  assert.equal(await p.locator(".im-prior").count(), 0);
  await p.selectOption("#im-video", { index: 2 });
  assert.equal(await p.inputValue("#im-focus"), "strength");
  await click(p, '.im-title a[href="#profile"]');
  await visible(p, "#practice-cue input");
  assert.equal(await p.inputValue("#practice-cue input"), cue);
  // Switch the browser identity on the way back, with no account page in between.
  for (const id of [undefined, crypto.randomUUID(), owner]) {
    await signIn(p, id);
    await p.evaluate(() => (location.hash = "improve"));
    await visible(p, home);
    assert.equal(await p.inputValue("#im-goal input"), id === owner ? cue : "");
    assert.equal(
      await p.locator("#im-video option").count(),
      id === owner ? 3 : 0,
    );
    if (id !== owner)
      assert.doesNotMatch(await p.innerText("#main"), /sample\.webm/);
    await p.evaluate(() => (location.hash = "profile"));
    await visible(p, "#practice-cue input");
  }
  // Exercise the real coach handoff, including a non-default stroke.
  await p.evaluate(() => { location.hash = "improve"; });
  await visible(p, "#im-question input");
  await p.fill("#im-question input", (lang==="ja"?"バックはどう？":"How was my backhand?")+" private-question-token");
  await click(p, "#im-question button");
  assert.equal(await p.inputValue("#im-focus"), "backhand");
  assert.equal(await p.inputValue("#im-question input"), "");
  await click(p, '.im-toolbar a[href*="from=improve"]');
  await visible(p, "#reattach-recording, #own-player");
  if (await p.locator("#reattach-recording").isVisible())
    await p.locator("#reattach-recording").setInputFiles(original);
  await visible(p, ".video-coach");
  assert.equal(await p.inputValue(".fh-stroke"),"backhand");
  await visible(p, '[data-coach^="pick-backhand-"][aria-pressed=true]');
  assert.doesNotMatch(p.url(),/private-question-token/);
  await layout(p,lang);
  assert.equal(
    await p.evaluate(() =>
      JSON.stringify(localStorage).includes("private-question-token"),
    ),
    false,
  );
  assert.deepEqual(requests, []);
  check();
}
