import assert from "node:assert/strict";
import {
  fixture,
  action,
  visible,
  click,
  layout,
  submit,
  waitText,
} from "./helpers.mjs";

export async function runPlayerFlow(options) {
  const { lang, origin, mobile } = options,
    ja = lang === "ja";
  const { page, go, api, check, signIn } = fixture(options);
  const A = crypto.randomUUID(),
    B = crypto.randomUUID();
  const host = await page(A),
    guest = await page(),
    first = await page(B),
    second = await page(A, !mobile);
  const name = "Test " + A.slice(0, 6);
  await guest.goto(origin + "/");
  await visible(guest, "[data-a=lang][data-v=ja][aria-pressed=true]");
  await layout(guest, "ja");
  if (mobile) assert.equal(await guest.locator("#mobile a:visible").count(), 5);
  await click(guest, "[data-a=lang][data-v=en]");
  await layout(guest, "en");
  await go(guest, "account", '#player-content a[href^="/signin"]');
  await api(guest, "profiles/me", {}, 401);
  await go(host, "account", "#player-settings");
  const form = host.locator("#player-settings");
  await form.locator("[name=name]").fill(name);
  await form.locator("[name=years]").fill("4");
  await form.locator("[name=level]").selectOption("5");
  const save = async () =>
    (await submit(host, "#player-settings button", "/profiles/me")).profile;
  const profile = await save();
  assert.equal(profile.listed, 0);
  const path = "profiles/" + profile.id;
  await api(first, path, undefined, 404);
  await form.locator("[name=listed]").check();
  await save();
  assert.equal((await api(first, path)).name, name);
  await form.locator("[name=listed]").uncheck();
  await save();
  await api(first, path, undefined, 404);
  assert.deepEqual(
    (await api(guest, "profiles?q=" + encodeURIComponent(name))).items,
    [],
  );
  await go(second, "account", "#player-settings");
  assert.equal(
    await second.locator("#player-settings [name=name]").inputValue(),
    name,
  );

  const game = {
    station: name,
    hostName: "Hidden host",
    venue: "Local",
    hour: "12:00",
    date: "2099-01-04",
    format: "singles",
    level: "5",
    open: 1,
    fee: 0,
    booked: false,
    duration: 60,
  };
  const create = async (visibility) =>
    (
      await api(
        host,
        "games",
        { ...game, visibility, requestKey: crypto.randomUUID() },
        201,
      )
    ).id;
  const listed = await create("public"),
    unlisted = await create("unlisted");
  const link = (id) => '#public-games a[href="#live/' + id + '"]';
  await go(guest, "play", link(listed));
  assert.equal(await guest.locator(link(unlisted)).count(), 0);
  assert.doesNotMatch(
    await guest.locator("#public-games").innerText(),
    /Hidden host/,
  );
  // Existing one-off links stay usable even though all new invitations use sessions.
  await click(guest, link(listed));
  await visible(guest, "#livejoin");
  assert.equal(await guest.locator('#livegame a[href*="calendar.google"]').count(), 0);
  await go(host, "live/" + listed, "[data-a=livecopy]");
  assert.ok(await host.locator("#livegame button").first().evaluate(b=>b.dataset.a==="livecopy"));
  await click(host, "[data-a=repeatgame]");
  await visible(host, "#gameform[data-repeat]");
  assert.equal(await host.locator("#gameform [name=scope]").inputValue(), "public");
  await click(host, "#modal [data-a=close]");
  await api(host, "games/" + listed + "/cancel", {});
  await api(host, "games/" + unlisted + "/cancel", {});

  await go(host, "session/new", "#session-create");
  await click(host, ".hostExtras summary");
  for (const [key, value] of Object.entries({
    title: name,
    venue: "Test park",
    hostName: "Host",
    date: "2099-01-04",
    court: "A",
    capacity: "1",
  }))
    await host.locator("#session-create [name=" + key + "]").fill(value);
  await click(host, action("add-slot"));
  await host.locator("input[name=court]").nth(1).fill("B");
  await host.locator("input[name=hour]").nth(1).fill("10:00");
  const { id } = await submit(
    host,
    "#session-create button.primary",
    "/api/sessions",
    201,
  );
  const route = "session/" + id,
    resource = "sessions/" + id;
  const badge = '[data-court-slot="0"] .slotBadge';
  async function join(p, n) {
    await go(p, route, action("join", 0));
    await p.locator("#session-player").fill(n);
    return (await submit(p, action("join", 0), "/join")).slots[0];
  }
  assert.equal((await join(first, "First")).mine, "confirmed");
  assert.equal((await join(guest, "Guest")).position, 1);
  await waitText(guest, ".sessionFeedback", "#1");
  assert.equal(
    await guest.locator("[data-roster]," + action("repeat")).count(),
    0,
  );
  await submit(first, action("leave", 0), "/leave");
  await visible(guest, action("accept", 0));
  const held = ja ? "空き枠を確保中" : "A place is held for you";
  await waitText(guest, ".sessionFeedback", held);
  assert.equal(await guest.locator(badge).innerText(), held);
  const card = '[data-event="' + id + '"]';
  await go(guest, "home", card + " [data-offer=accept]");
  assert.equal(
    await guest.locator(".scheduleCard").first().getAttribute("data-event"),
    id,
  );
  await submit(guest, card + " [data-offer=accept]", "/accept");
  await waitText(guest, card + " .slotBadge", ja ? "参加確定" : "Confirmed");
  await go(guest, route, action("leave", 0));
  await signIn(guest, B);
  await go(guest, route, action("claim", 0));
  await submit(guest, action("claim", 0), "/claim");
  await go(
    first,
    "home",
    card + '.next a[href^="https://calendar.google.com"]',
  );
  const calendar = new URL(
    await first
      .locator(card + ' a[href^="https://calendar.google.com"]')
      .getAttribute("href"),
  );
  assert.equal(
    calendar.searchParams.get("dates"),
    "20990104T000000Z/20990104T010000Z",
  );
  assert.equal(calendar.searchParams.get("ctz"), "Asia/Tokyo");
  assert.match(calendar.searchParams.get("location"), /Test park.*A/);
  assert.ok(calendar.searchParams.get("details").includes(id));
  await signIn(guest, undefined);
  await go(guest, route, action("join", 0));
  assert.equal((await api(guest, resource)).slots[0].mine, null);
  await go(first, route, action("leave", 0));
  await go(second, route, action("cancel"));
  await submit(second, action("cancel"), "/cancel");
  await waitText(first, badge, ja ? "受付終了" : "Closed");
  assert.equal(await first.locator(action("leave", 0)).count(), 0);
  await go(first, "home", "#my-live-games details");
  assert.equal(await first.locator(card + ".next").count(), 0);
  check();
}
