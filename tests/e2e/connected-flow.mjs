import assert from "node:assert/strict";
import { action, fixture, layout, submit, visible, click } from "./helpers.mjs";

export async function runConnectedFlow(options) {
  const { lang } = options;
  const { page, go, api, check } = fixture(options);
  const host = await page(crypto.randomUUID()),
    guest = await page();
  await go(host, "home", ".heroActions");
  const requests = [];
  host.on("request", (r) => {
    if (r.method() === "POST") requests.push(r.url());
  });
  for (const step of ["join", "release", "accept", "restart"])
    await click(host, "#session-demo " + action(step));
  await click(host, "[data-a=previewpoint][data-v='2']");
  await host.waitForFunction(
    () => document.querySelector(".exampleReplay video").currentTime > 1,
  );
  assert.equal(requests.length, 0, "Examples must not send bookings or data");
  await click(host, '.heroActions a[href="#video"]');
  await visible(host, ".recordGuide");
  await host.goBack();
  await click(host, '.heroActions a[href="#play"]');
  await visible(host, "#filters");
  await host.goBack();
  for (const [choice, target] of [
    ["[data-a=postgame]", "#gameform"],
    ["[data-a=league]", "#leagueform"],
  ]) {
    await click(host, ".heroActions [data-a=postoptions]");
    await click(host, ".organiseChoices " + choice);
    await visible(host, target);
    await go(host, "home", ".heroActions");
  }
  await click(host, ".heroActions [data-a=postoptions]");
  await click(host, '.organiseChoices a[href="#session/new"]');
  const f = host.locator("#session-create");
  await f.locator("[data-session-ward]").selectOption({ index: 1 });
  const venue = await f
    .locator("#session-directory option")
    .first()
    .getAttribute("value");
  assert.ok(venue);
  for (const [name, value] of Object.entries({
    title: "Private session",
    venue,
    meeting: "Private note",
    hostName: "Private organiser",
    date: "2099-03-21",
    court: "Court " + crypto.randomUUID().slice(0, 5),
    capacity: "2",
  }))
    await f.locator("[name=" + name + "]").fill(value);
  await f.locator("[name=courtStatus]").selectOption("booked");
  await f.locator("[name=format]").selectOption("singles");
  await f.locator("[name=reserveSelf]").check();
  await click(host, action("add-slot"));
  await f.locator("[name=court]").nth(1).fill("Court B");
  await f.locator("[name=hour]").nth(1).fill("10:00");
  await layout(host, lang);
  const { id } = await submit(
    host,
    "#session-create button.primary",
    "/api/sessions",
    201,
  );
  await visible(host, action("publish", 0));
  const details = await api(host, "sessions/" + id);
  assert.equal(details.slots[0].mine, "confirmed");
  assert.equal(details.slots[0].open, 1);
  assert.equal(details.slots[1].mine, null);
  assert.equal(details.slots[0].format, "singles");
  assert.equal(details.booked, true);
  await submit(host, action("publish", 0), "/publish");
  await visible(host, action("revoke", 0));
  const token = (await api(host, "sessions/" + id)).slots[0].spareToken;
  assert.ok(token);
  const selector = '.spareForm[data-token="' + token + '"]';
  await go(guest, "play", selector);
  const privacy = async () => {
    const html = await guest.locator("main").innerHTML();
    assert.ok(!html.includes(id));
    assert.doesNotMatch(html, /Private note|Private organiser|Private session/);
  };
  await privacy();
  await guest.locator("#filters [name=format]").selectOption("doubles");
  await click(guest, "#filters button.primary");
  await guest.locator(selector).waitFor({ state: "detached" });
  await guest.locator("#filters [name=format]").selectOption("singles");
  await click(guest, "#filters button.primary");
  await visible(guest, selector);
  await guest.fill(selector + " input", "Public player");
  await click(guest, selector + " button");
  await visible(guest, ".spareCard [data-spare-action=leave]");
  await layout(guest, lang);
  await privacy();
  const link = await guest
    .locator('.spareCard a[href*="calendar.google"]')
    .getAttribute("href");
  assert.ok(!decodeURIComponent(link).includes(id));
  assert.equal((await api(host, "sessions/" + id)).slots[0].open, 0);
  await click(guest, "[data-spare-action=leave]");
  await guest.locator(".spareCard").waitFor({ state: "detached" });
  await go(host, "session/" + id, action("publish", 0));
  await submit(host, action("publish", 0), "/publish");
  await submit(host, action("revoke", 0), "/revoke");
  await visible(host, action("publish", 0));
  await click(host, action("repeat"));
  assert.equal(
    await host
      .locator("#session-create input[name=reserveSelf]:checked")
      .count(),
    0,
  );
  assert.equal(
    await host.locator("#session-create [name=courtStatus]").inputValue(),
    "",
  );
  await layout(host, lang);
  check();
}

export async function runDiscoveryFlow(options) {
  const { lang } = options;
  const { page, api, go, check } = fixture(options);
  const a = await page(crypto.randomUUID()),
    b = await page(crypto.randomUUID()),
    viewer = await page();
  const area =
    "Yoga " +
    crypto
      .randomUUID()
      .slice(0, 10)
      .replace(/[^a-z]/g, "b");
  const date = new Date(Date.now() + 9 * 3600000 + 86400000 * 4)
    .toISOString()
    .slice(0, 10);
  const day = String(new Date(date + "T00:00:00Z").getUTCDay());
  const game = await api(
    viewer,
    "games",
    {
      date,
      hour: "09:00",
      duration: 60,
      open: 1,
      format: "singles",
      level: "7",
      station: area,
      hostName: "Test",
      visibility: "public",
      booked: false,
      fee: 0,
      requestKey: crypto.randomUUID(),
    },
    201,
  );
  for (const p of [a, b]) {
    await api(p, "profiles/me", {
      name: p === a ? "Aki" : "Ryo",
      years: 6,
      level: "7",
      listed: true,
    });
    await go(p, p === a ? "play" : "players", ".hit-editor summary");
    await click(p, ".hit-editor summary");
    const f = p.locator(".hit-editor form");
    await f.locator("[name=area]").fill(area);
    await f.locator("[name=audience]").selectOption("all");
    if (p === a) await f.locator("[name=repeat]").selectOption(day);
    else await f.locator("[name=date]").fill(date);
    await f.locator("[name=alerts]").check();
    if (p === a) {
      await p.fill("#filters [name=area]", "No matching venue");
      await click(p, "#filters button.primary");
      assert.equal(await f.locator("[name=area]").inputValue(), area);
    }
    await submit(p, ".hit-editor .primary", "/profiles/discovery");
    await visible(p, '.hit-alerts a[href="#live/' + game.id + '"]');
    await layout(p, lang);
  }
  await submit(b, "[data-hit=invite]", "/profiles/discovery");
  await visible(b, "[data-hit=cancel]");
  await go(a, "players", "[data-hit=accept]");
  await submit(a, "[data-hit=accept]", "/profiles/discovery");
  await visible(a, "[data-hit=cancel]");
  assert.equal(
    (await api(b, "profiles/discovery")).inbox[0].status,
    "accepted",
  );
  await submit(a, "[data-hit=off]", "/profiles/discovery");
  await visible(a, ".hit-editor summary");
  assert.equal((await api(b, "profiles/discovery")).inbox.length, 0);
  assert.equal((await api(a, "profiles/discovery")).games.length, 0);
  await api(viewer, "games/" + game.id + "/cancel", {});
  check();
}

import { fileURLToPath } from "node:url";
export async function runScannerFlow(options) {
  const { page, go, check } = fixture(options),
    p = await page(crypto.randomUUID());
  await go(p, "video", "[data-a=upload]");
  await p.locator("[data-a=upload]").first().click();
  const original = fileURLToPath(
    new URL("../../dist/assets/sample.webm", import.meta.url),
  );
  await p.locator("#uploadform input[type=file]").setInputFiles(original);
  const match = p.locator("#uploadform");
  await match.locator("[name=matchFormat]").selectOption("doubles");
  assert.ok(await match.locator("[name=courtView]").isDisabled());
  await match.locator("button.primary").click();
  await visible(p, ".rally-manual");
  assert.equal(await p.inputValue(".rally-format"), "doubles");
  await p.waitForFunction(
    () => document.querySelector("#own-player")?.readyState >= 2,
  );
  await click(p, "[data-rally=scan]");
  await visible(p, "[data-rally=short]");
  await visible(p, ".rally-format:enabled");
  const count = await p.locator(".rally-results select option").count();
  assert.ok(count > 0 && count <= 5, "Expected one to five reviewable moments");
  assert.match(await p.innerText("[data-rally=mine]"), /\(0\)/);
  await click(p, "[data-rally=skip]");
  await click(p, "[data-rally=reviewed]");
  await click(p, "[data-rally=reset]");
  await click(p, "[data-rally=every]");
  await click(p, "[data-rally=correct]");
  await click(p, "[data-rally=assign-partner]");
  await p.reload();
  await visible(p, "[data-rally=reviewed],#reattach-recording");
  // A private browser may persist the scan without storing the original file.
  const reattach = p.locator("#reattach-recording");
  if (await reattach.count()) {
    await reattach.setInputFiles(
      fileURLToPath(new URL("../../dist/assets/point-0.webm", import.meta.url)),
    );
    await p.waitForFunction(
      () => document.querySelector("#reattach-recording")?.files.length === 0,
    );
    await reattach.setInputFiles(original);
  }
  await visible(p, "[data-rally=reviewed]");
  assert.match(await p.innerText("[data-rally=reviewed]"), /\(1\)/);
  await p.selectOption(".rally-format", "singles");
  await p.selectOption(".rally-hand", "right");
  await p.waitForFunction(
    () => document.querySelector("#own-player")?.readyState >= 2,
  );
  await click(p, "[data-rally=court]");
  const canvas = p.locator(".court-guide canvas");
  const rect = await canvas.boundingBox();
  for (const [x, y] of [
    [0.33, 0.2],
    [0.67, 0.2],
    [0.05, 0.95],
    [0.95, 0.95],
  ]) {
    await canvas.click({ position: { x: rect.width * x, y: rect.height * y } });
  }
  await click(p, "[data-rally=apply]");
  await click(p, "[data-rally=pick]");
  await visible(p, "[data-rally=pick]:enabled");
  // Browser tests block external requests, including the pose model.
  await visible(p, ".rally-picker");
  await layout(p, options.lang);
  await click(p, "[data-mode=stats]");
  assert.equal(
    await p.locator(".tagList [data-progress=watch-tag]").count(),
    0,
  );
  await click(p, "[data-studio=tag][data-value=fault]");
  await visible(p, ".tagList [data-progress=watch-tag]");
  console.log("Manual fallback, reviewed clips", count);
  check();
}
