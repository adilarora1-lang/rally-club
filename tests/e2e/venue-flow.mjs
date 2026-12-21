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
  // Combine overlapping locations without duplicating a listing.
  const selected=guest.locator("#finder-selected button");
  const expected=[];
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
    expected.push(label);
    assert.equal(await location.inputValue(),"");
    assert.equal(await selected.count(),expected.length);
    assert.ok((await selected.last().innerText()).includes(label));
    assert.equal(await location.getAttribute("aria-expanded"),"false");
    const response=guest.waitForResponse(r=>{
      const url=new URL(r.url());
      return url.pathname==="/api/sessions/public" && JSON.stringify(url.searchParams.getAll("area"))===JSON.stringify(expected);
    });
    await guest.click("#filters button.primary");
    assert.equal((await response).status(),200);
    await visible(guest,result);
    assert.equal(await guest.locator(result).count(),1);
    assert.equal(await guest.inputValue("#filters [name=date]"),"2099-06-16");
  }
  await guest.click("[data-save-places]");
  await visible(guest,"[data-use-places]");
  await guest.reload();
  await visible(guest,"[data-use-places]");
  assert.equal(await selected.count(),3);
  await guest.click("#finder-clear");
  assert.equal(await selected.count(),0);
  await guest.click("[data-use-places]");
  await visible(guest,result);
  assert.equal(await selected.count(),3);
  await guest.click("[data-manage-places]");
  await guest.click("[data-forget-places]");
  await guest.locator("[data-use-places]").waitFor({state:"detached"});
  await guest.click("#finder-clear");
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

// Saved locations follow a signed-in player, while the date, format and
// level are chosen afresh on a second device.
export async function runPlacesFlow(options) {
  const {lang,mobile}=options, ja=lang==="ja";
  const {page,go,api,signIn,check}=fixture(options);
  const owner=crypto.randomUUID();
  const first=await page(owner), second=await page(owner,!mobile), host=await page(crypto.randomUUID());
  const date="2099-07-27";
  const create=async (station,venue,format="singles")=>(await api(host,"games",{
    hostName:"Host",date,hour:"10:00",duration:60,station,venue,format,level:"5",fee:0,booked:true,
    visibility:"public",open:1,requestKey:crypto.randomUUID()
  },201)).id;
  const a=await create("有明テニスの森駅","有明テニスの森公園");
  const b=await create("用賀駅","Practice court");
  const c=await create("駒沢大学駅","駒沢オリンピック公園総合運動場");
  const other=await create("新宿駅","Other court");
  const doubles=await create("用賀駅","Doubles court","doubles");
  const input="#finder-location", chips="#finder-selected button";
  await go(first,"play","[data-save-places]");
  for (const [term,kind] of [["有明テニスの森公園","venue"],["Yoga Station","station"],["世田谷区","area"]]) {
    await first.fill(input,term);
    await first.locator('#finder-areas [data-kind="'+kind+'"]').first().click();
  }
  await first.fill(input,"Ariake Tennis Park");
  await first.click("#finder-add");
  assert.equal(await first.locator(chips).count(),3);
  await first.fill("#filters [name=date]","2099-07-28");
  await first.selectOption("#filters [name=format]","practice");
  await first.click('.langs [data-v="'+(ja?"en":"ja")+'"]');
  await visible(first,"[data-save-places]");
  assert.equal(await first.locator(chips).count(),3);
  assert.ok((await first.locator(chips).first().innerText()).includes(ja?"Ariake Tennis Park":"有明テニスの森公園"));
  assert.equal(await first.inputValue("#filters [name=date]"),"2099-07-28");
  await first.click("[data-save-places]");
  await visible(first,"[data-use-places]");
  await layout(first,ja?"en":"ja");
  await go(second,"play","[data-use-places]");
  assert.equal(await second.inputValue("#filters [name=date]"),"");
  assert.equal(await second.inputValue("#filters [name=format]"),"");
  await second.fill("#filters [name=date]",date);
  await second.selectOption("#filters [name=format]","singles");
  await second.click("[data-use-places]");
  const listing=id=>'#public-games .finder-row a[href="#live/'+id+'"]';
  for (const id of [a,b,c]) await visible(second,listing(id));
  for (const id of [other,doubles]) assert.equal(await second.locator(listing(id)).count(),0);
  await layout(second,lang);
  await second.locator(chips).nth(1).click();
  await second.click("#filters button.primary");
  await visible(second,listing(a));
  assert.equal(await second.locator(listing(b)).count(),0);
  await visible(second,listing(c));
  await second.click("[data-manage-places]");
  const updated=second.waitForResponse(r=>r.url().endsWith("/api/profiles/places") && r.request().method()==="POST");
  await second.click("[data-save-places]");
  assert.equal((await (await updated).json()).places.length,2);
  await first.reload();
  await visible(first,"[data-use-places]");
  await first.click("[data-use-places]");
  assert.equal(await first.locator(chips).count(),2);
  await first.click('#filters [data-a="quickdate"][data-v="tomorrow"]');
  assert.equal(await first.locator(chips).count(),2);
  await first.click('[data-a="resetfilters"]');
  assert.equal(await first.locator(chips).count(),0);
  await visible(first,"[data-use-places]");
  await signIn(second,crypto.randomUUID());
  await second.reload();
  await visible(second,"[data-save-places]");
  assert.equal(await second.locator("[data-use-places]").count(),0);
  assert.equal(await second.locator(chips).count(),0);
  await first.click("[data-manage-places]");
  await first.click("[data-forget-places]");
  await first.locator("[data-use-places]").waitFor({state:"detached"});
  assert.deepEqual((await api(first,"profiles/places")).places,[]);
  check();
}
