import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import worker from "../dist/server/index.js";
import { workerFixture } from "./worker-fixture.mjs";

function gameFixture(t, resource = "games") {
  const { device, DB } = workerFixture(t, resource);
  const post = async (client) => {
    const r = await client("", { station: "Yoga", hostName: "Host", date: "2099-01-01", hour: "09:00",
      visibility: "unlisted", duration: 60, open: 3, fee: 0, booked: false, format: "doubles",
      level: "7", requestKey: crypto.randomUUID() });
    assert.equal(r.status, 201);
    return "/" + (await r.json()).id;
  };
  return { device, post, DB };
}

test("signed-in bookings follow the account across devices and stay private on a shared browser", async t => {
  const { device, post } = gameFixture(t);
  const cookie = crypto.randomUUID(), host = device("host", cookie), host2 = device("host");
  const guest = device("player"), guest2 = device("player"), other = device("other", cookie);
  const path = await post(host);
  assert.equal((await (await host2(path)).json()).isHost, true);
  for (const outsider of [other, device(null, cookie)]) {
    assert.deepEqual((await (await outsider("/mine")).json()).items, []);
    assert.equal((await outsider(path + "/cancel", {})).status, 403);
  }
  await Promise.all([guest(path + "/join", {name:"Mei"}), guest2(path + "/join", {name:"Mei"})]);
  assert.equal((await (await guest2("/mine")).json()).items[0].role, "player");
  assert.deepEqual((await (await host2(path)).json()).roster, ["Mei"]);
  await guest2(path + "/leave", {});
  assert.deepEqual((await (await guest("/mine")).json()).items, []);
  assert.equal((await (await host2(path + "/cancel", {})).json()).cancelled, true);
});

test("guest claims need the original cookie and stay idempotent across overlapping roles", async t => {
  const { device, post } = gameFixture(t);
  const h = crypto.randomUUID(), p = crypto.randomUUID();
  const path = await post(device(null,h));
  const claim = path + "/claim", join = path + "/join";
  assert.equal((await device("other")(claim, {})).status, 403);
  assert.equal((await device(null,h)(claim, {})).status, 401);
  await device(null,p)(join, {name:"guest"});
  await device("player")(join, {name:"account"});
  const oldPlayer = device("player",p);
  assert.equal((await (await oldPlayer(path)).json()).claimable, true);
  assert.equal((await oldPlayer(claim, {})).status, 200);
  assert.equal((await oldPlayer(claim, {})).status, 200);
  assert.equal((await (await device(null,h)(path)).json()).remaining, 2);
  assert.equal((await (await device(null,p)(path)).json()).joined, false);
  await device("host")(join, {name:"host from second device"});
  const host = device("host",h);
  assert.equal((await (await host(claim, {})).json()).isHost, true);
  assert.deepEqual((await (await device("host")(path)).json()).roster, ["account"]);
  assert.equal((await (await device(null,h)(path)).json()).isHost, false);
  assert.equal((await device("other",h)(claim, {})).status, 403);
  assert.equal((await (await device("host")("/mine")).json()).items.length, 1);
});

test("shared session holds released places in order, enforces overlap and keeps names on the host roster", async t => {
  const {device}=gameFixture(t,"sessions");
  const host=device("host"), players=Array.from({length:25},(_,i)=>device("player"+i));
  const slot={court:"A",hour:"09:00",duration:60,capacity:2,level:"5",fee:500};
  const draft={title:"Sunday tennis",venue:"Yoga",hostName:"Host",date:"2099-01-01",
    slots:[slot,{...slot,court:"B"},{...slot,hour:"10:00"}],requestKey:crypto.randomUUID()};
  assert.equal((await host("",{...draft,slots:[slot,slot]})).status,400);
  const path="/"+(await (await host("",draft)).json()).id;
  assert.equal("/"+(await (await host("",draft)).json()).id,path);
  const views=await Promise.all(players.map((player,i)=>player(path+"/join",{slot:0,name:"Player "+i})));
  assert(views.every(v=>v.status===200));
  const view=async client=>(await (await client(path)).json()).slots[0];
  const initial=await view(host);
  assert.equal(initial.roster.filter(e=>e.status==="confirmed").length,2);
  assert.equal(initial.waiting,23);
  assert.deepEqual(initial.roster.slice(2).map(e=>e.position),Array.from({length:23},(_,i)=>i+1));
  const [a,b,c,d]=initial.roster.map(e=>players[Number(e.name.split(" ")[1])]);
  assert.equal((await a(path+"/join",{slot:1,name:"A"})).status,409);
  assert.equal((await a(path+"/join",{slot:2,name:"A"})).status,200);
  assert.equal((await a(path+"/cancel",{})).status,403);
  assert.equal((await view(c)).roster,undefined);
  await a(path+"/leave",{slot:0});
  assert.equal((await view(c)).mine,"offered");
  assert.equal((await d(path+"/accept",{slot:0})).status,409);
  await b(path+"/leave",{slot:0});
  await d(path+"/accept",{slot:0});
  assert.equal((await view(c)).mine,"offered");
  await c(path+"/leave",{slot:0});
  assert.equal((await view(host)).roster.filter(e=>e.status==="offered").length,1);
  const guestCookie=crypto.randomUUID(), guest=device(null,guestCookie), signed=device("linked",guestCookie);
  await guest(path+"/join",{slot:2,name:"Guest"});
  assert.equal((await signed(path+"/claim",{slot:2})).status,200);
  assert.equal((await (await device("linked")(path)).json()).slots[2].mine,"confirmed");
  assert.equal((await (await guest(path)).json()).slots[2].mine,null);
  await device("host")(path+"/cancel",{});
  assert.equal((await d(path+"/join",{slot:2,name:"D"})).status,409);
});

const schedule = async client => (await (await client("/mine", undefined, "games")).json()).items;
const court = {court:"A",hour:"09:00",duration:60,capacity:1,fee:500,level:"4"};
const sessionDraft = () => ({hostName:"Host",title:"Weekend",venue:"Tennis Park",meeting:"Gate",
  date:"2099-01-01",slots:[court,{...court,court:"B",hour:"10:00"}],requestKey:crypto.randomUUID()});

test("schedule groups personal slots, protects rosters, advances offers and excludes other accounts", async t => {
  const {device}=gameFixture(t,"sessions");
  const host=device("host"), a=device("first"), b=device("second"), c=device("third");
  const path="/"+(await (await host("",sessionDraft())).json()).id;
  const reserve=(client,slot)=>client(path+"/join",{slot,name:"Private player"});
  for (const player of [a,b,c]) await reserve(player,0);
  await reserve(host,1);
  await reserve(b,1);
  const slots=async player=>(await schedule(player))[0].slots;
  assert.deepEqual((await slots(host)).map(s=>s.mine),[null,"confirmed"]);
  assert.equal((await schedule(host))[0].role,"host");
  assert.deepEqual((await slots(b)).map(s=>s.position),[1,1]);
  assert.equal((await slots(c))[0].position,2);
  assert.equal((await slots(c)).length,1);
  assert.doesNotMatch(JSON.stringify(await schedule(b)),/Private player|roster|requestKey/);
  assert.deepEqual(await schedule(device("other")),[]);
  await a(path+"/leave",{slot:0});
  const offer=(await slots(device("second")))[0];
  assert.equal(offer.mine,"offered");
  const choice={slot:0,entry:offer.entry};
  assert.equal((await c(path+"/decline",choice)).status,409);
  assert.equal((await b(path+"/decline",choice)).status,200);
  assert.equal((await b(path+"/accept",choice)).status,409);
  const next=(await slots(c))[0];
  assert.equal(next.mine,"offered");
  assert.equal((await c(path+"/accept",{slot:0,entry:next.entry})).status,200);
  assert.equal((await c(path+"/decline",{slot:0,entry:next.entry})).status,409);
  assert.equal((await slots(c))[0].mine,"confirmed");
  await host(path+"/cancel",{});
  assert.equal((await schedule(c))[0].cancelled,true);
});

test("linking guest schedule moves the entry to the account without exposing other devices",async t=>{
  const {device}=gameFixture(t,"sessions");
  const browser=crypto.randomUUID(), guest=device(null,browser), linked=device("linked",browser);
  const path="/"+(await (await device("host")("",sessionDraft())).json()).id;
  await guest(path+"/join",{slot:0,name:"Guest"});
  assert.equal((await schedule(linked))[0].slots[0].guestEntry,true);
  assert.deepEqual(await schedule(device("linked")),[]);
  await linked(path+"/claim",{slot:0});
  assert.deepEqual(await schedule(guest),[]);
  assert.equal((await schedule(device("linked")))[0].slots[0].mine,"confirmed");
});

test("only session host can repeat, with fresh empty slots and no old footage or roster",async t=>{
  const {device}=gameFixture(t,"sessions");
  const host=device("host"), other=device("other");
  const draft=sessionDraft(), source=(await (await host("",draft)).json()).id;
  const path="/"+source;
  for(const p of [other,device("waiting")]) await p(path+"/join",{slot:0,name:"Other"});
  const repeat={...draft,repeatOf:source,requestKey:crypto.randomUUID(),date:"2099-01-08",
    confirmed:true,booked:false,visibility:"unlisted",slots:[{...court,court:"New court"}]};
  assert.equal((await other("",repeat)).status,403);
  assert.equal((await host("",{...repeat,confirmed:false})).status,400);
  assert.equal((await host("",{...repeat,visibility:"public"})).status,400);
  assert.equal((await host("",{...repeat,slots:[court,court]})).status,400);
  const [a,b]=await Promise.all([host("",repeat),host("",repeat)]);
  const id=(await a.json()).id;
  assert.notEqual(id,source);
  assert.equal((await b.json()).id,id);
  const copy=await (await host("/"+id)).json();
  assert.equal(copy.slots.length,1);
  assert.equal(copy.slots[0].court,"New court");
  assert.equal(copy.booked,false);
  assert.deepEqual(copy.videos,[]);
  assert.deepEqual(copy.slots[0].roster,[]);
  assert.equal(copy.slots[0].waiting,0);
  assert.equal((await schedule(host)).length,2);
  await host("/"+id+"/cancel",{});
  const old=await (await host(path)).json();
  assert.equal(old.cancelled,false);
  assert.equal(old.slots[0].roster.length,2);
});

test("repeating a game checks ownership, prevents duplicate posts and keeps source and visibility independent",async t=>{
  const {device,post}=gameFixture(t);
  const host=device("host"), player=device("player");
  const path=await post(host);
  await player(path+"/join",{name:"Test"});
  const source=await (await host(path)).json();
  const repeat={...source,date:"2099-01-08",court:"3",repeatOf:source.id,
    requestKey:crypto.randomUUID(),confirmed:true,booked:false};
  assert.equal((await player("",repeat)).status,403);
  assert.equal((await host("",{...repeat,confirmed:false})).status,400);
  assert.equal((await host("",{...repeat,booked:undefined})).status,400);
  const [a,b]=await Promise.all([host("",repeat),host("",repeat)]);
  const copy=await a.json();
  assert.equal((await b.json()).id,copy.id);
  assert.notEqual(copy.id,source.id);
  assert.equal(copy.remaining,source.open);
  assert.deepEqual(copy.roster,[]);
  assert.equal(copy.visibility,"unlisted");
  assert.equal((await (await player("")).json()).items.length,0);
  assert.equal((await schedule(host)).length,2);
  assert.equal((await schedule(player)).length,1);
  await host("/"+copy.id+"/cancel",{});
  assert.deepEqual(await (await host(path)).json(),source);
  for(const date of ["2099-01-03","2099-01-04","2099-01-05"])
    await host("",{...repeat,visibility:"public",date,requestKey:crypto.randomUUID()});
  const dates=async query=>(await (await player(query)).json()).items.map(g=>g.date);
  assert.deepEqual(await dates("?date=2099-01-03&date=2099-01-04&area=Yoga&level=7"),["2099-01-03","2099-01-04"]);
  assert.deepEqual(await dates("?date=2099-01-04"),["2099-01-04"]);
  assert.deepEqual(await dates("?date=2099-01-03&date=2099-01-04&format=singles"),[]);
});

test("private lists snapshot only approved mutual friends, never reserve places, and follow the account",async t=>{
  const {device,post}=gameFixture(t);
  const host=device("captain"),friend=device("friend"),other=device("other");
  const circles=(client,body)=>client("",body,"circles");
  const profile=async (client,name)=>(await (await client("/me",{name,years:5,level:"7",listed:true},"profiles")).json()).profile.id;
  const owner=await profile(host,"Captain"),a=await profile(friend,"Friend"),b=await profile(other,"Other");
  const act=(client,id,action)=>client("/friends",{id,action},"profiles");
  const event=(await post(host)).slice(1);
  assert.equal((await circles(device(null))).status,401);
  const list={action:"save",members:[a],name:"Saturday tennis"};
  await act(host,a,"request");
  assert.equal((await circles(host,list)).status,409);
  await act(friend,owner,"accept");
  const {id}=await (await circles(host,list)).json();
  assert.ok(id);
  assert.equal((await (await circles(device("captain"))).json()).groups[0].name,list.name);
  assert.equal((await circles(other,{action:"delete",id})).status,404);
  const invite={action:"invite",id,members:[a],kind:"live",event};
  assert.equal((await circles(host,{...invite,event:(await post(other)).slice(1)})).status,403);
  assert.deepEqual(await (await circles(host,invite)).json(),{sent:1});
  const history=await (await host("?history=1",undefined,"circles")).json();
  assert.equal(history.groups[0].history[0].event,event);
  assert.equal(history.groups[0].history[0].title,"Yoga");
  await act(host,b,"request");await act(other,owner,"accept");
  await circles(host,{...list,id,members:[a,b]});
  assert.equal((await circles(host,invite)).status,409);
  assert.deepEqual(await (await circles(other)).json(),{groups:[],invitations:[]});
  assert.deepEqual(await (await circles(device("friend"))).json(),{groups:[],invitations:[{name:"Captain",kind:"live",event}]});
  assert.deepEqual((await (await friend("/mine")).json()).items,[]);
  await circles(friend,{action:"dismiss",event});
  assert.deepEqual(await (await circles(host,{...invite,members:[a,b]})).json(),{sent:1});
  assert.equal((await (await circles(friend)).json()).invitations.length,0);
  await act(other,owner,"remove");
  assert.equal((await (await circles(other)).json()).invitations.length,0);
  const session=await host("",{requestKey:crypto.randomUUID(),date:"2099-01-02",venue:"Yoga",title:"Weekend",hostName:"QA",
    slots:[{hour:"11:00",duration:60,capacity:4,court:"A",fee:500,level:"7"}]},"sessions");
  const sessionId=(await session.json()).id;
  assert.deepEqual(await (await circles(host,{...invite,kind:"session",event:sessionId})).json(),{sent:1});
  assert.equal((await (await circles(friend)).json()).invitations[0].event,sessionId);
  await host("/"+sessionId+"/cancel",{},"sessions");
  assert.equal((await (await circles(friend)).json()).invitations.length,0);
});

// Product — shared session deadlines and one-use public places.
const newSession = async (host, draft=sessionDraft()) => {
  const r=await host("",draft);
  assert.equal(r.status,201);
  return "/"+(await r.json()).id;
};
const json = async response => (await response).json();
const book = (client,path,slot=0) => client(path+"/join",{slot,name:"Private player"});
const list = async (client,query="") => (await json(client("/spares"+query))).items;
const publish = (host,path,slot=0) => host(path+"/publish",{slot,confirmed:true});
const choiceAt = async (client,path) => (await json(client(path))).slots[0];

test("host reserves selected slots once, repeat resets publication and checks self-overlaps", async t=>{
  const {device}=gameFixture(t,"sessions"), host=device(), draft=sessionDraft();
  draft.slots=draft.slots.map(s=>({...s,reserveSelf:true,format:"singles",capacity:2}));
  draft.booked=true;
  assert.equal((await host("",{...draft,slots:[draft.slots[0],{...draft.slots[0],court:"B"}]})).status,409);
  const path=await newSession(host,draft);
  const {slots,booked}=await json(host(path));
  assert.equal(booked,true);
  assert.deepEqual(slots.map(s=>[s.open,s.mine,s.format]),[[1,"confirmed","singles"],[1,"confirmed","singles"]]);
  await host(path+"/leave",{slot:0});
  assert.equal(await newSession(host,draft),path);
  assert.equal((await choiceAt(host,path)).open,2);
  await publish(host,path);
  const copy=await newSession(host,{...draft,repeatOf:path.slice(1),visibility:"unlisted",confirmed:true,
    requestKey:crypto.randomUUID(),booked:false,slots:draft.slots.map(s=>({...s,reserveSelf:false}))});
  assert.equal((await choiceAt(host,copy)).mine,null);
  assert.equal((await choiceAt(host,copy)).spareToken,undefined);
  assert.equal((await json(host(copy))).booked,false);
});

test("idle expiry advances multiple turns, rejects stale actions and preserves the original clock",async t=>{
  const {device}=gameFixture(t,"sessions"), host=device(), a=device(), b=device(), c=device(), d=device();
  const now=Date.parse("2098-12-28T00:00:00Z");
  t.mock.timers.enable({apis:["Date"],now});
  const path=await newSession(host);
  for (const p of [a,b,c,d]) await book(p,path);
  await a(path+"/leave",{slot:0});
  const first=await choiceAt(b,path);
  assert.equal(first.offerUntil,now+1800000);
  t.mock.timers.tick(3600000);
  const [r1,r2,r3]=await Promise.all([b(path+"/accept",{slot:0,entry:first.entry}),
    c(path+"/accept",{slot:0}),schedule(d)]);
  assert.equal(r1.status,409);
  assert.equal(r2.status,409);
  assert.equal(r3[0].slots[0].offerUntil,now+5400000);
  assert.equal((await json(b("/mine",undefined,"games"))).expired[0].entry,first.entry);
  assert.equal((await choiceAt(b,path)).mine,null);
  assert.equal((await choiceAt(d,path)).mine,"offered");
  assert.equal((await publish(host,path)).status,409);
  await d(path+"/decline",{slot:0,entry:(await choiceAt(d,path)).entry});
  assert.equal((await choiceAt(host,path)).open,1);
});

test("scheduled sweep advances parallel holds in order, caps offers at start and blocks cancelled actions",async t=>{
  const {device,DB}=gameFixture(t,"sessions"), host=device("host");
  const players=Array.from({length:6},()=>device());
  const now=Date.parse("2099-01-01T08:10:00+09:00");
  t.mock.timers.enable({apis:["Date"],now});
  const path=await newSession(host,{...sessionDraft(),slots:[{...court,capacity:2}]});
  for (const p of players) await book(p,path);
  await Promise.all(players.slice(0,2).map(p=>p(path+"/leave",{slot:0})));
  assert.equal((await choiceAt(players[2],path)).offerUntil,now+1800000);
  t.mock.timers.tick(1800000);
  await worker.scheduled({}, {DB});
  for (const p of players.slice(4)) {
    const slot=await choiceAt(p,path);
    assert.equal(slot.mine,"offered");
    assert.equal(slot.offerUntil,now+3000000);
  }
  const entry=(await choiceAt(players[4],path)).entry;
  const both=await Promise.all(["accept","decline"].map(action=>players[4](path+"/"+action,{slot:0,entry})));
  assert.deepEqual(both.map(r=>r.status).sort(),[200,409]);
  await host(path+"/cancel",{});
  assert.equal((await players[5](path+"/accept",{slot:0})).status,409);
  assert.equal((await choiceAt(players[5],path)).offerUntil,null);
});

test("spare listing and winner schedule never expose invitation, host, roster, notes or adjacent slots",async t=>{
  const {device}=gameFixture(t,"sessions"),host=device("host"), guest=device(), other=device();
  const draft={...sessionDraft(),title:"Hidden title",meeting:"Secret gate",hostName:"Private host",
    slots:[{...court,format:"singles"},{...court,hour:"10:00",court:"Hidden court"}]};
  const path=await newSession(host,draft);
  await book(other,path,1);
  assert.deepEqual(await list(guest),[]);
  assert.equal((await publish(other,path)).status,403);
  assert.equal((await host(path+"/publish",{slot:0})).status,400);
  assert.equal((await publish(host,path)).status,200);
  assert.equal((await publish(host,path,1)).status,409);
  const [p]=await list(guest,"?format=singles&area=park&level=4&when=am&date=2099-01-01");
  assert(p.token && p.token!==path.slice(1));
  assert.deepEqual(await list(guest,"?format=doubles"),[]);
  assert.equal((await guest("/spares/"+p.token+"/join",{name:"Public player"})).status,200);
  assert.deepEqual(await list(other),[]);
  const mine=await schedule(guest);
  assert.equal(mine.length,1);
  assert.equal(mine[0].spare,true);
  assert.equal(mine[0].slots.length,1);
  for (const value of [p,mine]) {
    assert(!JSON.stringify(value).includes(path.slice(1)));
    assert.doesNotMatch(JSON.stringify(value),/Hidden|Secret|Private|roster|meeting|outing|hostName|sessionId|entry|requestKey/);
  }
  assert.equal((await guest("/"+p.token)).status,404);
  assert.equal((await choiceAt(host,path)).roster[0].name,"Public player");
  assert.equal((await other("/spares/"+p.token+"/leave",{})).status,404);
  await book(other,path);
  await guest("/spares/"+p.token+"/leave",{});
  assert.equal((await choiceAt(other,path)).mine,"offered");
  assert.deepEqual(await list(other),[]);
  assert.deepEqual(await schedule(guest),[]);
});

test("one single-use public place, even with extra capacity, and stale revocation cannot close a fresh listing",async t=>{
  const {device}=gameFixture(t,"sessions"), host=device(),a=device(),b=device();
  const path=await newSession(host,{...sessionDraft(),slots:[{...court,capacity:4}]});
  await publish(host,path);
  const [old]=await list(a);
  const revoke={slot:0,token:old.token};
  assert.equal((await a(path+"/revoke",revoke)).status,403);
  assert.equal((await host(path+"/revoke",revoke)).status,200);
  await publish(host,path);
  assert.equal((await host(path+"/revoke",revoke)).status,409);
  assert.equal((await a("/spares/"+old.token+"/join",{name:"A"})).status,409);
  const [p]=await list(b);
  const results=await Promise.all([a,b].map(c=>c("/spares/"+p.token+"/join",{name:"Guest"})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal((await choiceAt(host,path)).open,3);
  assert.deepEqual(await list(a),[]);
  await publish(host,path);
  const [next]=await list(a);
  await host(path+"/cancel",{});
  assert.deepEqual(await list(a),[]);
  assert.equal((await device()("/spares/"+next.token+"/join",{name:"Guest"})).status,409);
});

test("private join and public join cannot overfill a court or bypass a queue",async t=>{
  const {device}=gameFixture(t,"sessions"),host=device(),a=device(),b=device();
  const path=await newSession(host);
  await publish(host,path);
  const [p]=await list(a);
  await Promise.all([book(a,path),b("/spares/"+p.token+"/join",{name:"B"})]);
  const slot=await choiceAt(host,path);
  assert.equal(slot.roster.filter(e=>e.status==="confirmed").length,1);
  assert.equal((await publish(host,path)).status,409);
  assert.deepEqual(await list(a),[]);
});

test("migration only assigns a fresh deadline to legacy offers within capacity", t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const dir=new URL("../drizzle/",import.meta.url);
  for (const file of readdirSync(dir).filter(f=>f.endsWith(".sql") && f<"0010").sort())
    db.exec(readFileSync(new URL(file,dir),"utf8"));
  const now=Date.now();
  const details=JSON.stringify({slots:[{capacity:2,start:now+86400000}]});
  db.prepare("INSERT INTO court_sessions(id,host,request_key,details) VALUES(?,?,?,?)")
    .run("test","host","request",details);
  for (const player of ["confirmed","first","second"])
    db.prepare("INSERT INTO court_entries(session,slot,player,name,confirmed) VALUES(?,?,?,?,?)")
      .run("test",0,player,player,Number(player==="confirmed"));
  db.exec(readFileSync(new URL("0012_session_places.sql",dir),"utf8"));
  const [a,b,c]=db.prepare("SELECT offer_until FROM court_entries ORDER BY seq").all();
  assert.equal(a.offer_until,null);
  assert(Math.abs(b.offer_until-now-1800000)<3000);
  assert.equal(c.offer_until,null);
});

test("only the original guest can link a public booking and linking never reveals private data",async t=>{
  const {device}=gameFixture(t,"sessions"),host=device("host"),cookie=crypto.randomUUID();
  const guest=device(null,cookie),linked=device("linked",cookie),second=device("linked");
  const path=await newSession(host);
  await publish(host,path);
  const [p]=await list(guest), url="/spares/"+p.token;
  assert.equal((await host(url+"/join",{name:"Host"})).status,409);
  await guest(url+"/join",{name:"Guest"});
  assert.equal((await second(url+"/claim",{})).status,404);
  assert.equal((await linked(url+"/claim",{})).status,200);
  assert.deepEqual(await schedule(guest),[]);
  const mine=await schedule(second);
  assert.equal(mine[0].slots[0].guestEntry,false);
  assert(!JSON.stringify(mine).includes(path.slice(1)));
  assert.equal((await guest(url+"/leave",{})).status,404);
  assert.equal((await second(url+"/leave",{})).status,200);
  assert.deepEqual(await list(guest),[]);
});

test("public claim and withdrawal race results in just one successful action",async t=>{
  const {device}=gameFixture(t,"sessions"),host=device(),player=device();
  const path=await newSession(host);
  await publish(host,path);
  const [{token}]=await list(player);
  const results=await Promise.all([player("/spares/"+token+"/join",{name:"G"}),
    host(path+"/revoke",{slot:0,token})]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal((await choiceAt(host,path)).open,Number(results[1].status===200));
  assert.deepEqual(await list(player),[]);
});

test("area aliases work before game pagination and on public spare venues", async t=>{
  const {device} = gameFixture(t);
  const host=device("host"), guest=device();
  const post = async (station,date) => {
    const result = await host("",{station,hostName:"Host",date,hour:"09:00",duration:60,
      visibility:"public",open:1,format:"singles",level:"5",fee:0,booked:false,requestKey:crypto.randomUUID()});
    assert.equal(result.status,201);
    return (await result.json()).id;
  };
  for(let i=0;i<130;i++) await post("上用賀","2099-01-01");
  const ids = [];
  for(let i=0;i<32;i++) ids.push(await post(i%2 ? "用賀駅" : "Yōga Station","2099-01-02"));
  const page = await json(guest("?area=Yoga"));
  assert.equal(page.items.length,30);
  const rest = await json(guest("?"+new URLSearchParams({area:"用賀",after:page.next})));
  assert.equal(rest.next,null);
  assert.deepEqual([...page.items,...rest.items].map(g=>g.id), ids.sort());
  const sessionAPI = (path,body) => host(path,body,"sessions");
  const path = await newSession(sessionAPI,{...sessionDraft(),venue:"用賀テニスコート"});
  assert.equal((await publish(sessionAPI,path)).status,200);
  const publicSpares = async area => (await json(guest("/spares?area="+area,undefined,"sessions"))).items;
  assert.equal((await publicSpares("Yoga")).length,1);
  assert.deepEqual(await publicSpares("Kamiyoga"),[]);
});
