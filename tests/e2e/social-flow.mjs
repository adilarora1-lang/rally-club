import assert from "node:assert/strict";
import { fixture, layout, visible, submit } from "./helpers.mjs";

export async function runSocialFlow(options) {
  const { page, api, go, check } = fixture(options);
  const a = await page(crypto.randomUUID()),
    b = await page(crypto.randomUUID()),
    guest = await page();
  const unique = crypto.randomUUID().slice(0, 8);
  const profile = (p, name) =>
    api(p, "profiles/me", { name: name + unique, level: "6", years: 3, listed: true });
  const self = await profile(a, "Ace"),
    other = await profile(b, "Volley");
  const social = "/api/profiles/social",
    friends = "/api/profiles/friends";
  const btn = (action) => '[data-social="' + action + '"]';
  await go(a, "share?view=players", "#social-search");
  assert.equal(await a.inputValue("#social-search select"), "6");
  const target = '[data-player="' + other.profile.id + '"]';
  await submit(a, target + "[data-friend-action=request]", friends);
  await visible(a, target + "[data-friend-action=cancel]");
  await go(b, "share?view=friends", "[data-friend-action=accept]");
  await submit(b, "[data-friend-action=accept]", friends);
  await b.locator("[data-friend-action=accept]").waitFor({ state: "detached" });
  await a.evaluate((scope) => {
    localStorage.setItem(
      "rally-practice/" + scope,
      JSON.stringify({
        logs: [
          { date: "2026-01-01", result: "win", minutes: 90, note: "sensitive", opponent: "private" },
          { date: "2026-01-02", result: "loss", minutes: 30 },
        ],
      }),
    );
  }, self.library);
  await go(a, "share", ".social-compose");
  const writes = [];
  a.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith(social)) writes.push(r.postDataJSON());
  });
  const message = "ナイス！ Great rally " + unique;
  async function compose(audience, message) {
    await a.click(".social-compose summary");
    assert.equal(await a.inputValue("#social-draft [name=audience]"), "");
    assert.equal(await a.locator("#social-draft :checked[type=checkbox]").count(), 0);
    await a.fill("#social-draft textarea", message);
    await a.check("#social-draft [name=wins]");
    await a.selectOption("#social-draft [name=audience]", audience);
    await a.click("#social-draft button");
    await visible(a, btn("publish"));
    await layout(a, options.lang);
    assert.equal(await a.locator("#social-preview .social-stats strong").innerText(), "1");
  }
  await compose("friends", message);
  await a.click(btn("edit"));
  assert.equal(await a.inputValue("#social-draft textarea"), message);
  await a.click("#social-draft button");
  assert.equal(writes.length, 0);
  const first = await submit(a, btn("publish"), social);
  assert.deepEqual(writes[0].content, { text: message, month: "2026-01", wins: 1 });
  await visible(a, btn("revoke"));
  await go(b, "player/" + self.profile.id, '#player-content a[href*="view=author"]');
  await b.click('#player-content a[href*="view=author"]');
  await visible(b, '[data-post="' + first.id + '"]');
  await submit(b, "[data-kind=clap]", social);
  await visible(b, "[data-kind=clap][aria-pressed=true]");
  await go(guest, "share?view=author&author=" + self.profile.id, "#social nav");
  assert.ok(!(await guest.locator("#social").innerText()).includes(message));
  await go(a, "share?view=teams", "#new-team");
  await a.fill("#new-team input", "Court crew");
  const team = await submit(a, "#new-team button", social);
  await visible(a, "[data-invite]");
  await a.selectOption("[data-invite] select", other.profile.id);
  await submit(a, "[data-invite] button", social);
  await go(b, "share?view=teams", btn("accept"));
  await submit(b, btn("accept"), social);
  await visible(b, '#social a[href*="view=team&"]');
  await go(a, "share?view=team&team=" + team.id, ".social-compose");
  await compose(team.id, "Team " + unique);
  const shared = await submit(a, btn("publish"), social);
  await b.click('#social a[href*="view=team&"]');
  await visible(b, '[data-post="' + shared.id + '"]');
  await layout(b, options.lang);
  await go(a, "share?view=teams", btn("remove"));
  await submit(a, btn("remove"), social);
  await b.reload();
  await visible(b, "#social nav");
  assert.equal(await b.locator("[data-post]").count(), 0);
  await go(a, "share", ".social-compose");
  await compose("public", message);
  const pub = await submit(a, btn("publish"), social);
  const post = '[data-post="' + pub.id + '"]';
  await visible(a, post);
  await go(guest, "share", post);
  await submit(a, post + " " + btn("revoke"), social);
  await guest.reload();
  await visible(guest, "#social nav");
  assert.equal(await guest.locator(post).count(), 0);
  check();
}

export async function runTeamGameFlow(options) {
  const { page, api, go, check } = fixture(options);
  const captain = await page(crypto.randomUUID()),
    host = await page(crypto.randomUUID());
  const profile = async (p, name) =>
    (await api(p, "profiles/me", { name, level: "5", years: 2, listed: true })).profile.id;
  const a = await profile(captain, "Captain"),
    b = await profile(host, "Host");
  await api(host, "profiles/friends", { id: a, action: "request" });
  await api(captain, "profiles/friends", { id: b, action: "accept" });
  const path = "profiles/social";
  const { id } = await api(captain, path, { action: "create", actor: a, name: "Friday tennis" });
  await api(captain, path, { action: "invite", actor: a, id, player: b });
  await api(host, path, { action: "accept", actor: b, id });
  const start = '#social a[href="#session/new?team=' + id + '"]';
  await go(host, "session/new", "#session-create");
  await host.fill("#session-create [name=venue]", "Unrelated draft");
  await go(host, "share?view=teams", start);
  await host.click(start);
  await visible(host, "[data-team-recipients]");
  assert.match(await host.innerText("[data-team-recipients]"), /Captain/);
  assert.equal(await host.inputValue("#session-create [name=venue]"), "");
  assert.equal(await host.inputValue("#session-create [name=visibility]"), "unlisted");
  assert.ok(await host.locator("#session-create [name=visibility]").isDisabled());
  await host.fill("#session-create [name=venue]", "Yoga");
  await host.fill("#session-create [name=date]", "2099-05-01");
  await host.reload();
  await visible(host, "[data-team-recipients]");
  assert.equal(await host.inputValue("#session-create [name=venue]"), "Yoga");
  await layout(host, options.lang);
  const game = await submit(host, "#session-create [type=submit]", "/api/sessions", 201);
  assert.equal(game.invited, 1);
  const target = 'a[href="#session/' + game.id + '"]';
  await go(captain, "home", "#team-game-inbox " + target);
  await captain.click("#team-game-inbox " + target);
  await visible(captain, "#court-session .sessionChoices");
  await go(captain, "share?view=team&team=" + id, "#social " + target);
  await layout(captain, options.lang);
  await go(host, "session/new", "#session-create");
  assert.equal(await host.inputValue("#session-create [name=venue]"), "Unrelated draft");
  check();
}
