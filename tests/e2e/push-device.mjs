// Local-only integration. Real service worker registration, simulated browser
// permission and push provider. No OS notifications, network delivery or real identities.
import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createServer} from "node:http";
import {once} from "node:events";
import worker from "../../dist/server/index.js";
import {workerFixture} from "../worker-fixture.mjs";
import {layout,visible} from "./helpers.mjs";

test("enrol a browser, send a test, post with all tabs closed, reopen and opt out",async t=>{
  const port=Number(process.env.E2E_PORT || 43220), origin="http://127.0.0.1:"+port;
  const {DB,device}=workerFixture(t);
  const host=device("host");
  const server=createServer(async(req,res)=>{
    const chunks=[];
    for await (const chunk of req) chunks.push(chunk);
    const response=await worker.fetch(new Request(origin+req.url,{
      method:req.method,headers:{...req.headers,"oai-authenticated-user-id":"player"},
      ...(chunks.length?{body:Buffer.concat(chunks)}:{})
    }),{DB});
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  server.listen(port,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>server.close());
  const endpoint="https://fcm.googleapis.com/fcm/send/synthetic";
  const outbound=[];
  t.mock.method(globalThis,"fetch",async (url,request)=>{
    assert.equal(url,endpoint);
    outbound.push(request.body.length);
    return new Response(null,{status:201});
  });
  const {chromium}=createRequire(import.meta.url)("playwright");
  const browser=await chromium.launch({channel:"chrome"});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:375,height:812},isMobile:true,hasTouch:true});
  await context.addInitScript(endpoint=>{
    Object.defineProperty(Notification,"requestPermission",{value:async()=>"granted"});
    const sub=()=>({endpoint,toJSON:()=>JSON.parse(localStorage.getItem("test-sub")),
      unsubscribe:async()=>{localStorage.removeItem("test-sub");return true;}});
    PushManager.prototype.getSubscription=async()=>localStorage.getItem("test-sub")?sub():null;
    PushManager.prototype.subscribe=async options=>{
      if(!options.userVisibleOnly || options.applicationServerKey.length!==65) throw Error("key");
      const pair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
      const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
      const keys={p256dh:encode(await crypto.subtle.exportKey("raw",pair.publicKey)),auth:encode(crypto.getRandomValues(new Uint8Array(16)))};
      localStorage.setItem("test-sub",JSON.stringify({endpoint,keys}));
      return sub();
    };
  },endpoint);
  const player=device("player");
  const {scope}=await (await player("/places",undefined,"profiles")).json();
  await player("/places",{places:["用賀駅"],scope},"profiles");
  const open=async lang=>{
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(origin+"/?lang="+lang+"#alerts");
    return page;
  };
  const first=await open("en");
  await first.click('[data-alert-action="on"]');
  await first.click('[data-alert-action="device-on"]');
  await visible(first,'[data-alert-action="device-off"]');
  assert.deepEqual(outbound,[4096]);
  assert.equal(await first.evaluate(async()=>(await navigator.serviceWorker.ready).active.scriptURL),origin+"/push-worker.js");
  await layout(first,"en");
  await first.close();
  const post=()=>host("",{station:"Yoga Station",hostName:"Host",visibility:"public",date:"2099-07-27",hour:"09:00",
    duration:60,format:"singles",level:"5",fee:0,booked:false,open:1,requestKey:crypto.randomUUID()});
  assert.equal((await post()).status,201);
  assert.deepEqual(outbound,[4096,4096]);
  const second=await open("ja");
  await visible(second,".alertNew");
  await layout(second,"ja");
  await second.click('[data-alert-action="device-off"]');
  await visible(second,'[data-alert-action="device-on"]');
  await post();
  assert.equal(outbound.length,2);
  assert.equal((await (await player("/game-alerts",undefined,"profiles")).json()).unread,2);
});
