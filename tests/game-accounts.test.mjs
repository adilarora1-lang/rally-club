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
  const device = (account, cookie = crypto.randomUUID()) => async (path, body) => {
    const origin = "https://club.test";
    return worker.fetch(new Request(origin + "/api/" + resource + path, {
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
