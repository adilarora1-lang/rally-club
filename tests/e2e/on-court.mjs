import assert from "node:assert/strict";
import { fixture, visible, submit, layout, action } from "./helpers.mjs";

const unique = () => crypto.randomUUID().slice(0, 8);
const profile = async (api, p, name, level = "5", listed = true) =>
  (await api(p, "profiles/me", { name, level, listed, years: 3 })).profile.id;

export async function findAndPlay(options) {
  const { page, api, go, check } = fixture(options);
  const host = await page(),
    player = await page(),
    visitor = await page();
  const area = "Park " + unique();
  const post = async (visibility, level) =>
    (
      await api(
        host,
        "sessions",
        {
          station: area,
          venue: area,
          title: "Test doubles",
          visibility,
          hostName: "Host",
          date: "2099-03-14",
          meeting: "Entrance",
          booked: true,
          requestKey: crypto.randomUUID(),
          slots: [
            {
              hour: "18:30",
              duration: 90,
              court: "Court 8",
              format: "doubles",
              level,
              fee: 0,
              capacity: 4,
              reserved: 3,
            },
          ],
        },
        201,
      )
    ).id;
  const id = await post("public", "5"),
    other = await post("public", "9"),
    hidden = await post("unlisted", "5");
  await go(player, "play", "#filters");
  await player.fill("#filters [name=area]", area);
  await player.fill("#filters [name=date]", "2099-03-14");
  await player.selectOption("#filters [name=level]", "5");
  const card = (id) => '#public-games a[href^="#session/' + id + '"]';
  const search = player.waitForResponse((r) => {
    const url = new URL(r.url());
    return (
      url.pathname === "/api/sessions/public" &&
      url.searchParams.get("level") === "5" &&
      url.searchParams.getAll("area").includes(area)
    );
  });
  await player.click("#filters button.primary");
  const response = await search;
  assert.equal(response.status(), 200);
  assert.deepEqual(
    (await response.json()).items.map((i) => i.id),
    [id],
  );
  await visible(player, card(id));
  await player.locator(card(other)).waitFor({ state: "detached" });
  assert.ok(
    !(await player.locator("#public-games").innerHTML()).includes(hidden),
  );
  await player.click(card(id));
  await visible(player, action("join", 0));
  await player.fill("#session-player", "Private guest");
  assert.equal(
    (await submit(player, action("join", 0), "/join")).slots[0].mine,
    "confirmed",
  );
  await go(visitor, "session/" + id, action("join", 0));
  assert.doesNotMatch(
    await visitor.locator("main").innerText(),
    /Private guest/,
  );
  assert.equal(
    (await api(visitor, "sessions/" + id)).slots[0].roster,
    undefined,
  );
  const detail = '[data-event="' + id + '"]';
  await go(player, "home", detail);
  const booking = player.locator(detail).first();
  assert.match(await booking.innerText(), /Court 8/);
  const target = async (match) =>
    new URL(
      await booking
        .locator("a[href*='" + match + "']")
        .first()
        .getAttribute("href"),
    );
  const map = await target("google.com/maps"),
    calendar = await target("calendar.google.com");
  assert.equal(map.searchParams.get("destination"), area);
  assert.equal(
    calendar.searchParams.get("dates"),
    "20990314T093000Z/20990314T110000Z",
  );
  assert.ok(calendar.searchParams.get("location").includes(area));
  assert.ok(calendar.searchParams.get("details").includes(id));
  assert.doesNotMatch(decodeURIComponent(calendar.href), /Private guest/);
  for (const event of [id, other, hidden])
    await api(host, "sessions/" + event + "/cancel", {});
  check();
}

export async function sameLevel(options) {
  const { page, go, api, check } = fixture(options);
  const people = await Promise.all(
    ["Me", "Peer", "High", "Private"].map(() => page(crypto.randomUUID())),
  );
  const [a, b, high] = people,
    area =
      "Court " +
      unique().replace(/\d/g, (n) => String.fromCharCode(103 + Number(n)));
  const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const ids = [];
  for (const [i, p] of people.entries()) {
    ids.push(
      await profile(api, p, "Player" + unique(), i === 2 ? "8" : "5", i !== 3),
    );
    await api(
      p,
      "profiles/discovery",
      {
        action: "save",
        area,
        audience: "all",
        preference: "any",
        alerts: false,
        tolerance: 0,
        windows: [
          {
            day: date,
            from: i ? "09:00" : "08:00",
            until: i ? "12:00" : "10:00",
          },
        ],
      },
      i === 3 ? 403 : 200,
    );
  }
  const button = '[data-hit=invite][data-id="' + ids[1] + '"]';
  await go(a, "players", button);
  const cards = a.locator(".hit-person");
  assert.equal(await cards.count(), 1);
  assert.match(await cards.innerText(), /09:00.*10:00/);
  assert.doesNotMatch(await cards.innerText(), /08:00|12:00/);
  await api(a, "profiles/" + ids[3], undefined, 404);
  await submit(a, button, "/profiles/discovery");
  await go(b, "players", "[data-hit=accept]");
  await submit(b, "[data-hit=accept]", "/profiles/discovery");
  for (const p of [a, b])
    assert.deepEqual((await api(p, "games/mine")).items, []);
  assert.deepEqual((await api(high, "profiles/discovery")).inbox, []);
  await api(b, "profiles/discovery", { action: "off" });
  assert.deepEqual(
    (await api(a, "profiles/discovery", { action: "search" })).people,
    [],
  );
  check();
}

export async function friendPrivacy(options) {
  const { page, go, api, check } = fixture(options);
  const a = await page(crypto.randomUUID()),
    b = await page(crypto.randomUUID()),
    outsider = await page(crypto.randomUUID()),
    guest = await page();
  const aid = await profile(api, a, "Alex" + unique()),
    bid = await profile(api, b, "Bo" + unique());
  await profile(api, outsider, "Other" + unique());
  const control = (act, id) =>
    '[data-friend-action="' + act + '"][data-player="' + id + '"]';
  await go(a, "player/" + bid, control("request", bid));
  await submit(a, control("request", bid), "/profiles/friends");
  assert.deepEqual((await api(outsider, "profiles/friends")).items, []);
  await go(b, "friends", control("accept", aid));
  await submit(b, control("accept", aid), "/profiles/friends");
  await go(a, "groups", "[data-progress=edit-group]");
  await a.click("[data-progress=edit-group]");
  const name = "Private group " + unique();
  await a.fill("#circle-form [name=group]", name);
  await a.check("#circle-form [name=friend]");
  await a.click("#circle-form .primary");
  await visible(a, "[data-groups] article");
  const [group] = (await api(a, "circles")).groups;
  assert.equal(group.name, name);
  assert.deepEqual(group.members, [bid]);
  for (const p of [b, outsider])
    assert.deepEqual((await api(p, "circles")).groups, []);
  await api(guest, "circles", undefined, 401);
  await go(b, "friends", control("remove", aid));
  await submit(b, control("remove", aid), "/profiles/friends");
  assert.deepEqual((await api(a, "circles")).groups[0].members, []);
  assert.deepEqual((await api(a, "profiles/friends")).items, []);
  check();
}

export async function startLeague(options) {
  const { page, go, check } = fixture(options);
  const host = await page(),
    spectator = await page();
  await go(host, "league", "#leagueform");
  const names = Array.from("ABCDEFGH", (n) => "Player " + n);
  for (const [field, value] of Object.entries({
    club: "Test club",
    name: "After work",
    date: "2099-04-02",
    people: names.join("\n"),
    player: names[0],
  }))
    await host.fill("#leagueform [name=" + field + "]", value);
  await host.click("#leagueform .primary");
  await visible(host, "[data-a=publishleague]");
  assert.equal(await host.locator("main details").count(), 5);
  assert.match(await host.locator("main").innerText(), /Player A.*Player H/);
  await layout(host, options.lang);
  const { league, invites } = await submit(
    host,
    "[data-a=publishleague]",
    "/api/leagues",
    201,
  );
  assert.ok(invites[7]);
  await go(spectator, "season/" + league.id, 'a[href$="match/r1p1"]');
  const html = await spectator.locator("main").innerHTML();
  assert.ok(!html.includes(invites[7]));
  assert.equal(await spectator.locator("[data-a=claimseat]").count(), 0);
  check();
}

// Representative courts from each operator. Do not follow links or reserve anything.
export async function courtAvailability(options) {
  const { page, go, check } = fixture(options);
  const p = await page(),
    ja = options.lang === "ja",
    writes = [];
  p.on("request", (r) => {
    if (r.method() === "POST") writes.push(new URL(r.url()).pathname);
  });
  await go(p, "play", "main");
  const shortcuts = p.locator(".play-shortcuts");
  assert.equal(await shortcuts.count(), 1, "Play shortcuts missing");
  await p.click("[data-play-go=courts]");
  await visible(p, "#court-query");
  assert.match(
    await p.locator("#court-finder").innerText(),
    ja
      ? /空き状況の取得や施設の予約はできません/
      : /no live court availability/i,
  );
  for (const [jp, en, url, guide = false] of [
    ["豊住庭球場", "Toyozumi Courts", "https://yoyaku.koto-sports.net/"],
    [
      "下丸子公園テニスコート",
      "Shimomaruko Park",
      "https://www.yoyaku.city.ota.tokyo.jp/eshisetsu/menu/Welcome.cgi",
    ],
    [
      "代々木西原公園庭球場",
      "Yoyogi Nishihara Park",
      "https://www.yoyaku.city.shibuya.tokyo.jp/confirm/",
    ],
    [
      "世田谷公園庭球場",
      "Setagaya Park",
      "https://www.city.setagaya.lg.jp/01111/15611.html",
      true,
    ],
    [
      "駒場庭球場",
      "Komaba Courts",
      "https://www.city.meguro.tokyo.jp/kusei/onlineservice/shisetsuyoyaku/index.html",
      true,
    ],
    [
      "有明テニスの森公園",
      "Ariake Tennis Park",
      "https://kouen.sports.metro.tokyo.lg.jp/web/",
    ],
  ]) {
    await p.fill("#court-query", ja ? en : jp);
    const card = p
      .locator(".court-choice")
      .filter({
        has: p.getByRole("heading", { name: ja ? jp : en, exact: true }),
      });
    const link = card.locator("a.court-operator");
    await link.waitFor({ state: "visible", timeout: 4000 });
    assert.equal(await link.getAttribute("href"), url);
    assert.match(
      await link.innerText(),
      guide
        ? ja
          ? /予約案内/
          : /Booking guide/
        : ja
          ? /空き照会/
          : /Check slots/,
    );
    assert.match(await link.getAttribute("rel"), /noreferrer/);
    await layout(p, options.lang);
  }
  await p.fill("#court-query", "Ariake");
  const school = p.locator(".court-choice").filter({ hasText: /BUDDY/i });
  assert.ok(await school.count(), "missing private venue control");
  assert.equal(await school.locator(".court-operator").count(), 0);
  await p.check("#court-linked");
  assert.equal(await school.count(), 0);
  await p.click(
    '.court-choice:has(a[href="https://kouen.sports.metro.tokyo.lg.jp/web/"]) [data-play-go=host]',
  );
  await visible(p, "#session-create");
  const field = (name) => p.inputValue("#session-create [name=" + name + "]");
  assert.equal(await field("venue"), "有明テニスの森公園");
  assert.equal(await field("courtStatus"), "pending");
  assert.equal(await field("visibility"), "unlisted");
  await go(p, "play", ".play-shortcuts");
  await p.click("[data-play-go=players]");
  await visible(p, "#player-discovery");
  await p.click('.play-shortcuts a[href="#league"]');
  await visible(p, "#leagueform");
  assert.deepEqual(writes, []);
  check();
}
