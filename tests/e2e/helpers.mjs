import assert from "node:assert/strict";

export const action = (name, slot) =>
  '[data-session-action="' +
  name +
  '"]' +
  (slot === undefined ? "" : '[data-slot="' + slot + '"]');
export const visible = (p, s) =>
  p.locator(s).first().waitFor({ state: "visible" });
export const click = (p, s) => p.locator(s).click();

export async function layout(p, lang) {
  const [width, viewport] = await p.evaluate(() => [
    document.documentElement.scrollWidth,
    innerWidth,
  ]);
  assert.ok(
    width <= viewport + 1,
    "Horizontal overflow " + width + " > " + viewport,
  );
  assert.equal(await p.locator("html").getAttribute("lang"), lang);
}

export function fixture({ browser, origin, mobile, lang }) {
  const errors = [];
  async function page(account, phone = mobile) {
    const context = await browser.newContext({
      viewport: phone
        ? { width: 375, height: 812 }
        : { width: 1440, height: 900 },
      isMobile: phone,
      hasTouch: phone,
      timezoneId: "Asia/Tokyo",
      locale: lang === "ja" ? "ja-JP" : "en-GB",
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => {
      const url = route.request().url();
      return url.startsWith(origin + "/") ||
        url.startsWith("blob:" + origin + "/")
        ? route.continue()
        : route.abort();
    });
    const p = await context.newPage();
    p.setDefaultTimeout(16000);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => (d.type() === "confirm" ? d.accept() : d.dismiss()));
    await signIn(p, account);
    await api(p, "session");
    return p;
  }
  async function signIn(p, account) {
    await p
      .context()
      .setExtraHTTPHeaders(
        account ? { "oai-authenticated-user-id": account } : {},
      );
  }
  async function api(p, path, data, status = 200) {
    const response = await p.context().request.fetch(origin + "/api/" + path, {
      headers: { origin },
      maxRedirects: 0,
      ...(data === undefined ? {} : { method: "POST", data }),
    });
    assert.equal(response.status(), status, path);
    return response.json();
  }
  async function go(p, route, selector) {
    await p.goto(
      origin + "/?lang=" + lang + "&test=" + crypto.randomUUID() + "#" + route,
    );
    await visible(p, selector);
    await layout(p, lang);
  }
  return { page, signIn, api, go, check: () => assert.deepEqual(errors, []) };
}

export async function submit(p, selector, suffix, status = 200) {
  const [r] = await Promise.all([
    p.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith(suffix),
    ),
    click(p, selector),
  ]);
  assert.equal(r.status(), status, suffix);
  return r.json();
}

export async function waitText(p, selector, text) {
  await p
    .locator(selector)
    .filter({ hasText: text })
    .first()
    .waitFor({ state: "visible" });
}
