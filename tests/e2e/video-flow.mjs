import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  fixture,
  action,
  click,
  layout,
  submit,
  visible,
  waitText,
} from "./helpers.mjs";

// Use the bundled animated point. Never read the user's recordings.
const clip = fileURLToPath(
  new URL("../../dist/assets/point-0.webm", import.meta.url),
);
const share = "#publish-recording";
async function replay(p) {
  await p.waitForFunction(
    () => document.querySelector("#own-player")?.readyState >= 1,
  );
  await p.locator("#own-player").evaluate(async (video) => {
    video.muted = true;
    video.currentTime = 0;
    await video.play();
  });
  await p.waitForFunction(
    () => document.querySelector("#own-player")?.currentTime >= 1,
  );
  await p.locator("#own-player").evaluate((video) => video.pause());
}
async function publish(p, audience, attach) {
  const form = p.locator(share);
  await form.locator("[name=audience]").selectOption(audience);
  await form.locator("[name=includeSession]").setChecked(attach);
  if (audience==="public") await form.locator("[name=solo]").check();
  await form.locator("[name=includeTags]").check();
  await form.locator("[name=consent]").check();
  const { id } = await submit(p, share + " button", "/publish");
  await visible(p, "[data-studio=revoke]");
  await visible(p, share + " [name=consent]:not(:checked)");
  return id;
}
async function tag(p, stroke) {
  await p.locator("#manual-stroke").selectOption(stroke);
  await click(p, "[data-studio=tag][data-value=winner]");
  await visible(p, "[data-studio=untag]");
}
async function assertCount(p, count) {
  const stats = await p
    .locator("#stats-box .statStrip strong")
    .allTextContents();
  assert.ok(stats.length);
  if (!count) assert(stats.every(text=>text==="—"));
  assert.equal(
    stats.reduce((n, text) => n + (text === "—" ? 0 : Number(text)), 0),
    count,
  );
}
export async function runVideoFlow(options) {
  const { lang, origin } = options;
  const { api, page, signIn, go, check } = fixture(options);
  const A = crypto.randomUUID(),
    B = crypto.randomUUID();
  const owner = await page(A),
    viewer = await page(),
    other = await page(B);
  const slot = {
    court: "A",
    hour: "09:00",
    duration: 60,
    capacity: 1,
    fee: 0,
    level: "5",
  };
  const draft = {
    title: "Local replay",
    hostName: "Test host",
    date: "2099-01-04",
    venue: "Test park",
    requestKey: crypto.randomUUID(),
    slots: [slot, { ...slot, court: "B", hour: "10:00" }],
  };
  const { id } = await api(owner, "sessions", draft, 201),
    route = "session/" + id,
    path = "sessions/" + id;
  await go(owner, route, action("review-video"));
  await click(owner, action("review-video"));
  await owner.locator("#uploadform input[type=file]").setInputFiles(clip);
  await click(owner, "#uploadform button");
  await click(owner, "[data-mode=stats]");
  await visible(owner, "#manual-stroke");
  await assertCount(owner, 0);
  await replay(owner);
  await tag(owner, "forehand");
  await assertCount(owner, 1);
  await click(owner, "[data-studio=untag]");
  await assertCount(owner, 0);
  await tag(owner, "backhand");
  await assertCount(owner, 1);
  await waitText(
    owner,
    "#stats-box .tagList",
    lang === "ja" ? "バックハンド" : "Backhand",
  );
  await owner.reload();
  await visible(owner, "[data-mode=stats],#reattach-recording");
  if (await owner.locator("#reattach-recording").count())
    await owner.locator("#reattach-recording").setInputFiles(clip);
  await click(owner, "[data-mode=stats]");
  await visible(owner, "[data-studio=untag]");
  await assertCount(owner, 1);
  const replayButton = owner.locator(".tagList [data-progress=watch-tag]");
  const taggedAt = Number(await replayButton.getAttribute("data-id"));
  assert.ok(taggedAt >= 1);
  await replayButton.click();
  await owner.waitForFunction(
    () => document.querySelector("#own-player")?.currentTime >= 1,
  );
  const local = new URL(owner.url()).hash.slice(1);
  const progress = await owner.context().newPage();
  await go(progress, "profile", 'a[href*="panel=stats&t="]');
  const scores = await progress
    .locator(
      ".playerDashboard > .card:has([data-progress=aggregate]) .statStrip strong",
    )
    .allTextContents();
  assert.deepEqual(scores, ["1", "0", "0", "0"]);
  const replayLink = await progress
    .locator('a[href*="panel=stats&t="]')
    .getAttribute("href");
  assert.ok(replayLink.includes(local.split("?")[0]));
  assert.equal(Number(replayLink.split("&t=")[1]), taggedAt);
  await progress.close();
  await click(owner, "[data-mode=share]");
  await click(owner,".share-full summary");
  await visible(owner, share + " button");
  await layout(owner, lang);
  const form = owner.locator(share);
  assert.equal(await form.locator("[name=audience]").inputValue(), "unlisted");
  assert.equal(await form.locator("[name=includeSession]").isChecked(), false);
  await click(owner, share + " button");
  assert.equal(
    await form
      .locator("[name=consent]")
      .evaluate((e) => e.validity.valueMissing),
    true,
  );
  assert.equal((await api(owner, "videos/mine")).items.length, 0);
  // Let the browser dismiss its native required-field bubble before checking consent.
  await owner.locator(share + " [name=consent]").press("Escape");
  const videoId = await publish(owner, "unlisted", true),
    video = "videos/" + videoId;
  const listed = async () =>
    (await api(viewer, "videos")).items.some((v) => v.id === videoId);
  assert.equal(await listed(), false);
  const metadata = await api(viewer, video);
  assert.equal(metadata.isOwner, false);
  assert.deepEqual(
    metadata.tags.map((t) => t.stroke),
    ["backhand"],
  );
  await go(viewer, route, ".sessionVideos a");
  assert.equal(await viewer.locator(action("repeat")).count(), 0);
  await viewer.locator("#session-player").fill("Guest");
  await submit(viewer, action("join", 0), "/join");
  await click(viewer, ".sessionVideos a");
  await visible(viewer, "#video-reply");
  await layout(viewer, lang);
  assert.equal(await viewer.locator("[data-studio=revoke]").count(), 0);
  await replay(viewer);
  await click(viewer, "[data-pin-time]");
  await viewer.locator("#video-reply [name=author]").fill("Viewer");
  await viewer.locator("#video-reply textarea").fill("Test moment");
  await click(viewer, "#video-reply button.primary");
  await waitText(viewer, "#comments-box", "Test moment");
  assert.ok((await api(owner, video)).comments[0].at >= 1);
  await api(other, video + "/remove", {}, 403);
  await api(
    other,
    video + "/publish",
    { audience: "public", consent: true, tags: [] },
    403,
  );
  await api(
    owner,
    video + "/publish",
    { audience: "public", consent: false, tags: [] },
    400,
  );
  await api(
    other,
    "sessions",
    {
      ...draft,
      requestKey: crypto.randomUUID(),
      repeatOf: id,
      confirmed: true,
      booked: false,
      visibility: "unlisted",
    },
    403,
  );

  // A repeat must leave the original booking and video untouched.
  const host = await page(A, !options.mobile);
  await go(host, route, action("repeat"));
  await click(host, action("repeat"));
  const copy = host.locator("#session-create");
  assert.equal(await copy.locator("[name=date]").inputValue(), "2099-01-11");
  assert.equal(await copy.locator("[name=courtStatus]").inputValue(), "");
  assert.equal(await copy.locator("[name=confirmed]").isChecked(), false);
  assert.deepEqual(
    await copy
      .locator("[name=court]")
      .evaluateAll((es) => es.map((e) => e.value)),
    ["A", "B"],
  );
  await copy.locator("[name=courtStatus]").selectOption("pending");
  await copy.locator("[name=confirmed]").check();
  const repeat = await submit(
    host,
    "#session-create button.primary",
    "/api/sessions",
    201,
  );
  assert.notEqual(repeat.id, id);
  const next = await api(host, "sessions/" + repeat.id);
  assert.equal(next.booked, false);
  assert.deepEqual(next.videos, []);
  assert.deepEqual(
    next.slots.map((s) => s.roster),
    [[], []],
  );
  const current = await api(owner, path);
  assert.equal(current.slots[0].roster.length, 1);
  assert.equal(current.videos[0].id, videoId);
  await visible(
    host,
    '#court-session[data-id="' + repeat.id + '"] a[href*="line.me/"]',
  );
  const link = new URL(
    await host
      .locator('#court-session a[href*="line.me/"]')
      .getAttribute("href"),
  ).searchParams.get("url");
  assert.equal(link, origin + "/?outing=" + repeat.id);
  await other.goto(link);
  await visible(other, action("join", 0));
  assert.equal(
    await other.locator(".sessionVideos a," + action("repeat")).count(),
    0,
  );
  assert.equal(await publish(owner, "public", false), videoId);
  assert.equal(await listed(), true);
  assert.deepEqual((await api(viewer, path)).videos, []);
  assert.equal(await publish(owner, "unlisted", false), videoId);
  assert.equal(await listed(), false);
  assert.equal((await api(viewer, video)).comments.length, 1);

  // Change identity in the original cookie jar. Test both browser and Worker boundaries.
  for (const account of [undefined, B]) {
    await signIn(owner, account);
    await go(
      owner,
      "account",
      account ? "#player-settings" : '#player-content a[href^="/signin"]',
    );
    await go(owner, "video", "#community");
    assert.equal(await owner.locator("[data-a=localvideo]").count(), 0);
    assert.equal((await api(owner, "videos/mine")).items.length, 0);
    await api(owner, video + "/remove", {}, 403);
    await api(
      owner,
      video + "/publish",
      { audience: "public", consent: true, tags: [] },
      403,
    );
    await go(owner, local, "#review-room a");
    assert.equal(
      await owner.locator("#own-player,[data-studio=revoke]").count(),
      0,
    );
  }
  await go(host, "video", "[data-studio=remove-copy]");
  await submit(host, "[data-studio=remove-copy]", "/remove");
  await api(viewer, video, undefined, 404);
  const media = await viewer
    .context()
    .request.get(origin + "/api/" + video + "/media");
  assert.equal(media.status(), 404);
  await api(
    viewer,
    video + "/comments",
    { author: "Late", body: "Late", at: 0 },
    404,
  );
  await viewer.reload();
  await visible(viewer, "#review-room a");
  assert.equal(await viewer.locator("#video-reply,#own-player").count(), 0);
  check();
}
