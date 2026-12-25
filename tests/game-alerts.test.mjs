import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {workerFixture} from "./worker-fixture.mjs";

const game=(overrides={})=>({hostName:"Private host",details:"Private notes",meeting:"Gate five",
  date:"2099-07-27",hour:"19:00",duration:60,station:"用賀駅",venue:"用賀テニスコート",format:"singles",
  level:"5",fee:0,booked:true,visibility:"public",open:1,requestKey:crypto.randomUUID(),...overrides});
const session=(overrides={})=>({...game(),title:"Private team",slots:[{...game(),court:"A",capacity:2}],...overrides});
async function setup(t) {
  const {device,DB}=workerFixture(t);
  const host=device("host"), player=device("player"), other=device("other");
  const {scope}=await (await player("/places",undefined,"profiles")).json();
  const preferences={level:"6",flex:"1",windows:["13,18:00-21:00","6,am"]};
  const save=(places=["Yoga Station","Ariake Tennis Park"])=>player("/places",{scope,places,preferences},"profiles");
  const call=(action,options={},who=player)=>who("/game-alerts",action?{scope,action,...options}:undefined,"profiles");
  const alerts=async(...args)=>{
    const res=await call(...args);
    const data=await res.json();
    assert.equal(res.status,200,JSON.stringify(data));
    return data;
  };
  return {host,player,other,save,alerts,scope,call,device,DB};
}

test("saved search alerts are private, opt-in, future posts only and respect grouped Tokyo times",async t=>{
  const {host,player,other,save,alerts,scope,call,device}=await setup(t);
  assert.equal((await call("on",{},device())).status,401);
  assert.equal((await call("on",{},other)).status,409);
  assert.equal((await alerts("on")).enabled,false);
  await save();
  await host("",game());
  assert.equal((await alerts()).enabled,false);
  assert.deepEqual((await alerts("on")).items,[]);
  const posted=game(), {id}=await (await host("",posted)).json();
  await host("",posted);
  for(const change of [{visibility:"unlisted"},{hour:"21:00"},{hour:"10:00"},{date:"2099-07-28"},
    {level:"4"},{station:"Shibuya",venue:"other"}]) await host("",game(change));
  await player("",game());
  await save(); // Saving the same search must not dismiss an unread post.
  const list=await alerts("on");
  assert.deepEqual(list.items.map(i=>i.id),[id]);
  assert.equal(list.unread,1);
  assert.doesNotMatch(JSON.stringify(list),/Private|Gate five|requestKey/);
  assert.equal((await alerts(undefined,{},other)).unread,0);
  const second=await (await host("",game({hour:"18:00"}))).json();
  assert.equal((await alerts("read",{seq:list.items[0].seq})).unread,1);
  await player("/"+second.id+"/join",{name:"P"});
  assert.equal((await alerts()).unread,0);
  await host("/"+id+"/cancel",{});
  assert.equal((await alerts()).items.length,0);
  await host("",game());
  await save(["Yoga Station"]);
  assert.equal((await alerts()).unread,0);
  await host("",game());
  assert.equal((await alerts()).unread,1);
  await alerts("off");
  await host("",game());
  assert.equal((await alerts("on")).unread,0);
  await player("/places",{scope,places:[]},"profiles");
  assert.equal((await alerts()).enabled,false);
});

test("public sessions filter exact courts, spares never expose private invitations and revocation clears them",async t=>{
  const {host,player,save,alerts}=await setup(t);
  await save(); await alerts("on");
  const create=async details=>(await host("",details,"sessions")).json();
  const slot=session().slots[0];
  const multi=await create(session({slots:[slot,{...slot,court:"B",level:"2"},{...slot,court:"C",hour:"09:00"}]}));
  const privateSession=await create(session({visibility:"unlisted",venue:"有明テニスの森公園"}));
  const first=await alerts();
  assert.deepEqual(first.items.map(i=>[i.id,i.slot]),[[multi.id,0]]);
  assert.equal((await player("/"+multi.id+"/join",{slot:0,name:"P"},"sessions")).status,200);
  assert.equal((await alerts()).unread,0);
  const path="/"+privateSession.id;
  assert.equal((await host(path+"/publish",{confirmed:true,slot:0},"sessions")).status,200);
  const fresh=await alerts(), spare=fresh.items[0];
  assert.ok(spare.spare && spare.token && !spare.id);
  assert.ok(!JSON.stringify(fresh).includes(privateSession.id));
  assert.doesNotMatch(JSON.stringify(fresh),/Private|Gate five|用賀駅/);
  await host(path+"/revoke",{slot:0,token:spare.token},"sessions");
  assert.deepEqual((await alerts()).items,[]);
});

test("encrypted device pushes send once per matching post and expire safely without affecting bookings",async t=>{
  const {host,save,alerts,call,player,scope}=await setup(t);
  await save();
  assert.equal((await call("key")).status,409);
  await alerts("on");
  const key=await alerts("key");
  assert.ok(key.publicKey && !key.privateKey);
  assert.deepEqual(await alerts("key"),key);
  const pair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
  const keys={p256dh:Buffer.from(await crypto.subtle.exportKey("raw",pair.publicKey)).toString("base64url"),
    auth:Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url")};
  const endpoint="https://web.push.apple.com/test-device";
  const subscribe=url=>call("subscribe",{subscription:{endpoint:url,keys},lang:"ja"});
  for(const bad of ["https://example.org/device","http://web.push.apple.com/x","https://web.push.apple.com.fake.org/path","https://fcm.googleapis.com/other/path"])
    assert.equal((await subscribe(bad)).status,400);
  assert.equal((await subscribe(endpoint)).status,200);
  assert.equal((await alerts()).devices.length,1);
  assert.ok(!JSON.stringify(await alerts()).includes(endpoint));
  const requests=[];
  let status=201;
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    requests.push({url,init});
    return new Response(null,{status});
  });
  const post=session({slots:[session().slots[0],{...session().slots[0],court:"B"}]});
  await host("",post,"sessions");
  await host("",post,"sessions");
  await host("",game({visibility:"unlisted"}));
  await host("",game({level:"1"}));
  await player("",game());
  assert.equal(requests.length,1);
  const {url,init}=requests[0];
  assert.equal(url,endpoint);
  assert.equal(init.redirect,"error");
  assert.equal(init.headers["content-encoding"],"aes128gcm");
  assert.match(init.headers.authorization,/^vapid /);
  assert.equal(init.body.length,4096);
  status=410;
  assert.equal((await host("",game())).status,201);
  assert.deepEqual((await alerts()).devices,[]);
  await subscribe(endpoint);
  await alerts("device-off",{endpoint});
  assert.equal((await alerts()).devices.length,0);
  await subscribe(endpoint);
  await alerts("off");
  await alerts("on");
  assert.equal((await alerts()).devices.length,0);
  await subscribe(endpoint);
  await player("/places",{scope,places:[]},"profiles");
  await save(); await alerts("on");
  assert.equal((await alerts()).devices.length,0);
  await host("",game());
  assert.equal(requests.length,2);
});

test("a rejected test notification leaves the in-app inbox enabled with no stale device",async t=>{
  const {save,alerts,call}=await setup(t);
  await save(); await alerts("on");
  const pair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
  const keys={p256dh:Buffer.from(await crypto.subtle.exportKey("raw",pair.publicKey)).toString("base64url"),
    auth:Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url")};
  const subscription={endpoint:"https://web.push.apple.com/example",keys};
  t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:403}));
  const res=await call("subscribe",{subscription,lang:"en",test:true});
  assert.equal(res.status,503);
  assert.equal((await res.json()).error,"push_unavailable");
  const inbox=await alerts();
  assert.deepEqual(inbox.devices,[]);
  assert.equal(inbox.enabled,true);
});

test("push worker shows a generic localized alert and opens only the signed-in inbox",async()=>{
  const events={};
  let shown,url;
  const self={addEventListener:(name,fn)=>events[name]=fn,registration:{showNotification:(title,options)=>{shown=options;}},
    clients:{openWindow:path=>{url=path;}}};
  vm.runInNewContext(readFileSync(new URL("../dist/push-worker.js",import.meta.url),"utf8"),{self});
  for(const lang of ["en","ja"]) {
    events.push({data:{json:()=>({lang,venue:"Private",url:"https://other.test"})},waitUntil(){}});
    assert.match(shown.body,lang==="ja"?/保存/:/new game/);
    assert.doesNotMatch(shown.body,/Private/);
    events.notificationclick({notification:{...shown,close(){}},waitUntil(){}});
    assert.equal(url,"/?lang="+lang+"#alerts");
    events.push({data:{json:()=>({lang,test:true})},waitUntil(){}});
    assert.match(shown.body,lang==="ja"?/テスト/:/Test notification/);
  }
});
