// Run with Node 24 and Playwright. Every browser request is intercepted.
// The built worker uses disposable SQLite. LINE never sees these requests.
import { createRequire } from "node:module";
import { createHmac } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../dist/server/index.js";
import { workerFixture } from "../tests/worker-fixture.mjs";
import { action, layout } from "../tests/e2e/helpers.mjs";
const { chromium, webkit } = createRequire(import.meta.url)("playwright");
const origin = "https://club.test";
for (const engine of ["chrome", "webkit"])
  test(engine, async (t) => {
    const browser =
      engine === "chrome"
        ? await chromium.launch({ channel: "chrome" })
        : await webkit.launch();
    t.after(() => browser.close());
    const pushes = [];
    t.mock.method(globalThis, "fetch", async (url, opts) => {
      if (url.endsWith("/push")) pushes.push(JSON.parse(opts.body));
      return new Response("{}");
    });
    for (const lang of ["en", "ja"]) {
      const env = {
        LINE_CHANNEL_SECRET: "test-only",
        LINE_CHANNEL_ACCESS_TOKEN: "fake",
        LINE_OFFICIAL_ID: "@example",
      };
      const { DB, device } = workerFixture(t, "sessions", env);
      const host = device("host"),
        first = device("first"),
        cookie = crypto.randomUUID(),
        guest = device(null, cookie);
      const { id } = await (
        await host("", {
          title: "Local rehearsal",
          venue: "Test Park",
          date: "2099-04-12",
          hostName: "Host",
          requestKey: crypto.randomUUID(),
          slots: [
            {
              court: "A",
              hour: "09:00",
              capacity: 1,
              fee: 0,
              duration: 60,
              level: "5",
            },
          ],
        })
      ).json();
      const path = "/" + id;
      await first(path + "/join", { slot: 0, name: "First" });
      const ctx = await browser.newContext({
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
        serviceWorkers: "block",
      });
      await ctx.addCookies([
        { name: "rally_guest", value: cookie, url: origin },
      ]);
      const errors = [];
      await ctx.route("**/*", async (route) => {
        const r = route.request();
        if (!r.url().startsWith(origin + "/")) return route.abort();
        const headers = new Headers(await r.allHeaders());
        // WebKit omits Cookie on intercepted requests. Mirror the synthetic
        // first-party cookie from this isolated context into the local Worker.
        if (!headers.has("cookie")) {
          const jar = await ctx.cookies(origin);
          assert.ok(
            jar.some((c) => c.name === "rally_guest" && c.value === cookie),
          );
          headers.set("cookie", "rally_guest=" + cookie);
        }
        const res = await worker.fetch(
          new Request(r.url(), {
            method: r.method(),
            headers,
            body: r.postDataBuffer() || undefined,
          }),
          { DB, ...env },
        );
        if (res.status >= 400)
          errors.push([new URL(r.url()).pathname, res.status]);
        await route.fulfill({
          status: res.status,
          headers: Object.fromEntries(res.headers),
          body: Buffer.from(await res.arrayBuffer()),
        });
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(6000);
      page.on("pageerror", (err) => errors.push(err.message));
      await page.goto(origin + "/?lang=" + lang + "#session/" + id);
      await page.fill("#session-player", "Guest");
      await page.click(action("join", 0));
      await page.click(action("line-on", 0));
      const url = new URL(
        await page.locator(".linePair a").getAttribute("href"),
      );
      assert.equal(url.origin, "https://line.me");
      assert.equal(url.pathname, "/R/oaMessage/%40example/");
      await page.click(".linePair summary");
      // WebKit can return empty rendered text just after opening <details>.
      // Require the fallback code to be visible before comparing it to the link.
      const fallback = page.locator(".linePair details[open] code");
      await fallback.waitFor({ state: "visible" });
      await page.waitForFunction(() =>
        document.querySelector(".linePair details[open] code")?.innerText.trim(),
      );
      const code = await fallback.innerText();
      assert.equal(decodeURIComponent(url.search.slice(1)), code);
      await layout(page, lang);
      async function webhook(data) {
        const body = JSON.stringify({
          events: [
            {
              ...data,
              replyToken: "testing",
              source: { type: "user", userId: "U" + "1".repeat(32) },
            },
          ],
        });
        const signature = createHmac("sha256", env.LINE_CHANNEL_SECRET)
          .update(body)
          .digest("base64");
        const response = await worker.fetch(
          new Request(origin + "/api/line/webhook", {
            method: "POST",
            headers: { "x-line-signature": signature },
            body,
          }),
          { ...env, DB },
        );
        assert.equal(response.status, 200);
      }
      await webhook({ type: "message", message: { type: "text", text: code } });
      await page.reload();
      await page.waitForSelector(action("line-off", 0));
      await layout(page, lang);
      await ctx.close();
      assert.deepEqual(errors, []);
      assert.equal(pushes.length, 0);
      await first(path + "/leave", { slot: 0 });
      assert.equal(pushes.length, 1);
      const message = pushes.shift().messages[0];
      assert.equal(
        message.template.actions[0].label,
        lang === "en" ? "Accept spot" : "参加を確定",
      );
      await webhook({
        type: "postback",
        postback: { data: message.template.actions[0].data },
      });
      assert.equal(
        (await (await guest(path)).json()).slots[0].mine,
        "confirmed",
      );
      console.log(
        "PASS",
        engine,
        lang,
        "guest, pairing, closed page, cancellation, simulated LINE acceptance",
      );
    }
  });
