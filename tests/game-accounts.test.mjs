import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import worker from "../dist/server/index.js";

function gameFixture(t, resource = "games") {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const dir = new URL("../drizzle/", import.meta.url);
  for (const file of readdirSync(dir).filter(f => f.endsWith(".sql")).sort())
    sqlite.exec(readFileSync(new URL(file, dir), "utf8"));
  const DB = {
    prepare(sql) {
      const s = sqlite.prepare(sql);
      return { bind: (...v) => ({
        first: () => s.get(...v), all: () => ({ results: s.all(...v) }),
        run: () => ({ meta: s.run(...v) }),
      }) };
    },
    batch(statements) {
      sqlite.exec("BEGIN");
      try { const results = statements.map(s => s.run()); sqlite.exec("COMMIT"); return results; }
      catch (e) { sqlite.exec("ROLLBACK"); throw e; }
    },
  };
  const device = (account, cookie = crypto.randomUUID()) => async (path, body, endpoint = resource) => {
    const origin = "https://club.test";
    return worker.fetch(new Request(origin + "/api/" + endpoint + path, {
      method: body ? "POST" : "GET",
      headers: { origin, cookie: "rally_guest=" + cookie, "content-type": "application/json",
        ...(account ? { "oai-authenticated-user-id": account } : {}) },
      body: body && JSON.stringify(body),
    }), { DB });
  };
  const post = async (client) => {
    const r = await client("", { station: "Yoga", hostName: "Host", date: "2099-01-01", hour: "09:00",
      visibility: "unlisted", duration: 60, open: 3, fee: 0, booked: false, format: "doubles",
      level: "7", requestKey: crypto.randomUUID() });
    assert.equal(r.status, 201);
    return "/" + (await r.json()).id;
  };
  return { device, post };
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
