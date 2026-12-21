// Local, disposable browser test. The host identity header never leaves loopback.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
const { chromium, webkit } = createRequire(import.meta.url)("playwright");
const base = new URL("../", import.meta.url);
const temp = await mkdtemp(join(tmpdir(), "rc-progress-"));
const port = Number(process.env.E2E_PORT || 43220);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error("Invalid E2E_PORT");
const origin = "http://127.0.0.1:" + port;
let browser, preview, active;
const errors = [];
try {
  for (const folder of ["scripts", "dist/server"])
    await mkdir(join(temp, folder), { recursive: true });
  await writeFile(join(temp, "package.json"), '{"type":"module"}');
  for (const file of ["scripts/preview.mjs", "dist/server/index.js", "drizzle"])
    await cp(new URL(file, base), join(temp, file), { recursive: true });
  preview = spawn(process.execPath, ["scripts/preview.mjs", String(port)], {
    cwd: temp,
    stdio: ["ignore", "pipe", "inherit"],
  });
  await Promise.race([
    once(preview.stdout, "data").then(([msg]) =>
      assert.ok(msg.toString().includes(origin)),
    ),
    once(preview, "exit").then(() => {
      throw Error("Preview failed");
    }),
  ]);
  browser =
    process.argv[2] === "webkit"
      ? await webkit.launch()
      : await chromium.launch({ channel: "chrome" });
  for (const [lang, width] of [
    ["en", 375],
    ["ja", 390],
    ["en", 1366],
    ["ja", 1280],
  ]) {
    const client = async (name) => {
      const ctx = await browser.newContext({
        viewport: { width, height: 850 },
        timezoneId: "Asia/Tokyo",
        serviceWorkers: "block",
        extraHTTPHeaders: { "oai-authenticated-user-id": name + width },
      });
      await ctx.route("**/*", (r) =>
        r
          .request()
          .url()
          .startsWith(origin + "/") ||
        r
          .request()
          .url()
          .startsWith("blob:" + origin + "/")
          ? r.continue()
          : r.abort(),
      );
      const page = await ctx.newPage();
      page.setDefaultTimeout(6500);
      page.on("pageerror", (e) => {
        errors.push(e.message);
        console.error(e.message);
      });
      page.on("dialog", (d) => d.accept());
      page.api = async (path, data) => {
        const res = await ctx.request.fetch(origin + "/api/" + path, {
          headers: { origin },
          maxRedirects: 0,
          ...(data ? { method: "POST", data } : {}),
        });
        assert.ok(res.ok(), path + " " + res.status());
        return res.json();
      };
      page.open = async (path) => {
        active = page;
        await page.goto(origin + "/?lang=" + lang + "#" + path);
      };
      page.layout = async () =>
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          page.url() + " overflow",
        );
      page.pid = (
        await page.api("profiles/me", {
          name,
          level: "7",
          years: 4,
          listed: true,
        })
      ).profile.id;
      return page;
    };
    const host = await client("Captain"),
      friend = await client("Friend");
    await host.api("profiles/friends", { action: "request", id: friend.pid });
    await friend.api("profiles/friends", { action: "accept", id: host.pid });
    const { id } = await host.api("games", {
      station: "Yoga",
      date: "2099-03-28",
      hour: "10:00",
      duration: 90,
      open: 1,
      format: "singles",
      booked: false,
      level: "7",
      fee: 800,
      hostName: "Captain",
      visibility: "unlisted",
      requestKey: crypto.randomUUID(),
    });
    await host.open("profile");
    await host.click("[data-progress=log]");
    await host.fill("#log-session [name=minutes]", "90");
    await host.selectOption("#log-session [name=result]", "win");
    await host.click("#log-session .primary");
    await host.waitForSelector(".personalMonth strong:text('100%')");
    await host.fill("#practice-cue input", "Keep the toss steady");
    await host.click("#practice-cue button:not([type])");
    await host.waitForSelector(".focusNote:has-text('Keep the toss steady')");
    await host.layout();
    await host.click('a[href="#groups"]');
    await host.click("[data-progress=edit-group]");
    await host.fill("#circle-form [name=group]", "Saturday");
    await host.check("#circle-form [name=friend]");
    await host.click("#circle-form .primary");
    await host.waitForSelector("[data-groups] article");
    await host.layout();
    await host.open("live/" + id);
    await host.click("[data-progress=invite-group]");
    await host.click("[data-progress=send-group]");
    await host.waitForSelector("#modal [role=status]:has-text('1')");
    await friend.open("home");
    await friend.click('#group-inbox a[href="#live/' + id + '"]');
    await friend.click("#livejoin button");
    await friend.waitForSelector("[data-a=liveleave]");
    await host.open("groups");
    await host.click("[data-groups] details summary");
    await host.click("[data-groups] [data-progress=repeat]");
    await host.waitForSelector("#gameform[data-repeat]");
    await host.keyboard.press("Escape");
    await host.open("profile");
    await host.waitForSelector(
      ".scheduleCard.upcoming:visible:has-text('Friend')",
    );
    await friend.open("profile");
    await friend.waitForSelector(".scheduleCard.next:has-text('Captain')");
    assert.equal(
      await friend.innerText(".playerDashboard h1"),
      lang === "ja" ? "上達の記録" : "My progress",
    );
    assert.equal(
      await friend.innerText('.practiceGoal a[href="#players"]'),
      lang === "ja" ? "練習相手を探す" : "Find a hitting partner",
    );
    await friend.layout();
    await friend.clock.setFixedTime(new Date("2099-03-28T04:00:00Z"));
    await friend.reload();
    await friend
      .locator("[data-progress=log][data-id='" + id + "']")
      .first()
      .click();
    assert.equal(await friend.inputValue("#log-session [name=minutes]"), "90");
    for (const [key, expected] of Object.entries({
      hour: "10:00",
      venue: "Yoga",
      partner: "Captain",
      format: "singles",
      date: "2099-03-28",
    })) {
      assert.equal(
        await friend.inputValue("#log-session [name=" + key + "]"),
        expected,
      );
    }
    await friend.layout();
    await friend.fill("#log-session [name=note]", "Private practice note");
    await friend.click("#log-session button.primary");
    await friend
      .locator(".personalMonth [data-progress=rematch]")
      .first()
      .click();
    // The unified editor opens after checking the signed-in draft owner.
    // v22 has a synchronous game dialog with different privacy fields.
    const editor = friend.locator("#gameform:visible, #session-create:visible");
    await editor.waitFor();
    const unified = (await editor.getAttribute("id")) === "session-create";
    assert.equal(
      unified,
      await friend.evaluate(() => typeof startRematchDraft === "function"),
    );
    const expectedFields = {
      hour: "10:00",
      duration: "90",
      format: "singles",
      ...(unified
        ? {
            visibility: "unlisted",
            courtStatus: "pending",
            meeting: "",
            reserved: "0",
            capacity: "2",
          }
        : { scope: "live", details: "", meeting: "" }),
    };
    for (const [key, expected] of Object.entries(expectedFields))
      assert.equal(
        await editor.locator("[name=" + key + "]").inputValue(),
        expected,
        key,
      );
    assert.notEqual(
      await editor.locator("[name=hostName]").inputValue(),
      "Captain",
    );
    assert.equal(
      await editor
        .locator(unified ? "[name=reserveSelf]" : "[name=booked]")
        .isChecked(),
      false,
    );
    assert.doesNotMatch(
      await editor.evaluate((form) => JSON.stringify([...new FormData(form)])),
      /Private practice note|Captain/,
    );
    if (unified) await friend.open("profile");
    else await friend.keyboard.press("Escape");
    await friend.waitForSelector(".personalMonth strong:text('1.5')");
    await friend.open("profile");
    await friend.waitForSelector(".personalMonth");
    assert.equal(await friend.locator(".focusNote").count(), 0);
    await friend
      .locator(".personalMonth [data-progress=edit-log]")
      .first()
      .click();
    await friend.click("#log-session button[value=video]");
    await friend.waitForSelector("#uploadform:has-text('Captain')");
    assert.equal(await friend.getAttribute("#uploadform", "data-session"), "");
    const original = fileURLToPath(new URL("dist/assets/sample.webm", base));
    await friend
      .locator("#uploadform input[type=file]")
      .setInputFiles(original);
    await friend.click("#uploadform button.primary");
    await friend.waitForSelector(".studioGrid:has-text('Captain')");
    await friend.click("[data-mode=stats]");
    await friend.waitForFunction(
      () => document.querySelector("#own-player")?.duration > 0,
    );
    await friend.click("[data-studio=tag][data-value=winner]");
    await friend.waitForSelector("[data-studio=untag]");
    await friend.click('.studioGrid > .stack:first-child > a[href="#profile"]');
    await friend.waitForSelector('.personalMonth a[href^="#recording/"]');
    await friend.click(".gameOverview [data-progress=pin]");
    await friend.waitForSelector("[data-progress=unpin]");
    await friend.click("[data-progress=choose-drill]");
    await friend.reload();
    await friend.waitForSelector(".practiceGoal .focusNote");
    await friend.waitForSelector("[data-progress=unpin]");
    await friend.click('.gameOverview a[href*="panel=highlight"]');
    // A private browser may retain the pinned moment without the video bytes.
    await friend.waitForSelector(
      "#reattach-recording:visible, #reel-editor:visible",
    );
    const reattach = friend.locator("#reattach-recording");
    if (await reattach.isVisible()) {
      await reattach.setInputFiles(original);
      console.log(lang, width, "reattached the original sample");
    }
    await friend.waitForSelector("#reel-editor:visible");
    assert.equal(
      await friend.getAttribute("[data-mode=highlight]", "aria-pressed"),
      "true",
    );
    await friend.layout();
    await host.clock.setFixedTime(new Date("2099-03-28T04:00:00Z"));
    active = host;
    await host.reload();
    await host.locator(".afterPlaying [data-progress=footage]").first().click();
    await host.waitForSelector("#uploadform:has-text('Friend')");
    await host.keyboard.press("Escape");
    await host.locator(".afterPlaying [data-progress=log]").first().click();
    await host.waitForFunction(
      () =>
        document.querySelector("#log-session [name=partner]")?.value ===
        "Friend",
    );
    await host.keyboard.press("Escape");
    await host.click(".gameOverview [data-a=upload]");
    await host
      .locator("#uploadform input[type=file]")
      .setInputFiles(fileURLToPath(new URL("dist/assets/sample.webm", base)));
    await host.click("#uploadform button.primary");
    await host.click("[data-mode=stats]");
    for (const [at, stroke] of [
      [1, "forehand"],
      [4, "backhand"],
      [7, "backhand"],
    ]) {
      await host.locator("#own-player").evaluate((v, t) => {
        v.pause();
        v.currentTime = t;
      }, at);
      await host.selectOption("#manual-stroke", stroke);
      await host.click("[data-studio=tag][data-value=error]");
    }
    await host.click("[data-progress=filter-stat][data-id='error/backhand']");
    assert.equal(await host.locator("[data-progress=watch-tag]").count(), 2);
    if (process.env.RALLY_SCREENSHOTS && width === 375)
      await host
        .locator("#stats-box")
        .screenshot({ path: ".local/stats-en.png" });
    await host.click("#stats-box [data-progress=save-drill]");
    await host.locator("[data-progress=watch-tag]").last().click();
    await host.waitForFunction(
      () => document.querySelector("#own-player").currentTime >= 4,
    );
    await host.layout();
    await host.open("profile");
    if (process.env.RALLY_SCREENSHOTS && width === 375) {
      await host.waitForSelector(".personalMonth");
      await host.screenshot({ path: ".local/profile-en.png", fullPage: true });
    }
    await host.click("[data-progress=aggregate][data-id=error]");
    assert.equal(await host.locator("#modal a").count(), 3);
    await host.locator("#modal a").last().click();
    await host.waitForSelector("#filter-title");
    assert.equal(await host.locator("[data-progress=watch-tag]").count(), 3);
    await host.layout();
    await host.open("video");
    await host.locator("[data-a=upload]").first().click();
    await host
      .locator("#uploadform input[type=file]")
      .setInputFiles(fileURLToPath(new URL("dist/assets/point-0.webm", base)));
    const format = host.locator("#uploadform [name=matchFormat]");
    await format.selectOption("doubles");
    await host.click("#uploadform button.primary");
    await host.waitForSelector(".rally-format", {state:"attached"});
    assert.equal(await host.inputValue(".rally-format"), "doubles");
    await host.click("[data-mode=stats]");
    await host.waitForFunction(
      () => document.querySelector("#own-player")?.duration > 0,
    );
    await host.click("[data-studio=tag][data-value=winner]");
    await host.waitForSelector("[data-studio=untag]");
    await host.open("profile");
    await host.waitForSelector(".reviewBar");
    assert.equal(await host.locator(".reviewBar").count(), 2);
    assert.equal(await host.locator(".compareGames tbody tr").count(), 2);
    await host.layout();
    if (process.env.RALLY_SCREENSHOTS && width === 375)
      await host.screenshot({
        path: ".local/progress-long.png",
        fullPage: true,
      });
    const session = await host.api("sessions", {
      title: "Morning courts",
      venue: "Local park",
      date: "2099-03-29",
      hostName: "Captain",
      requestKey: crypto.randomUUID(),
      slots: [
        {
          court: "A",
          hour: "08:30",
          duration: 60,
          capacity: 2,
          level: "",
          fee: 0,
          format: "singles",
          reserveSelf: true,
        },
      ],
    });
    await friend.api("sessions/" + session.id + "/join", {
      slot: 0,
      name: "Court partner",
    });
    await host.reload();
    await host.waitForSelector(".scheduleCard.next:has-text('Court partner')");
    await friend.open("profile");
    await friend.waitForSelector(".scheduleCard.next:has-text('Captain')");
    assert.doesNotMatch(
      await friend.innerText(".scheduleCard.next"),
      /Court partner/,
    );
    await host.clock.setFixedTime(new Date("2099-03-29T02:00:00Z"));
    await host.reload();
    await host
      .locator(
        '.afterPlaying [data-progress=log][data-id="' + session.id + '"]',
      )
      .first()
      .click();
    await host.waitForFunction(
      () =>
        document.querySelector("#log-session [name=partner]")?.value ===
        "Court partner",
    );
    assert.equal(await host.inputValue("#log-session [name=hour]"), "08:30");
    await host.click("#log-session button[value=video]");
    assert.equal(
      await host.getAttribute("#uploadform", "data-session"),
      session.id,
    );
    await host.keyboard.press("Escape");
    // Change accounts inside the same tab, including direct guest access
    // to a browser upgraded from the former shared preferences format.
    await host.evaluate(() => {
      const key = "rally-club-demo-v1";
      localStorage.setItem(
        key,
        JSON.stringify({
          ...JSON.parse(localStorage.getItem(key) || "{}"),
          practiceCue: "legacy-private",
        }),
      );
    });
    for (const identity of ["", "Friend" + width, "Captain" + width]) {
      await host
        .context()
        .setExtraHTTPHeaders(
          identity ? { "oai-authenticated-user-id": identity } : {},
        );
      await host.open("account");
      await host.waitForSelector(
        identity ? "#player-settings" : '#player-content a[href^="/signin"]',
      );
      await host.open("profile");
      await host.waitForSelector("#practice-cue input");
      const owner = identity.startsWith("Captain");
      assert.equal(!!(await host.inputValue("#practice-cue input")), owner);
      assert.equal(await host.locator(".reviewBar").count(), owner ? 2 : 0);
      await host.reload();
      await host.waitForSelector("#practice-cue input");
      assert.equal(!!(await host.inputValue("#practice-cue input")), owner);
    }
    assert.deepEqual(errors, []);
    console.log(
      lang,
      width,
      "journal, invite, RSVP, stats, drill and filtered replay passed",
    );
    await host.context().close();
    await friend.context().close();
  }
} catch (e) {
  if (active && !active.isClosed())
    console.error(
      active.url(),
      (await active.locator("body").innerText()).slice(-850),
    );
  throw e;
} finally {
  if (browser) await browser.close();
  if (preview && preview.exitCode === null) preview.kill();
  await rm(temp, { recursive: true, force: true });
}
