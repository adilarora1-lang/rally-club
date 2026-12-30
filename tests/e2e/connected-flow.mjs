import assert from "node:assert/strict";
import { action, fixture, layout, submit, visible, click } from "./helpers.mjs";

export async function runConnectedFlow(options) {
  const { lang } = options;
  const { page, go, api, check } = fixture(options);
  const host = await page(crypto.randomUUID()),
    guest = await page();
  await go(host, "home", ".heroActions");
  const requests = [];
  host.on("request", (r) => {
    if (r.method() === "POST") requests.push(r.url());
  });
  for (const step of ["join", "release", "accept", "restart"])
    await click(host, "#session-demo " + action(step));
  await click(host, "[data-a=previewpoint][data-v='2']");
  await host.waitForFunction(
    () => document.querySelector(".exampleReplay video").currentTime > 1,
  );
  assert.equal(requests.length, 0, "Examples must not send bookings or data");
  await click(host, '.heroActions a[href="#video"]');
  await visible(host, ".recordGuide");
  await host.goBack();
  await click(host, '.heroActions a[href="#play"]');
  await visible(host, "#filters");
  await host.goBack();
  await click(host, ".heroActions [data-a=postoptions]");
  await visible(host, "#session-create");
  await click(host, '.hostPage a[href="#league"]');
  await visible(host, "#leagueform");
  await host.goBack();
  await visible(host, "#session-create");
  const f = host.locator("#session-create");
  assert.equal(await f.locator(".sessionSlot").count(), 1);
  assert.equal(await f.locator("[name=visibility]").inputValue(), "unlisted");
  assert.equal(await f.locator("[name=waitlist]").isChecked(), true);
  await click(host,".venueTravel summary");
  await f.locator("[name=station]").fill("Yoga");
  await f.locator("[name=reserved]").fill("2");
  await f.locator("[name=reserveSelf]").check();
  await f.locator("[name=fee]").fill("800");
  await click(host, '.langs [data-v="' + (lang === "ja" ? "en" : "ja") + '"]');
  await visible(host, "#session-create");
  assert.equal(await f.locator("[name=station]").inputValue(), "Yoga");
  assert.match(await f.locator(".hostCount").innerText(), /800/);
  await click(host, '.langs [data-v="' + lang + '"]');
  await visible(host, "#session-create");
  assert.equal(await f.locator("[name=reserved]").inputValue(), "2");
  await f.locator("[name=reserved]").fill("0");
  await click(host, ".hostExtras summary");
  await f.locator("[data-session-ward]").selectOption({ index: 1 });
  await f.locator('[role=option]').first().click();
  const venue=await f.locator('[name=venue]').inputValue();
  assert.ok(venue);
  assert.match(await f.locator("[data-venue-area]").innerText(),/世田谷区|Setagaya/);
  for (const [name, value] of Object.entries({
    title: "Private session",
    venue,
    meeting: "Private note",
    hostName: "Private organiser",
    date: "2099-03-21",
    court: "Court " + crypto.randomUUID().slice(0, 5),
    capacity: "2",
  }))
    await f.locator("[name=" + name + "]").fill(value);
  await f.locator("[name=courtStatus]").selectOption("booked");
  await f.locator("[name=format]").selectOption("singles");
  await f.locator("[name=reserveSelf]").check();
  assert.match(await f.locator(".hostCount").innerText(), lang==="ja" ? /あと1人/ : /1 more needed/);
  await click(host, action("add-slot"));
  await f.locator("[name=court]").nth(1).fill("Court B");
  await f.locator("[name=hour]").nth(1).fill("10:00");
  await click(host, '.hostPage a[href="#session/demo"]');
  await visible(host, "#session-demo");
  await host.goBack();
  await visible(host, "#session-create");
  assert.equal(await f.locator("[name=venue]").inputValue(), venue);
  assert.equal(await f.locator("[name=court]").nth(1).inputValue(), "Court B");
  assert.ok((await f.locator(".hostSummary").innerText()).includes(venue));
  await layout(host, lang);
  const { id } = await submit(
    host,
    "#session-create button.primary",
    "/api/sessions",
    201,
  );
  await visible(host, action("publish", 0));
  const details = await api(host, "sessions/" + id);
  assert.equal(details.slots[0].mine, "confirmed");
  assert.equal(details.slots[0].open, 1);
  assert.equal(details.slots[1].mine, null);
  assert.equal(details.slots[0].format, "singles");
  assert.equal(details.booked, true);
  await submit(host, action("publish", 0), "/publish");
  await visible(host, action("revoke", 0));
  const token = (await api(host, "sessions/" + id)).slots[0].spareToken;
  assert.ok(token);
  const selector = '.spareForm[data-token="' + token + '"]';
  await go(guest, "play", selector);
  const privacy = async () => {
    const html = await guest.locator("main").innerHTML();
    assert.ok(!html.includes(id));
    assert.doesNotMatch(html, /Private note|Private organiser|Private session/);
  };
  await privacy();
  await guest.locator("#filters [name=format]").selectOption("doubles");
  await click(guest, "#filters button.primary");
  await guest.locator(selector).waitFor({ state: "detached" });
  await guest.locator("#filters [name=format]").selectOption("singles");
  await click(guest, "#filters button.primary");
  await visible(guest, selector);
  await guest.fill(selector + " input", "Public player");
  await click(guest, selector + " button");
  await visible(guest, ".spareCard [data-spare-action=leave]");
  await layout(guest, lang);
  await privacy();
  const link = await guest
    .locator('.spareCard a[href*="calendar.google"]')
    .getAttribute("href");
  assert.ok(!decodeURIComponent(link).includes(id));
  assert.equal((await api(host, "sessions/" + id)).slots[0].open, 0);
  await click(guest, "[data-spare-action=leave]");
  await guest.locator(".spareCard").waitFor({ state: "detached" });
  await go(host, "session/" + id, action("publish", 0));
  await submit(host, action("publish", 0), "/publish");
  await submit(host, action("revoke", 0), "/revoke");
  await visible(host, action("publish", 0));
  await click(host, action("repeat"));
  assert.equal(
    await host
      .locator("#session-create input[name=reserveSelf]:checked")
      .count(),
    0,
  );
  assert.equal(
    await host.locator("#session-create [name=courtStatus]").inputValue(),
    "",
  );
  await layout(host, lang);
  check();
}

export async function runDiscoveryFlow(options) {
  const { lang } = options;
  const { page, api, go, check } = fixture(options);
  const a = await page(crypto.randomUUID()),
    b = await page(crypto.randomUUID()),
    viewer = await page();
  const area = lang === "ja" ? "用賀駅" : "Yoga Station";
  const partnerArea = lang === "ja" ? "Yōga" : "用賀";
  const date = new Date(Date.now() + 9 * 3600000 + 86400000 * 4)
    .toISOString()
    .slice(0, 10);
  const day = String(new Date(date + "T00:00:00Z").getUTCDay());
  const game = await api(
    viewer,
    "games",
    {
      date,
      hour: "09:00",
      duration: 60,
      open: 1,
      format: "singles",
      level: "7",
      station: area,
      hostName: "Test",
      visibility: "public",
      booked: false,
      fee: 0,
      requestKey: crypto.randomUUID(),
    },
    201,
  );
  // All languages share a preview. A failure must not leave a second matching
  // listing or an available partner in the following browser's scenario.
  try {
    for (const p of [a, b]) {
      await api(p, "profiles/me", {
        name: p === a ? "Aki" : "Ryo",
        years: 6,
        level: "7",
        listed: true,
      });
      await go(p, p === a ? "play" : "players", ".hit-editor summary");
      await click(p, ".hit-editor summary");
      const f = p.locator(".hit-editor form");
      await f.locator("[name=area]").fill(p === a ? area : partnerArea);
      await f.locator("[name=audience]").selectOption("all");
      if (p === a) await f.locator("[name=repeat]").selectOption(day);
      else await f.locator("[name=date]").fill(date);
      await f.locator("[name=alerts]").check();
      if (p === a) {
        await p.fill("#filters [name=area]", "No matching venue");
        await click(p, "#filters button.primary");
        assert.equal(await f.locator("[name=area]").inputValue(), area);
      }
      await submit(p, ".hit-editor .primary", "/profiles/discovery");
      await visible(p, '.hit-alerts a[href="#live/' + game.id + '"]');
      await layout(p, lang);
    }
    await submit(b, "[data-hit=invite]", "/profiles/discovery");
    await visible(b, "[data-hit=cancel]");
    await go(a, "players", "[data-hit=accept]");
    await submit(a, "[data-hit=accept]", "/profiles/discovery");
    await visible(a, "[data-hit=cancel]");
    assert.equal(
      (await api(b, "profiles/discovery")).inbox[0].status,
      "accepted",
    );
    await submit(a, "[data-hit=off]", "/profiles/discovery");
    await visible(a, ".hit-editor summary");
    assert.equal((await api(b, "profiles/discovery")).inbox.length, 0);
    assert.equal((await api(a, "profiles/discovery")).games.length, 0);
  } finally {
    await Promise.all([
      api(viewer, "games/" + game.id + "/cancel", {}),
      ...[a,b].map(p => api(p, "profiles/discovery", { action: "off" })),
    ]);
  }
  check();
}

import { fileURLToPath } from "node:url";
export async function runScannerFlow(options) {
  const { page, go, check, api } = fixture(options),
    p = await page(crypto.randomUUID());
  await go(p, "video", "[data-a=upload]");
  await p.locator("[data-a=upload]").first().click();
  const original = fileURLToPath(
    new URL("../../dist/assets/sample.webm", import.meta.url),
  );
  await p.locator("#uploadform input[type=file]").setInputFiles(original);
  const match = p.locator("#uploadform");
  await match.locator("[name=matchFormat]").selectOption("doubles");
  assert.ok(await match.locator("[name=courtView]").isDisabled());
  await match.locator("button.primary").click();
  await visible(p, ".rally-manual");
  assert.equal(await p.inputValue(".rally-format"), "doubles");
  await p.waitForFunction(
    () => document.querySelector("#own-player")?.readyState >= 2,
  );
  // The upload action starts the quick pass.
  await visible(p, "[data-rally=short]");
  await p.waitForFunction(()=>!document.querySelector(".rally-format").disabled);
  const count = await p.locator(".rally-clip option").count();
  assert.ok(count > 0 && count <= 5, "Expected one to five reviewable moments");
  assert.match(await p.innerText("[data-rally=mine]"), /\(0\)/);
  await layout(p,options.lang);
  if (options.mobile) {
    const distance = await p.evaluate(()=>document.querySelector("[data-rally=save]").getBoundingClientRect().bottom -
      document.querySelector("#own-player").getBoundingClientRect().top);
    assert(distance<760,"Video and save should fit together, distance "+distance);
  }
  // Forehand comparison works offline even without a pose model.
  await click(p,"[data-mode=forehand]");
  const mark = async (at,kind)=>{
    await p.locator("#own-player").evaluate(async (video,t)=>{
      video.pause();
      await new Promise(resolve=>{
        video.addEventListener("seeked",resolve,{once:true});
        video.currentTime=t;
      });
    },at);
    await click(p,"[data-fh="+kind+"]");
  };
  await mark(2,"inside");
  await mark(2.1,"net");
  assert.equal(await p.locator("[data-fh=compare]").count(),0);
  await mark(4,"net");
  await click(p,"[data-fh=compare]");
  await visible(p,".fh-pair");
  assert.equal(await p.locator(".fh-note").count(),0,"Doubles must use replay only");
  assert.equal(await p.locator(".fh-pair canvas").count(),2);
  await click(p,"[data-fh=phase9]");
  await click(p,"[data-fh=after]");
  assert.equal(await p.inputValue(".fh-result input[type=range]"),"-5");
  await layout(p,options.lang);
  await click(p,"[data-fh=remove-miss]");
  assert.equal(await p.locator(".fh-pair canvas").count(),0);
  await click(p,"[data-mode=rallies]");
  await click(p,"[data-rally=check]");
  const selectedClip = await p.inputValue(".rally-clip");
  await click(p,"[data-rally=play]");
  await p.selectOption('[data-point=who]',"me");
  await p.selectOption('[data-point=stroke]',"backhand");
  await p.selectOption('[data-point=outcome]',"error");
  await p.waitForFunction(()=>!document.querySelector("#own-player").paused);
  const paused = await p.locator("#own-player").evaluate(async v=>{
    v.pause();
    await new Promise(ok=>{v.onseeked=ok;v.currentTime+=0.37});
    return v.currentTime;
  });
  await click(p,"[data-rally=stamp]");
  await click(p,"[data-rally=save]");
  await visible(p,".point-saved");
  assert.equal(await p.inputValue(".rally-clip"),selectedClip);
  await visible(p,'.point-saved [data-progress="save-drill"]');
  await click(p,"[data-rally=replayStat]");
  await click(p,"[data-rally=stats]");
  assert.equal(Number(await p.getAttribute(".tagList [data-progress=watch-tag]","data-id")),paused);
  await visible(p,".tagList [data-progress=watch-tag]");
  await click(p,"[data-mode=rallies]");
  await click(p,"[data-rally=undoStat]");
  await click(p, "[data-rally=skip]");
  await click(p, "[data-rally=reviewed]");
  await click(p, "[data-rally=reset]");
  await click(p, "[data-rally=every]");
  await click(p, "[data-rally=correct]");
  await click(p, "[data-rally=assign-partner]");
  await p.reload();
  await visible(p, "[data-rally=reviewed],#reattach-recording");
  // A private browser may persist the scan without storing the original file.
  const reattach = p.locator("#reattach-recording");
  if (await reattach.count()) {
    await reattach.setInputFiles(
      fileURLToPath(new URL("../../dist/assets/point-0.webm", import.meta.url)),
    );
    await p.waitForFunction(
      () => document.querySelector("#reattach-recording")?.files.length === 0,
    );
    await reattach.setInputFiles(original);
  }
  await visible(p, "[data-rally=reviewed]");
  assert.match(await p.innerText("[data-rally=reviewed]"), /\(1\)/);
  await click(p, ".rally-settings summary");
  await p.selectOption(".rally-format", "singles");
  await p.selectOption(".rally-hand", "right");
  await p.waitForFunction(
    () => document.querySelector("#own-player")?.readyState >= 2,
  );
  await click(p, "[data-rally=court]");
  const canvas = p.locator(".court-guide canvas");
  const rect = await canvas.boundingBox();
  for (const [x, y] of [
    [0.33, 0.2],
    [0.67, 0.2],
    [0.05, 0.95],
    [0.95, 0.95],
  ]) {
    await canvas.click({ position: { x: rect.width * x, y: rect.height * y } });
  }
  await click(p, "[data-rally=apply]");
  await click(p, "[data-rally=pick]");
  await visible(p, "[data-rally=pick]:enabled");
  // Browser tests block external requests, including the pose model.
  await visible(p, ".rally-picker");
  await layout(p, options.lang);
  await click(p, "[data-mode=stats]");
  assert.equal(
    await p.locator(".tagList [data-progress=watch-tag]").count(),
    0,
  );
  await click(p, "[data-studio=tag][data-value=fault]");
  await visible(p, ".tagList [data-progress=watch-tag]");
  await click(p,"[data-mode=share]");
  await click(p,".share-trim summary");
  await p.fill(".share-trim [name=from]","1");
  await p.fill(".share-trim [name=to]","3");
  const aspect=await p.locator("#own-player").evaluate(v=>v.videoWidth/v.videoHeight);
  if(options.mobile){
    await p.selectOption(".share-trim [name=crop]","bottom");
    await visible(p,".crop-preview canvas");
    await layout(p,options.lang);
  }
  await click(p,".clip-create");
  await p.waitForSelector("#share-box a[download], .share-trim [data-error]");
  assert.equal(await p.locator("#share-box a[download]").count(),1,
    await p.locator("#share-box").innerText());
  await p.reload();
  await visible(p,"#share-box a[download]");
  const publish = p.locator("#publish-recording");
  await visible(p,"#publish-recording button:enabled");
  assert.equal((await api(p,"videos/mine")).items.length,0);
  assert.equal(await publish.locator("[name=audience]").inputValue(),"unlisted");
  await publish.locator("[name=consent]").check();
  await publish.locator("[name=audience]").selectOption("public");
  assert.equal(await publish.locator("[name=consent]").isChecked(),false);
  await publish.locator("[name=audience]").selectOption("unlisted");
  await publish.locator("[name=consent]").check();
  const {id} = await submit(p,"#publish-recording button","/publish");
  const meta = await api(p,"videos/"+id);
  assert.deepEqual(meta.tags,[]);
  assert(meta.duration>=1 && meta.duration<=3);
  const viewer = await page();
  await go(viewer,"watch/"+id,"#own-player");
  await viewer.waitForFunction(()=>Number.isFinite(document.querySelector("#own-player").duration));
  const seconds = await viewer.locator("#own-player").evaluate(v=>v.duration);
  assert(seconds>1 && seconds<3);
  const exported=await viewer.locator("#own-player").evaluate(v=>v.videoWidth/v.videoHeight);
  assert(Math.abs(exported-aspect*(options.mobile?2:1))<.08);
  await click(p,"[data-studio=revoke]");
  await visible(p,"#publish-recording");
  await p.waitForSelector("[data-studio=revoke]",{state:"detached"});
  await api(viewer,"videos/"+id,undefined,404);
  console.log("Manual fallback, reviewed clips", count,"export",seconds);
  check();
}
