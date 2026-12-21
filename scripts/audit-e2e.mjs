// Standalone audit runner. Never connects to an existing preview or real service.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditBrowser, now } from "../tests/e2e/audit-browser.mjs";

const pw = createRequire(import.meta.url)("playwright");
const engines = process.argv.slice(2);
if (!engines.length) engines.push("chromium");
const port = Number(process.env.E2E_PORT || 43224);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error("Invalid E2E_PORT");
const origin = "http://127.0.0.1:" + port;
const root = new URL("../", import.meta.url);

async function isolated(run) {
  const dir = await mkdtemp(join(tmpdir(), "rally-audit-"));
  let child;
  try {
    await mkdir(join(dir, "scripts"));
    await mkdir(join(dir, "dist/server"), { recursive: true });
    for (const path of ["scripts/preview.mjs", "dist/server/index.js"])
      await copyFile(new URL(path, root), join(dir, path));
    await cp(new URL("drizzle", root), join(dir, "drizzle"), {
      recursive: true,
    });
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ type: "module" }),
    );
    // Both the test browser and the real Worker must see 14:00 JST, irrespective of the machine clock.
    await writeFile(
      join(dir, "clock.mjs"),
      'import {mock} from "node:test";mock.timers.enable({apis:["Date"],now:' +
        now +
        "});",
    );
    child = spawn(
      process.execPath,
      ["--import", "./clock.mjs", "scripts/preview.mjs", String(port)],
      { cwd: dir, stdio: ["ignore", "pipe", "inherit"] },
    );
    await Promise.race([
      once(child.stdout, "data").then(([data]) => {
        if (data.toString().trim() !== "Preview: " + origin)
          throw Error("Unexpected preview address");
      }),
      once(child, "exit").then(() => {
        throw Error("Cannot start isolated preview");
      }),
    ]);
    await run();
  } finally {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const done = once(child, "exit");
      child.kill();
      await done;
    }
    await rm(dir, { recursive: true, force: true });
  }
}
let passed = 0,
  failed = 0;
for (const engine of engines) {
  if (!["chrome", "chromium", "webkit"].includes(engine))
    throw Error("Choose chrome, chromium or webkit");
  const browser =
    engine === "chrome"
      ? await pw.chromium.launch({ channel: "chrome" })
      : await pw[engine].launch();
  console.log(engine, browser.version());
  try {
    for (const mobile of [true, false])
      for (const lang of ["ja", "en"]) {
        const label = [engine, mobile ? "375x812" : "1440x900", lang].join(" ");
        const report = async (id, check) => {
          try {
            await check();
            passed++;
            console.log("PASS", label, id);
          } catch (e) {
            failed++;
            console.error("FAIL", label, id, e.message.split("\n")[0]);
            if (process.env.AUDIT_VERBOSE) console.error(e.stack);
          }
        };
        try {
          await isolated(() =>
            auditBrowser({ origin, browser, mobile, lang }, report),
          );
        } finally {
          await Promise.all(browser.contexts().map((c) => c.close()));
        }
      }
  } finally {
    await browser.close();
  }
}
console.log({ passed, failed });
if (failed || !passed) process.exitCode = 1;
