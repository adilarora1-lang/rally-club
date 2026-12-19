import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";

test("active guest alerts are opt-in, deduplicated and keep details off the lock screen",()=>{
  const local=[], browser=[];
  let enabled=false;
  class Notification {
    static permission="granted";
    constructor(title,details) { browser.push({title,...details}); }
  }
  const ctx=vm.createContext({
    document:{addEventListener(){},querySelector(){return null;},hidden:false},
    window:{Notification,isSecureContext:true}, Notification,
    localStorage:{getItem:()=>enabled?"on":null},
    txt:(_,en)=>en,toast:msg=>local.push(msg),route:()=>"home",meta:s=>s,esc:s=>s,
  });
  vm.runInContext(readFileSync(new URL("../dist/sessions.js",import.meta.url),"utf8"),ctx);
  const slot={mine:"offered",offerUntil:Date.now()+1800000,entry:1,court:"Private court"};
  const game={session:true,slots:[slot],id:"private-id",venue:"Private venue"};
  ctx.placeUpdates([game]);
  ctx.placeUpdates([game]);
  assert.equal(local.length,1);
  assert.match(local[0],/Respond by.*JST/);
  assert.equal(browser.length,0);
  enabled=true;
  slot.offerUntil=Date.now()+899000;
  ctx.placeUpdates([game]);
  ctx.placeUpdates([game]);
  assert.equal(browser.length,1);
  assert.match(local.at(-1),/ending soon/);
  game.cancelled=true;
  ctx.placeUpdates([game]);
  assert.match(local.at(-1),/cancelled/);
  assert.equal(browser.length,2);
  assert.doesNotMatch(JSON.stringify(browser),/private/i);
  enabled=false;
  ctx.placeUpdates([],[{entry:2,expired:Date.now(),venue:"Venue",court:"A"}]);
  assert.match(local.at(-1),/Offer expired/);
  assert.equal(browser.length,2);
});

test("denying notification permission leaves in-app alerts available",async()=>{
  let onClick;
  const messages=[];
  class Notification {
    static permission="default";
    static async requestPermission(){ return this.permission="denied"; }
  }
  const ctx=vm.createContext({
    document:{addEventListener(type,fn){if(type==="click") onClick=fn;},hidden:false},
    window:{Notification,isSecureContext:true}, Notification,
    localStorage:{getItem:()=>null,setItem:()=>assert.fail("unexpected opt-in")},
    txt:(_,en)=>en,toast:msg=>messages.push(msg),meta:s=>s,esc:s=>s,
  });
  vm.runInContext(readFileSync(new URL("../dist/sessions.js",import.meta.url),"utf8"),ctx);
  assert.match(ctx.placeAlertControls(),/data-place-notify/);
  const button={isConnected:true,parentElement:{}};
  await onClick({target:{closest:sel=>sel==="[data-place-notify]"?button:null}});
  assert.match(button.parentElement.outerHTML,/In-app alerts only/);
  assert.doesNotMatch(button.parentElement.outerHTML,/data-place-notify/);
  ctx.notifyPlaceOnce("new","Place available");
  assert.deepEqual(messages,["Browser alerts unavailable.","Place available"]);
});
