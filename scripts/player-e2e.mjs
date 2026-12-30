// Node 24. Build first. See tests/e2e/README.md for browser setup.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPlayerFlow } from "../tests/e2e/player-flow.mjs";
import { runCoachHandFlow } from "../tests/e2e/coach-hand-flow.mjs";
import { runCoachFlow } from "../tests/e2e/coach-flow.mjs";
import { runNetReviewFlow } from "../tests/e2e/net-review-flow.mjs";
import { runVideoFlow } from "../tests/e2e/video-flow.mjs";
import { runLeagueFlow } from "../tests/e2e/league-flow.mjs";
import { runFocusFlow } from "../tests/e2e/focus-flow.mjs";

import {
  runConnectedFlow,
  runDiscoveryFlow,
  runScannerFlow,
} from "../tests/e2e/connected-flow.mjs";

import { runVenueFlow, runPlacesFlow } from "../tests/e2e/venue-flow.mjs";

import { runGameAlertsFlow } from "../tests/e2e/game-alerts-flow.mjs";

import {runProfileClipsFlow} from "../tests/e2e/profile-clips-flow.mjs";

import { runCourtFlow } from "../tests/e2e/play-courts-flow.mjs";

import { runImproveFlow } from "../tests/e2e/improve-flow.mjs";

import { runSocialFlow, runTeamGameFlow } from "../tests/e2e/social-flow.mjs";

const flows = {
  profileclips: runProfileClipsFlow,
  courts: runCourtFlow,
  improve: runImproveFlow,
  social: runSocialFlow,
  team: runTeamGameFlow,
  alerts: runGameAlertsFlow,
  venue: runVenueFlow,
  places: runPlacesFlow,
  connected: runConnectedFlow,
  scanner: runScannerFlow,
  discovery: runDiscoveryFlow,
  focus: runFocusFlow,
  league: runLeagueFlow,
  video: runVideoFlow,
  coachhand: runCoachHandFlow,
  coach: runCoachFlow,
  netreview: runNetReviewFlow,
  player: runPlayerFlow,
};
const available = {
  ...flows,
  ...await import("../tests/e2e/on-court.mjs"),
  ...await import("../tests/e2e/player-audiences.mjs"),
};
const filter = process.env.E2E_FLOW;
if (filter && filter.split(",").some((key) => !Object.hasOwn(available, key)))
  throw Error("Unknown E2E_FLOW");
const selected = filter
  ? filter.split(",").map((key) => available[key])
  : Object.values(flows);

const playwright = createRequire(import.meta.url)("playwright");
const engines = process.argv.slice(2);
if (!engines.length) engines.push("chromium");
for (const name of engines)
  if (!["chromium", "chrome", "webkit"].includes(name))
    throw Error("Use chromium, chrome or webkit");
const port = Number(process.env.E2E_PORT || 43224);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error("Invalid E2E_PORT");
const origin = "http://127.0.0.1:" + port;
const root = new URL("../", import.meta.url);
const temp = await mkdtemp(join(tmpdir(), "rally-player-"));
let preview;
try {
  // Use the real preview unmodified. Its relative .local directory lives only in this run.
  await mkdir(join(temp, "scripts"));
  await mkdir(join(temp, "dist/server"), { recursive: true });
  await writeFile(
    join(temp, "package.json"),
    JSON.stringify({ type: "module" }),
  );
  for (const path of ["scripts/preview.mjs", "dist/server/index.js"])
    await copyFile(new URL(path, root), join(temp, path));
  await cp(new URL("drizzle", root), join(temp, "drizzle"), {
    recursive: true,
  });
  preview = spawn(process.execPath, ["scripts/preview.mjs", String(port)], {
    cwd: temp,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(preview, "exit");
  // Never attach to a running preview or send synthetic identities to a different server.
  await Promise.race([
    once(preview.stdout, "data").then(([data]) => {
      if (!data.toString().includes("Preview: " + origin))
        throw Error("Unexpected preview address");
    }),
    exited.then(() => {
      throw Error("Isolated preview failed to start");
    }),
  ]);
  for (const name of engines) {
    const browser =
      name === "chrome"
        ? await playwright.chromium.launch({ channel: "chrome" })
        : await playwright[name].launch();
    try {
      console.log(name, browser.version());
      for (const mobile of [true, false])
        for (const lang of ["ja", "en"]) {
          if (process.env.E2E_SMOKE === "1" && (!mobile || lang !== "en"))
            continue;
          await Promise.all(
            selected.map(async (flow) => {
              const label = [
                name,
                mobile ? "375x812" : "1440x900",
                lang,
                flow.name,
              ].join(" ");
              try {
                await flow({ browser, origin, mobile, lang });
                console.log("PASS", label);
              } catch (error) {
                console.error("FAIL", label, error);
                process.exitCode = 1;
              }
            }),
          );
          await Promise.all(browser.contexts().map((c) => c.close()));
        }
    } finally {
      await browser.close();
    }
  }
} finally {
  if (
    preview?.pid &&
    preview.exitCode === null &&
    preview.signalCode === null
  ) {
    const done = once(preview, "exit");
    preview.kill();
    await done;
  }
  await rm(temp, { recursive: true, force: true });
}
