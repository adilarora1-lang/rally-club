import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile, readdir } from "node:fs/promises";
import worker from "../dist/server/index.js";

async function profileTestApi() {
  const db = new DatabaseSync(":memory:");
  for (const filename of (await readdir(new URL("../drizzle/",import.meta.url))).filter(f => f.endsWith(".sql")).sort()) {
    db.exec(await readFile(new URL("../drizzle/" + filename, import.meta.url), "utf8"));
  }
  const env = {
    DB: {
      batch: statements => statements.map(st => st.run()),
      prepare(sql) {
        const st = db.prepare(sql);
        return {
          bind(...args) {
            return {
              run: () => st.run(...args),
              first: () => st.get(...args) ?? null,
              all: () => ({ results: st.all(...args) }),
            };
          },
        };
      },
    },
  };
  const api = (path, user, body, origin="https://club.test", resource="profiles") =>
    worker.fetch(
      new Request("https://club.test/api/" + resource + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin,
          "content-type": "application/json",
          ...(user ? { "oai-authenticated-user-id": user } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
    );
  return { db, api };
}

test("only the signed-in owner can publish their profile and unlisting revokes public reads", async () => {
  const { db, api } = await profileTestApi();
  const player = { name: "QA", years: 4, level: "intermediate", listed: false };
  assert.equal((await api("/me", null, player)).status, 401);
  const first = await (await api("/me", "player-a", player)).json();
  const path = "/" + first.profile.id;
  assert.equal((await api(path)).status, 404);
  assert.equal((await (await api("/me", "player-b")).json()).profile, null);
  await api("/me", "player-a", { ...player, listed: true });
  assert.equal((await (await api("")).json()).items.length, 1);
  assert.deepEqual(await (await api(path)).json(), {
    id: first.profile.id,
    name: "QA",
    years: 4,
    level: "5",
  });
  await api("/me", "player-a", player);
  assert.equal((await api(path)).status, 404);
  assert.deepEqual((await (await api("")).json()).items, []);
  db.close();
});

test("friend requests require mutual consent and only involve the two players", async () => {
  const { db, api } = await profileTestApi();
  const save = async (user, listed) => (await (await api("/me", user, {
    name: user, listed, level: "7", years: 2,
  })).json()).profile.id;
  const a = await save("Alice", false), b = await save("Bob", true);
  await save("Other", true);
  const act = (user, id, action) => api("/friends", user, { id, action });
  const list = async (user) => (await (await api("/friends", user)).json()).items;
  assert.equal((await act(null, b, "request")).status, 401);
  assert.equal((await act("Alice", a, "request")).status, 400);
  assert.equal((await act("Bob", a, "request")).status, 404);
  await act("Alice", b, "request");
  await act("Alice", b, "request");
  await act("Alice", b, "accept");
  const incoming = await list("Bob");
  assert.equal(incoming.length, 1);
  assert.deepEqual(incoming[0], {id: a, name: "Alice", listed: 0, status: "received"});
  assert.equal((await list("Alice"))[0].status, "sent");
  assert.deepEqual(await list("Other"), []);
  await act("Bob", a, "decline");
  assert.deepEqual(await list("Alice"), []);
  await act("Alice", b, "request");
  await act("Alice", b, "cancel");
  assert.deepEqual(await list("Bob"), []);
  await act("Alice", b, "request");
  await act("Bob", a, "accept");
  await act("Alice", b, "cancel");
  assert.equal((await list("Alice"))[0].status, "friends");
  assert.equal((await list("Bob"))[0].status, "friends");
  assert.equal((await api("/" + a)).status, 404);
  await act("Bob", a, "remove");
  assert.deepEqual(await list("Alice"), []);
  assert.deepEqual(await list("Bob"), []);
  db.close();
});

// Exercise the built Worker against the full migration sequence, with synthetic accounts.
async function discoveryFixture(t) {
  const { db, api } = await profileTestApi();
  t.after(() => db.close());
  const date = new Date(Date.now() + 33*3600000).toISOString().slice(0,10);
  const weekday = String(new Date(date).getUTCDay());
  const plan = {action:"save", area:"Yoga", preference:"any", audience:"all", alerts:false, tolerance:1,
    windows:[{day:date, from:"08:00", until:"11:00"}]};
  const call = (user, v) => api("/discovery",user,v);
  const read = async (user, v) => {
    const response = await call(user,v);
    assert.equal(response.status,200);
    return response.json();
  };
  const profile = async (user, listed=true, level="5") => (await (await api("/me",user,{
    name:user, years:3, listed, level,
  })).json()).profile.id;
  const setup = async (user, overrides={}, level="5") => {
    const id = await profile(user,true,level);
    await read(user,{...plan,...overrides});
    return id;
  };
  const invite = (id, starts=date+"T08:00") => ({action:"invite",id,starts,until:"11:00"});
  return {db,api,call,read,profile,setup,plan,date,weekday,invite};
}

test("discovery requires explicit opt-in, valid Tokyo windows and a public profile",async t => {
  const {api,call,read,profile,plan,date} = await discoveryFixture(t);
  assert.deepEqual(await read(null),{signedIn:false});
  assert.equal((await call(null,plan)).status,401);
  await profile("A",false);
  assert.equal((await call("A",plan)).status,403);
  const id = await profile("A");
  assert.equal((await read("A")).plan,null);
  assert.equal((await api("/discovery","A",plan,"https://other.test")).status,403);
  for (const bad of [{windows:[]},{windows:Array(8).fill(plan.windows[0])},{tolerance:3},
    {audience:"public"},{area:"https://example.test"},{area:""},{preference:"invalid"},{alerts:1},
    ...["2025-02-31","8","2000-01-01","2099-01-01"].map(day=>({windows:[{day,from:"10:00",until:"11:00"}]})),
    {windows:[{day:date,from:"10:31",until:"11:00"}]}])
    assert.equal((await call("A",{...plan,...bad})).status,400);
  await read("A",plan);
  assert.deepEqual((await read("A")).plan.windows,plan.windows);
  for (const path of ["","/"+id]) assert.doesNotMatch(await (await api(path)).text(),/Yoga|windows|audience|alerts/);
  await profile("A",false);
  await profile("A");
  assert.equal((await read("A")).plan,null);
});

test("search returns only shared time, area, preference and mutual level range, and respects friends",async t => {
  const {api,read,setup,plan,weekday,date,call,invite} = await discoveryFixture(t);
  const a = await setup("A",{preference:"singles"});
  const b = await setup("B",{area:"YOGA Station",windows:[{day:weekday,from:"09:00",until:"13:00"}]},"6");
  await setup("wrong place",{area:"Another"});
  await setup("wrong format",{preference:"doubles"});
  await setup("wrong level",{tolerance:0},"6");
  await setup("wrong time",{windows:[{day:weekday,from:"10:40",until:"11:30"}]});
  await setup("alerts",{audience:"off",alerts:true});
  const search = filters => read("A",{action:"search",...filters}).then(x=>x.people);
  assert.deepEqual(await search({}),[{id:b,name:"B",friend:0,level:"6",preference:"singles",starts:date+"T09:00",until:"11:00"}]);
  for (const filter of [{q:"other"},{after:"09:01"},{level:"5"},{friends:true},{date:new Date(Date.now()+57*3600000).toISOString().slice(0,10)}])
    assert.deepEqual(await search(filter),[]);
  assert.equal((await call("A",invite(b))).status,409);
  await read("B",{...plan,audience:"friends"});
  await api("/friends","A",{id:b,action:"request"});
  assert.deepEqual(await search({}),[]);
  assert.equal((await call("A",invite(b))).status,409);
  await api("/friends","B",{id:a,action:"accept"});
  assert.equal((await search({friends:true,q:"b",date}))[0].id,b);
  await read("A",invite(b));
  await api("/friends","A",{id:b,action:"remove"});
  assert.deepEqual((await read("B")).inbox,[]);
  assert.deepEqual(await search({}),[]);
});

test("only invitees can respond once, opt-out and unlisting revoke invitations",async t => {
  const {call,read,setup,invite,plan,profile} = await discoveryFixture(t);
  const a = await setup("A"), b = await setup("B"), c = await setup("C");
  assert.equal((await call("A",invite(a))).status,400);
  await read("A",invite(b));
  assert.equal((await call("B",invite(a))).status,409);
  assert.equal((await call("A",invite(b))).status,409);
  const {id} = (await read("B")).inbox[0];
  assert.deepEqual((await read("C")).inbox,[]);
  for (const user of ["C","A"]) assert.equal((await call(user,{action:"accept",id})).status,409);
  await read("B",{action:"accept",id});
  assert.equal((await call("B",{action:"decline",id})).status,409);
  assert.equal((await read("A")).inbox[0].status,"accepted");
  await read("A",{...plan,alerts:true});
  assert.equal((await read("B")).inbox[0].status,"accepted");
  await read("A",{action:"off"});
  await read("A",plan);
  assert.deepEqual((await read("B")).inbox,[]);
  await read("A",invite(c));
  const stale = (await read("C")).inbox[0];
  await profile("A",false);
  assert.equal((await call("C",{action:"accept",id:stale.id})).status,409);
  assert.deepEqual((await read("C")).inbox,[]);
});

test("decline cooldown, withdrawal, per-player mutes and daily invite limits survive resets",async t => {
  const {db,call,read,setup,invite,plan} = await discoveryFixture(t);
  const a = await setup("A"), b = await setup("B");
  await read("A",invite(b));
  const {id} = (await read("B")).inbox[0];
  await read("B",{action:"decline",id});
  assert.equal((await read("A")).inbox[0].status,"declined");
  db.prepare("UPDATE hit_invites SET created=created-172800000").run();
  assert.equal((await call("A",invite(b))).status,409);
  await read("B",{action:"mute",id:a});
  assert.deepEqual((await read("A")).people,[]);
  assert.deepEqual((await read("A")).inbox,[]);
  assert.equal((await read("B")).muted[0].id,a);
  await read("B",{action:"unmute",id:a});
  for (let i=0;i<5;i++) {
    const target = await setup("P"+i);
    await read("A",invite(target));
    const item = (await read("P"+i)).inbox[0];
    await read("A",{action:"cancel",id:item.id});
    assert.deepEqual((await read("P"+i)).inbox,[]);
  }
  await read("A",{action:"off"});
  await read("A",plan);
  assert.equal((await call("A",invite(await setup("C")))).status,409);
});

test("in-app alerts include only open compatible public games fitting the whole window",async t => {
  const {api,read,setup,date} = await discoveryFixture(t);
  await setup("A",{audience:"off",preference:"singles"});
  const game = async (overrides={},user="host") => {
    const res = await api("",user,{station:"Yoga Station",hostName:"Host",date,hour:"09:00",
      visibility:"public",duration:60,open:1,fee:0,booked:false,format:"singles",level:"5",
      requestKey:crypto.randomUUID(),...overrides},"https://club.test","games");
    assert.equal(res.status,201);
    return (await res.json()).id;
  };
  const match = await game();
  for (const override of [{visibility:"unlisted"},{duration:121},{level:"8"},{station:"Elsewhere"},
    {format:"doubles"},{hour:"07:00"}]) await game(override);
  await game({},"A");
  const cancel = await game(), full = await game();
  await api("/"+cancel+"/cancel","host",{},"https://club.test","games");
  await api("/"+full+"/join","guest",{name:"Guest"},"https://club.test","games");
  assert.deepEqual((await read("A")).games,[]);
  await read("A",{action:"alerts",alerts:true});
  assert.deepEqual((await read("A")).games.map(g=>g.id),[match]);
  const poll = async () => (await api("/discovery?alerts=1","A")).json();
  assert.deepEqual(await poll(),{games:(await read("A")).games});
  await read("A",{action:"alerts",alerts:false});
  assert.deepEqual(await poll(),{games:[]});
  assert.deepEqual((await read("A")).games,[]);
});

test("recipient cap is atomic, and changing availability revokes pending consent", async t => {
  const {setup,read,call,invite,plan} = await discoveryFixture(t);
  const target = await setup("Target");
  for (let i=0;i<11;i++) await setup("Sender"+i);
  const responses = await Promise.all(Array.from({length:11},(_,i)=>call("Sender"+i,invite(target))));
  assert.equal(responses.filter(r=>r.status===200).length,10);
  assert.equal(responses.filter(r=>r.status===409).length,1);
  const inbox = (await read("Target")).inbox;
  assert.equal(inbox.length,10);
  await read("Target",{...plan,preference:"doubles"});
  assert.deepEqual((await read("Target")).inbox,[]);
  assert.equal((await call("Target",{action:"accept",id:inbox[0].id})).status,409);
});

test("date and time search can choose a later weekly slot, expired slots cannot be accepted", async t => {
  const {setup,read,call,invite,weekday,date,db} = await discoveryFixture(t);
  const windows = [{day:weekday,from:"08:00",until:"11:00"},{day:weekday,from:"17:00",until:"17:30"}];
  await setup("Early",{windows});
  const b = await setup("Late",{windows});
  const {people} = await read("Early",{action:"search",date,after:"12:00"});
  assert.equal(people[0].starts,date+"T17:00");
  const result = await read("Early",{...invite(b,people[0].starts),until:people[0].until});
  assert.equal(result.ok,true);
  const {id} = (await read("Late")).inbox[0];
  db.prepare("UPDATE hit_invites SET starts=? WHERE id=?").run("2000-01-01T17:00",id);
  assert.deepEqual((await read("Late")).inbox,[]);
  assert.equal((await call("Late",{action:"accept",id})).status,409);
});

test("v21 Japanese and English plans match both ways and a spelling edit preserves consent", async t => {
  const {db,read,setup,plan,invite,call} = await discoveryFixture(t);
  const a = await setup("A",{area:"Yoga Station"});
  const b = await setup("B",{area:"用賀駅"});
  // Simulate the different keys already saved before alias support.
  db.prepare("UPDATE player_discovery SET area_key='yoga' WHERE player=?").run(a);
  db.prepare("UPDATE player_discovery SET area_key='用賀' WHERE player=?").run(b);
  const near = await setup("Nearby",{area:"上用賀"});
  const ids = async user => (await read(user)).people.map(p=>p.id);
  assert.deepEqual(await ids("A"),[b]);
  assert.deepEqual(await ids("B"),[a]);
  assert.deepEqual(await ids("Nearby"),[]);
  assert.equal((await call("A",invite(near))).status,409);
  await read("B",invite(a));
  const [{id}] = (await read("A")).inbox;
  await read("A",{action:"accept",id});
  for (const area of ["用賀","ＹＯＧＡ","Yōga Station","ようが","ﾖｳｶﾞ"]) {
    await read("A",{...plan,area});
    assert.equal((await read("A")).plan.area,area.normalize("NFKC"));
    assert.equal((await read("B")).inbox[0].id,id);
    assert.equal((await read("B")).inbox[0].status,"accepted");
  }
  await read("A",{...plan,area:"Kamiyoga"});
  assert.deepEqual(await ids("A"),[near]);
  assert.deepEqual((await read("B")).inbox,[]);
});

test("bilingual area keys support wards and stations without guessing unlisted place names", async t => {
  const {read,setup,plan} = await discoveryFixture(t);
  const a = await setup("A");
  await setup("B");
  for (const [left,right,same] of [
    ["二子玉川駅","Futako Tamagawa Station",true], ["Sangenjaya","三軒茶屋",true],
    ["Jiyūgaoka","自由が丘",true], ["渋谷駅","Shibuya",true], ["Setagaya-ku","世田谷区",true],
    ["東雲","Shinonome",true], ["目黒","Naka-meguro",false], ["新宿","新宿御苑",false],
    ["Local Park","localpark",true], ["Local Park","Local Park West",false],
    ["Local Park","ローカルパーク",false],
  ]) {
    await read("A",{...plan,area:left});
    await read("B",{...plan,area:right});
    assert.deepEqual((await read("B")).people.map(p=>p.id),same?[a]:[],left+" / "+right);
  }
});

test("bilingual game alerts and polling respect station boundaries, public status and saved audiences",async t=>{
  const {api,read,setup,date} = await discoveryFixture(t);
  await setup("A",{area:"Yoga",alerts:true,audience:"off"});
  await setup("B",{area:"用賀駅",alerts:true});
  const publish = async (station,venue="",visibility="public") => {
    const res = await api("","host",{station,venue,hostName:"Host",date,hour:"09:00",
      visibility,duration:60,open:1,fee:0,booked:false,format:"singles",level:"5",
      requestKey:crypto.randomUUID()},"https://club.test","games");
    assert.equal(res.status,201);
    return (await res.json()).id;
  };
  const expected = [await publish("用賀駅"),await publish("ＹＯＧＡ Station"),await publish("Other","用賀テニスコート")].sort();
  await publish("上用賀");
  await publish("Kamiyoga Station");
  await publish("用賀","","unlisted");
  for (const owner of ["A","B"]) {
    const panel = await read(owner);
    assert.deepEqual(panel.people,[]);
    assert.deepEqual(panel.games.map(g=>g.id).sort(),expected);
    const poll = await (await api("/discovery?alerts=1",owner)).json();
    assert.deepEqual(poll.games,panel.games);
  }
});

test("saved places belong to one signed-in account and never appear in profile, friend or search responses",async t=>{
  const {api,db}=await profileTestApi();
  t.after(()=>db.close());
  const places=["Private court","世田谷区","Yoga Station"];
  const initial=await (await api("/places","one")).json();
  assert.deepEqual(initial.places,[]);
  const body={places,scope:initial.scope};
  assert.equal((await api("/places",null)).status,401);
  assert.equal((await api("/places",null,body)).status,401);
  assert.equal((await api("/places","one",body,"https://another.test")).status,403);
  assert.equal((await api("/places","two",body)).status,409);
  for(const invalid of [null,"Ariake",[" "],[123],["x".repeat(81)]])
    assert.equal((await api("/places","one",{scope:initial.scope,places:invalid})).status,400);
  const result=await api("/places","one",{...body,owner:"two",date:"2099-01-01",places:[...places,"Yoga Station"]});
  assert.equal(result.status,200);
  assert.match(result.headers.get("cache-control"),/no-store/);
  assert.deepEqual(await result.json(),body);
  assert.deepEqual(await (await api("/places","one")).json(),body);
  assert.deepEqual((await (await api("/places","two")).json()).places,[]);
  const profile=await (await api("/me","one",{name:"Player",years:2,level:"5",listed:true})).json();
  for(const path of ["","/"+profile.profile.id,"/friends","/discovery"])
    assert.doesNotMatch(await (await api(path,"two")).text(),/Private court|世田谷区|Yoga Station/);
  assert.equal((await api("/places","one",{...body,places:[]})).status,200);
  assert.deepEqual((await (await api("/places","one")).json()).places,[]);
});

test("private finder preferences support weekly hours without places and reject malformed updates",async t=>{
  const {api,db}=await profileTestApi();
  t.after(()=>db.close());
  const get=async (user="one")=>(await api("/places",user)).json();
  const initial=await get();
  const preferences={level:"6",flex:"1",windows:["135,18:15-21:30","60,am"]};
  const body={...initial,preferences};
  const post=values=>api("/places","one",values);
  assert.equal((await post({...body,preferences:{...preferences,format:"singles",date:"2099-07-27"}})).status,200);
  assert.deepEqual(await get(),body);
  assert.equal((await get("two")).preferences,undefined);
  assert.equal((await api("/places","two",body)).status,409);
  for(const bad of [{level:5},{level:"10"},{flex:"3"},{windows:null},{windows:[123]},
    ...["7,evening","1,24:00-25:00","0,09:60-12:00","5,11:00-10:00","1,12:00-12:00",",","3,afternoons"].map(w=>({windows:[w]}))])
    assert.equal((await post({...body,preferences:{...preferences,...bad}})).status,400);
  assert.deepEqual(await get(),body);
  await post({...initial,places:["Yoga"]});
  assert.deepEqual(await get(),{...body,places:["Yoga"]});
  await api("/me","one",{name:"Player",years:3,level:"4",listed:true});
  for (const path of ["/me","/discovery","/friends",""])
    assert.doesNotMatch(await (await api(path,"one")).text(),/18:15|21:30|Yoga/);
  await post(initial);
  assert.deepEqual(await get(),initial);
});
