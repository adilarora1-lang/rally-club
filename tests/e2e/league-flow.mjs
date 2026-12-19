import assert from "node:assert/strict";
import { fixture, click, submit, visible, layout } from "./helpers.mjs";

// No delivery provider. Follow the seat link locally in a separate cookie jar.
export async function runLeagueFlow(options) {
  const { page, api, go, check } = fixture(options);
  const host = await page(),
    opponent = await page(),
    viewer = await page();
  const id = crypto.randomUUID(),
    season = "season/" + id;
  const players = Array.from("ABCDEFGH", (n) => "Player " + n);
  const { invites } = await api(
    host,
    "leagues",
    {
      id,
      name: "Local season",
      club: "Local club",
      date: "2099-01-04",
      people: players,
      player: players[0],
    },
    201,
  );
  await go(
    opponent,
    season + "?seat=7&invite=" + invites[7],
    "[data-a=claimseat]",
  );
  await submit(opponent, "[data-a=claimseat]", "/join");
  await opponent.waitForURL((u) => u.hash === "#" + season);
  const match = 'a[href$="match/r1p1"]';
  await go(host, season, match);
  await click(host, match);
  await click(host, "[data-a=score]");
  await host.locator("#scoreform [name=sets]").fill("6-4 6-3");
  const pending = await submit(host, "#scoreform button", "/score");
  assert.equal(pending.results.r1p1.confirmed, false);
  assert.equal(await host.locator("[data-a=leagueconfirm]").count(), 0);
  await go(viewer, season, match);
  const standings = () =>
    viewer
      .locator("#main table tbody tr")
      .evaluateAll((rows) =>
        rows.map((row) => Array.from(row.cells, (c) => c.textContent)),
      );
  const before = await standings();
  assert.equal(before.length, 8);
  assert.ok(before.every(([, , w, l]) => w === "0" && l === "0"));
  await click(viewer, match);
  await visible(viewer, "#main h1");
  assert.equal(
    await viewer.locator("[data-a=leagueconfirm],[data-a=score]").count(),
    0,
  );
  await go(opponent, season, match);
  await click(opponent, match);
  await visible(opponent, "[data-a=leagueconfirm]");
  await layout(opponent, options.lang);
  const final = await submit(opponent, "[data-a=leagueconfirm]", "/confirm");
  assert.equal(final.results.r1p1.confirmed, true);
  await go(viewer, season, match);
  const after = await standings();
  assert.deepEqual(after[0].slice(1), [players[0], "1", "0"]);
  assert.deepEqual(after.find((row) => row[1] === players[7]).slice(2), [
    "0",
    "1",
  ]);
  check();
}
