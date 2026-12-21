import assert from "node:assert/strict";
import { action, fixture, layout, submit, visible } from "./helpers.mjs";

export async function runVenueFlow(options) {
  const { lang,mobile }=options, ja=lang==="ja";
  const { page, go, api, check }=fixture(options);
  const host=await page(crypto.randomUUID()), guest=await page();
  const form=host.locator("#session-create"), field=name=>form.locator("[name="+name+"]").first();
  const venue=field("venue"), station=field("station");
  const name="有明テニスの森公園", stop="有明テニスの森駅";
  const lookup=async (page,query,title)=>{
    await page.locator(".venueSearch input").fill(query);
    const row=page.getByRole("option").filter({hasText:title});
    await row.waitFor({state:"visible"});
    if (mobile) await row.tap(); else await row.click();
  };
  await go(host,"session/new","#session-create");
  assert.equal(await form.locator("input").first().getAttribute("name"),"venue");
  assert.equal(await station.isVisible(),false);
  await lookup(host,ja?"有明":"ariake",name);
  assert.equal(await venue.inputValue(),name);
  assert.equal(await form.locator("[data-venue-name]").innerText(),"Ariake Tennis Park");
  assert.equal(await station.inputValue(),ja?stop:"Ariake Tennis no Mori Station");
  assert.match(await form.locator("[data-venue-area]").innerText(),ja?/江東区/:/Koto Ward/);
  assert.equal(new URL(await form.locator("[data-venue-map]").getAttribute("href")).searchParams.get("destination"),"江東区 "+name);
  await layout(host,lang);
  await station.fill("Alternative entrance");
  await host.reload();
  assert.equal(await station.inputValue(),"Alternative entrance");
  await venue.fill("Unlisted tennis club");
  assert.equal(await station.inputValue(),"");
  assert.equal(await form.locator(".venueAccess").isVisible(),false);
  await station.fill("Yoga");
  await venue.fill("Ariake Tennis Park");
  assert.match(await station.inputValue(),/有明テニスの森|Ariake Tennis/);
  await venue.fill("Ariake");
  await venue.press("ArrowDown");
  await venue.press("Enter");
  assert.equal(await venue.inputValue(),name);
  await field("hostName").fill("Local test");
  await field("visibility").selectOption("public");
  await field("date").fill("2099-06-16");
  await field("courtStatus").selectOption("booked");
  await field("court").fill("3");
  await host.reload();
  await visible(host,"#session-create");
  assert.equal(await station.inputValue(),ja?stop:"Ariake Tennis no Mori Station");
  assert.ok((await form.locator(".hostSummary").innerText()).includes(name));
  const {id}=await submit(host,"#session-create button.primary","/api/sessions",201);
  const path="sessions/"+id;
  await visible(host,action("location"));
  const includes=async area=>(await api(guest,"sessions/public?area="+encodeURIComponent(area))).items.some(item=>item.id===id);
  assert.equal((await api(guest,path)).station,stop);
  for(const area of ["江東区","Koto","Ariake Tennis Park",stop,"Ariake Tennis no Mori Station"]) assert.ok(await includes(area),area);
  await go(guest,"play","#filters");
  const location=guest.locator("#filters [name=area]");
  const result='#public-games .finder-row a[href="#session/'+id+'?slot=0"]';
  await guest.fill("#filters [name=date]","2099-06-16");
  // Type in the other language, pick a localised name, then search again.
  for (const [kind,query,label] of [
    ["venue",ja?"ariake":"有明",ja?name:"Ariake Tennis Park"],
    ["area",ja?"Koto":"江東区",ja?"江東区":"Koto Ward"],
    ["station",ja?"Ariake Tennis no Mori Station":stop,ja?stop:"Ariake Tennis no Mori Station"],
  ]) {
    await location.fill(query);
    const option=guest.locator('#finder-areas [data-kind="'+kind+'"]').filter({hasText:label}).first();
    await option.waitFor({state:"visible"});
    await layout(guest,lang);
    if (mobile) await option.tap();
    else if (kind==="area") {
      await location.press("ArrowDown");
      await location.press("Enter");
    } else await option.click();
    assert.equal(await location.inputValue(),label);
    assert.equal(await location.getAttribute("aria-expanded"),"false");
    const response=guest.waitForResponse(r=>{
      const url=new URL(r.url());
      return url.pathname==="/api/sessions/public" && url.searchParams.get("area")===label;
    });
    await guest.click("#filters button.primary");
    assert.equal((await response).status(),200);
    await visible(guest,result);
    assert.equal(await guest.inputValue("#filters [name=date]"),"2099-06-16");
  }
  await location.fill(ja?"Ariake":"有明");
  await location.press("Escape");
  assert.equal(await location.inputValue(),ja?"Ariake":"有明");
  await location.press("Enter");
  await visible(guest,result);
  await guest.click('#public-games a[href="#session/'+id+'?slot=0"]');
  await visible(guest,action("join",0));
  await guest.fill("#session-player","Test guest");
  assert.equal((await submit(guest,action("join",0),"/join")).slots[0].mine,"confirmed");
  await host.click(action("location"));
  await lookup(host,ja?"駒沢":"Komazawa","駒沢オリンピック公園総合運動場");
  const changed=await submit(host,"#session-location button[type=submit]","/location");
  assert.equal(changed.station,"駒沢大学駅");
  assert.ok(!changed.title.includes(name));
  assert.ok(!(await includes("Koto")));
  assert.ok(await includes("Komazawa-daigaku"));
  await guest.reload();
  await visible(guest,action("leave",0));
  const updated=await guest.locator("#court-session").innerText();
  assert.match(updated,ja?/世田谷区/:/Setagaya Ward/);
  assert.doesNotMatch(updated,/有明|Ariake/);
  await host.click(action("repeat"));
  await visible(host,"#session-create[data-repeat]");
  assert.match(await station.inputValue(),/駒沢大学|Komazawa/);
  assert.equal(await field("visibility").inputValue(),"unlisted");
  await venue.fill(name);
  assert.ok(!(await form.locator(".hostSummary").innerText()).includes("駒沢"));
  assert.ok((await form.locator(".hostSummary").innerText()).includes(name));
  await layout(host,lang);
  check();
}
