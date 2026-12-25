import assert from "node:assert/strict";
import { fixture, layout, visible } from "./helpers.mjs";

export async function runGameAlertsFlow(options) {
  const {lang,mobile}=options;
  const {page,api,go,check}=fixture(options);
  const id=crypto.randomUUID(), venue="Test "+id.slice(0,10);
  const player=await page(id), other=await page(id,!mobile), guest=await page(), host=await page(crypto.randomUUID());
  const action=k=>'[data-alert-action="'+k+'"]';
  await go(guest,"alerts","#game-alerts a");
  assert.match(await guest.locator("#game-alerts a").getAttribute("href"),/^\/signin-with-chatgpt/);
  await go(player,"play","[data-save-places]");
  await player.fill("#finder-location",venue);
  await player.selectOption("#filters [name=level]","6");
  await player.selectOption("#filters [name=flex]","1");
  await player.click('[data-weekday="1"]');
  await player.selectOption("#filters [name=when]","evening");
  await player.click("[data-save-places]");
  await player.click("[data-game-alerts]");
  await visible(player,action("on"));
  const post=async (overrides={})=>(await api(host,"games",{
    visibility:"public",hostName:"Host",date:"2099-07-27",hour:"19:00",duration:60,
    station:"Test station",venue,format:"singles",level:"5",booked:true,open:1,fee:0,
    requestKey:crypto.randomUUID(),...overrides
  },201)).id;
  await post();
  await player.click(action("on"));
  await visible(player,action("off"));
  await layout(player,lang);
  await post({level:"2"});
  await post({visibility:"unlisted"});
  await post({hour:"09:00"});
  const match=await post();
  await go(other,"play","#game-alert-banner a");
  await other.click("#game-alert-banner a");
  const row='#game-alerts .finder-row';
  await visible(other,row);
  assert.equal(await other.locator(row).count(),1);
  assert.equal(await other.locator(row+" a").getAttribute("href"),"#live/"+match);
  await layout(other,lang);
  await other.click(action("read"));
  await other.locator(action("read")).waitFor({state:"detached"});
  await player.reload();
  await visible(player,row);
  assert.equal(await player.locator(".alertNew").count(),0);
  await player.click('#game-alerts a[href="#play?editSaved=1"]');
  await visible(player,"#place-options:not([hidden])");
  assert.equal(await player.inputValue("#filters [name=level]"),"6");
  assert.equal(await player.inputValue("#filters [name=when]"),"evening");
  await other.click(row+" a");
  await visible(other,"#livejoin");
  await player.click("[data-game-alerts]");
  await player.click(action("off"));
  await visible(player,action("on"));
  await post();
  assert.equal((await api(player,"profiles/game-alerts")).unread,0);
  assert.deepEqual((await api(player,"profiles/places")).places,[venue]);
  check();
}
