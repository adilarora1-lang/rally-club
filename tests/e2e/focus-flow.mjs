import assert from "node:assert/strict";
import { fixture, visible, waitText } from "./helpers.mjs";

// Candidate privacy check. A new player must not inherit a previous player's
// editable practice focus just because they use the same browser.
export async function runFocusFlow(options) {
  const { page, signIn, go, check } = fixture(options);
  const account = crypto.randomUUID();
  const p = await page(account);
  const cue = "Test focus " + crypto.randomUUID().slice(0, 6);
  const field = "#practice-cue [name=cue]";
  const read = async (who, reload) => {
    await signIn(p, who);
    const identity = who
      ? "#player-settings"
      : '#player-content a[href^="/signin"]';
    if (reload) await go(p, "account", identity);
    else {
      await p.evaluate(() => {
        location.hash = "account";
      });
      await visible(p, identity);
    }
    await p.evaluate(() => {
      location.hash = "profile";
    });
    await visible(p, field);
    if (reload) {
      await p.reload();
      await visible(p, field);
    }
    return p.locator(field).inputValue();
  };
  assert.equal(await read(account, true), "");
  await p.locator(field).fill(cue);
  await p.locator("#practice-cue button:first-child").click();
  await waitText(
    p,
    "#practice-cue [role=status]",
    options.lang === "ja" ? "保存しました" : "Focus saved",
  );
  const other = crypto.randomUUID();
  const failures = [];
  for (const reload of [false, true]) {
    const mode = reload ? "reload" : "same tab";
    for (const [name, id, expected] of [
      ["A", account, cue],
      ["guest", undefined, ""],
      ["B", other, ""],
      ["A again", account, cue],
    ]) {
      if ((await read(id, reload)) !== expected)
        failures.push(mode + " " + name);
    }
  }
  check();
  assert.deepEqual(
    failures,
    [],
    "Wrong practice focus for " + failures.join(", "),
  );
}
