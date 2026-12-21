import assert from "node:assert/strict";
import { fixture, layout, visible, action, submit } from "./helpers.mjs";
export const now = Date.parse("2026-12-20T14:00:00+09:00");
const form = "#session-create";
const input = (p, name) => p.locator(form + " [name=" + name + "]").first();
const value = (p, name) => input(p, name).inputValue();
const toggle = (p, lang) =>
  p
    .locator("[data-a=lang][data-v=" + lang + "]")
    .first()
    .click();
async function reveal(field) {
  await field.evaluate((el) => {
    for (let e = el.parentElement; e; e = e.parentElement)
      if (e.tagName === "DETAILS") e.open = true;
  });
}
async function fill(p, fields) {
  for (const [name, text] of Object.entries(fields)) {
    const field = input(p, name);
    await reveal(field);
    await field.fill(text);
  }
}
const data = {
  title: "Draft tennis",
  venue: "Test park",
  court: "Court 7",
  hostName: "Test host",
  date: "2026-12-21",
  hour: "16:00",
  capacity: "4",
  fee: "700",
};
async function retained(p) {
  for (const [name, text] of Object.entries(data))
    assert.equal(await value(p, name), text, "lost " + name);
}
function event(fields = {}, overrides = {}) {
  return {
    title: "Hidden title",
    venue: "Spare Park",
    station: "Yoga",
    date: "2026-12-21",
    hostName: "Hidden host",
    meeting: "Hidden note",
    booked: true,
    requestKey: crypto.randomUUID(),
    slots: [
      {
        hour: "16:00",
        duration: 60,
        court: "A",
        level: "5",
        capacity: 1,
        format: "singles",
        fee: 0,
        ...overrides,
      },
    ],
    ...fields,
  };
}
export async function auditBrowser(options, report) {
  const { lang } = options;
  const { page, go, api, check, signIn } = fixture(options);
  async function open(account) {
    const p = await page(account);
    await p.clock.setFixedTime(new Date(now));
    p.setDefaultTimeout(4500);
    return p;
  }
  async function createPage(account) {
    const p = await open(account);
    await go(p, "session/new", form);
    return p;
  }
  const defaults = async () => {
    const p = await createPage();
    const date = await value(p, "date"),
      hour = await value(p, "hour");
    assert.ok(
      Date.parse(date + "T" + hour + ":00+09:00") > now,
      "past default " + date + " " + hour + " at 14:00 JST",
    );
    assert.equal(await value(p, "fee"), "0");
  };
  const draftLanguage = async () => {
    const p = await createPage();
    await fill(p, data);
    for (const next of [lang === "ja" ? "en" : "ja", lang]) {
      await toggle(p, next);
      await visible(p, form);
      await layout(p, next);
      await retained(p);
    }
  };
  const draftBack = async () => {
    const p = await createPage();
    await fill(p, data);
    await p.evaluate(() => {
      location.hash = "session/demo";
    });
    await visible(p, "#session-demo");
    await p.goBack();
    await visible(p, form);
    await retained(p);
  };
  const draftOwner = async () => {
    const p = await createPage(crypto.randomUUID());
    await fill(p, data);
    await p.reload();
    await visible(p, form);
    await retained(p);
    await signIn(p, crypto.randomUUID());
    await go(p, "account", "#player-settings");
    await go(p, "session/new", form);
    for (const name of ["title", "venue", "court", "hostName"])
      assert.notEqual(
        await value(p, name),
        data[name],
        "another account saw " + name,
      );
  };
  const validateDraft = async () => {
    const p = await createPage();
    await fill(p, {date:"2026-12-20", hour:"12:00", hostName:"Organiser", station:"Yoga"});
    await p.locator(form + " button.primary").press("Enter");
    await visible(p, "#host-issue");
    assert.equal(await input(p,"hour").getAttribute("aria-invalid"), "true");
    assert.equal(await p.evaluate(() => document.activeElement.name), "hour");
    await input(p,"hour").fill("18:00");
    assert.equal(await p.locator("#host-issue").count(), 0);
    await p.click(action("add-slot"));
    await toggle(p, lang === "ja" ? "en" : "ja");
    await visible(p, form);
    const hours = p.locator(form + " [name=hour]");
    assert.equal(await hours.count(), 2);
    assert.equal(await hours.nth(1).inputValue(), "19:00");
    await p.click(action("discard"));
    await p.waitForFunction(() => document.querySelectorAll("#session-create [name=hour]").length === 1);
    assert.equal(await value(p, "station"), "");
    await p.reload();
    await visible(p, form);
    assert.equal(await value(p, "station"), "");
    assert.equal(await hours.count(), 1);
  };
  const hostFlow = async () => {
    const p = await open();
    await go(p, "home", ".heroActions");
    const start = p.locator(
      '.heroActions a[href="#session/new"],.heroActions [data-a=postoptions],.heroActions [data-a=postgame]',
    );
    assert.equal(
      await start.count(),
      1,
      "missing or ambiguous Home hosting action",
    );
    await start.click();
    await visible(p, form + ", .organiseChoices, #gameform");
    if (await p.locator(".organiseChoices:visible").count()) {
      assert.equal(
        await p.locator(".organiseChoices [data-a=postgame]").count(),
        0,
        "still offers a second no-queue game form",
      );
      await p.locator('.organiseChoices a[href="#session/new"]').click();
    }
    await visible(p, form);
    for (const name of [
      "visibility",
      "station",
      "reserved",
      "reserveSelf",
      "waitlist",
    ])
      assert.ok(await input(p, name).count(), "missing " + name);
    const audience = p.locator(form + " [name=visibility]");
    const choices = await audience.evaluateAll((nodes) =>
      nodes.flatMap((n) =>
        n.options ? [...n.options].map((o) => o.value) : [n.value],
      ),
    );
    assert.deepEqual(choices.sort(), ["public", "unlisted"]);
    assert.equal(
      await audience.evaluateAll(
        (nodes) =>
          nodes.find((n) => n.checked || n.tagName === "SELECT")?.value,
      ),
      "unlisted",
    );
    const wait = input(p, "waitlist");
    assert.equal(await wait.isChecked(), true);
    await fill(p, {
      title: "One court",
      station: "Yoga",
      hostName: "Test host",
      date: data.date,
      hour: "16:00",
      capacity: "4",
      reserved: "2",
    });
    const self = input(p, "reserveSelf");
    await reveal(self);
    await self.check();
    // Leave venue and court pending. Confirm fallback values in the actual Worker response.
    const { id } = await submit(
      p,
      form + " button.primary",
      "/api/sessions",
      201,
    );
    const path = "sessions/" + id,
      route = "session/" + id;
    const host = await api(p, path);
    assert.ok(host.title && host.venue && host.slots[0].court);
    assert.equal(host.station, "Yoga");
    assert.equal(host.visibility, "unlisted");
    assert.equal(host.waitlist, true);
    assert.equal(host.booked, false);
    assert.equal(host.slots[0].open, 1);
    assert.equal(host.slots[0].mine, "confirmed");
    const a = await open(),
      b = await open();
    for (const [person, name, status] of [
      [a, "First", "confirmed"],
      [b, "Next", "waiting"],
    ]) {
      await go(person, route, action("join", 0));
      await person.fill("#session-player", name);
      const joined = await submit(person, action("join", 0), "/join");
      assert.equal(joined.slots[0].mine, status);
      assert.equal(joined.slots[0].roster, undefined);
    }
    await visible(b, action("leave", 0));
    assert.equal(await b.locator('#court-session a[href*="calendar.google"]').count(), 0);
    assert.equal(await a.locator(action("location")).count(), 0);
    await p.click(action("location"));
    await p.fill("#session-location [name=venue]", "Updated park");
    await p.selectOption("#session-location [name=courtStatus]", "booked");
    await p.fill("#session-location [name=court]", "Court 9");
    const updated = await submit(p, "#session-location button[type=submit]", "/location");
    assert.equal(updated.slots[0].open, 0);
    assert.equal(updated.slots[0].waiting, 1);
    assert.equal(updated.booked, true);
    await go(a, "home", '[data-event="' + id + '"]');
    const card = a.locator('[data-event="' + id + '"]').first();
    assert.match(await card.innerText(), /Updated park/);
    assert.match(await card.innerText(), /Court 9/);
    const calendar = new URL(await card.locator('a[href*="calendar.google"]').getAttribute("href"));
    assert.match(calendar.searchParams.get("location"), /Updated park.*Court 9/);
    assert.equal(calendar.searchParams.get("ctz"), "Asia/Tokyo");
    assert.ok(calendar.searchParams.get("details").includes(id));
    await go(a, route, action("leave", 0));
    await submit(a, action("leave", 0), "/leave");
    await go(b, route, action("accept", 0));
    const accepted = await submit(b, action("accept", 0), "/accept");
    assert.equal(accepted.slots[0].mine, "confirmed");
    await go(p, "session/new", form);
    assert.notEqual(
      await value(p, "title"),
      "One court",
      "successful draft remained",
    );
  };
  const inventory = async () => {
    const h = await open(),
      viewer = await open();
    const { id } = await api(h, "sessions", event(), 201);
    await api(h, "sessions/" + id + "/publish", { slot: 0, confirmed: true });
    const listing = await api(viewer, "sessions/spares");
    assert.equal(listing.items.length, 1);
    const token = listing.items[0].token;
    assert.ok(token);
    const safe = async (p) => {
      const html = await p.locator("main").innerHTML();
      assert.ok(
        !html.includes(id),
        "private session identifier in public page",
      );
      assert.doesNotMatch(html, /Hidden (note|title|host)/);
      await layout(p, lang);
    };
    await report("SPARE finder positive control", async () => {
      await go(viewer, "play", "main");
      await visible(viewer, '[data-token="' + token + '"]');
      await safe(viewer);
    });
    await report("SPARE Home when this is the only place", async () => {
      await go(viewer, "home", ".heroActions");
      await viewer
        .getByText("Spare Park", { exact: false })
        .first()
        .waitFor({ state: "visible" });
      assert.doesNotMatch(
        await viewer.locator("main").innerText(),
        /No open games right now|現在、募集中のゲームはありません/,
      );
      await safe(viewer);
    });
    await report("FILTER Home doubles retained in finder", async () => {
      await go(viewer, "home", "[data-a=featured][data-v=doubles]");
      await viewer.click("[data-a=featured][data-v=doubles]");
      await viewer.click('.homeShelf a[href="#play"]');
      await visible(viewer, "#filters");
      assert.equal(
        await viewer.inputValue("#filters [name=format]"),
        "doubles",
        "format was reset",
      );
    });
    const pub = await api(
      h,
      "sessions",
      event(
        {
          visibility: "public",
          title: "Open doubles",
          venue: "Early Park",
          station: "Early Park",
          meeting: "Main gate",
          hostName: "Public host",
          slots: [
            event({}, {hour:"18:00", court:"A", format:"doubles", capacity:4}).slots[0],
            event({}, {hour:"15:00", court:"B", format:"doubles", capacity:4}).slots[0],
          ],
        },
      ),
      201,
    );
    for (const route of ["home", "play"])
      await report(
        "PUBLIC " + route + " mixed inventory, privacy and exact court booking",
        async () => {
          const p = await open();
          await go(p, route, "main");
          const link = p.locator('main a[href="#session/' + pub.id + '?slot=1"]');
          await link.first().waitFor({ state: "visible" });
          await p
            .getByText("Spare Park", { exact: false })
            .first()
            .waitFor({ state: "visible" });
          const text = await p.locator("main").innerText();
          assert.ok(
            text.includes("Early Park") &&
              text.indexOf("Early Park") < text.indexOf("Spare Park"),
            "public game must precede the later spare",
          );
          await safe(p);
          await link.first().click();
          await visible(p, '.selectedSlot[data-court-slot="1"]');
          await visible(p, action("join", 1));
          await p.fill("#session-player", "Finder guest");
          const booked = await submit(p, action("join", 1), "/join");
          assert.equal(booked.slots[1].mine, "confirmed");
          assert.equal(booked.slots[0].mine, null);
          assert.equal(await p.locator("[data-roster]").count(), 0);
        },
      );
    await report("PUBLIC post, bilingual search and last place without a queue", async () => {
      const organiser = await createPage();
      await fill(organiser, {
        station: "用賀駅", hostName: "Test organiser", venue: "世田谷テニスコート",
        date: data.date, hour: "19:00", capacity: "4", reserved: "2", fee: "900",
      });
      await input(organiser,"reserveSelf").check();
      await input(organiser,"waitlist").uncheck();
      await input(organiser,"level").selectOption("5");
      await input(organiser,"visibility").selectOption("public");
      await input(organiser,"courtStatus").selectOption("booked");
      const listed = await submit(organiser, form + " button.primary", "/api/sessions", 201);
      await visible(organiser, action("location"));
      assert.equal(await organiser.locator(action("publish",0)).count(), 0);
      const publicLink = await organiser.locator('.sessionShare a[href*="line.me"]').getAttribute("href");
      assert.equal(new URL(publicLink).searchParams.get("url"), options.origin + "/#session/" + listed.id);
      const finder = await open();
      await go(finder, "play", "#filters");
      await finder.fill("#filters [name=area]", lang === "ja" ? "用賀" : "Yoga Station");
      await finder.fill("#filters [name=date]", data.date);
      for (const [name, choice] of Object.entries({format:"doubles",when:"evening",level:"6",flex:"1"}))
        await finder.selectOption("#filters [name="+name+"]", choice);
      await finder.click("#filters button.primary");
      const results = finder.locator("#public-games .finder-row");
      await finder.locator("#public-games .finder-count").waitFor();
      assert.equal(await results.count(), 1);
      assert.match(await results.innerText(), /19:00–20:00/);
      await results.locator('a[href="#session/'+listed.id+'?slot=0"]').click();
      await visible(finder, action("join",0));
      await finder.fill("#session-player","Fourth");
      const booked = await submit(finder,action("join",0),"/join");
      assert.equal(booked.slots[0].mine,"confirmed");
      assert.equal(booked.waitlist,false);
      const late = await open();
      await go(late,"session/"+listed.id,'[data-court-slot="0"]');
      assert.equal(await late.locator(action("join",0)).count(),0);
      assert.equal(await late.locator('a[href*="calendar.google"]').count(),0);
      assert.equal(await late.locator('.queueHelp').isVisible(),false);
      assert.ok(!(await api(late,"sessions/public")).items.some(item=>item.id===listed.id));
    });
  };
  // The only public data comes from inventory. Other cases have independent cookies and create no listings.
  await Promise.all([
    report("TIME default at 14 JST", defaults),
    report("DRAFT keyboard validation, multi-slot language switch and discard", validateDraft),
    report("DRAFT toggle", draftLanguage),
    report("DRAFT Back", draftBack),
    report("DRAFT reload and identity change", draftOwner),
    report("HOST Home to acceptance", hostFlow),
    inventory(),
  ]);
  await report("RUNTIME no uncaught page errors", async () => check());
}
