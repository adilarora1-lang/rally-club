import test from "node:test";
import assert from "node:assert/strict";
import { workerFixture } from "./worker-fixture.mjs";

const setup = (t) => {
  const { device }=workerFixture(t,"sessions");
  const host=device("owner");
  async function create(fields={}, slot={}, client=host) {
    const response=await client("",{date:"2099-02-28",title:"Local tennis",venue:"Test Park",
      station:"Yoga",meeting:"By entrance",hostName:"Organiser",booked:true,
      requestKey:crypto.randomUUID(),slots:[{court:"A",hour:"09:00",duration:90,capacity:1,
        format:"singles",fee:500,level:"5",...slot}],...fields});
    assert.equal(response.status,201);
    return "/"+(await response.json()).id;
  }
  return {device,host,create};
};
const get=async (req)=>(await req).json();
const join=(p,path)=>p(path+"/join",{slot:0,name:"Player"});
async function conflict(req) {
  const result=await req;
  assert.equal(result.status,409);
  assert.equal((await result.json()).error,"schedule_conflict");
}

test("public game feed reflects reservations, location changes, queue settings and cancellation",async t=>{
  const {create,device,host}=setup(t);
  const player=device(), other=device("other");
  const priv=await create();
  const path=await create({visibility:"public"},{reserved:1,capacity:2});
  const list=async()=> (await get(other("/public"))).items;
  const entries=await list();
  assert.equal(entries.length,1);
  assert.equal(entries[0].id,path.slice(1));
  assert.equal(entries[0].remaining,1);
  assert.equal(entries[0].duration,90);
  assert.ok(!JSON.stringify(entries).includes(priv.slice(1)));
  assert.doesNotMatch(JSON.stringify(entries),/Organiser|By entrance|roster|hostName|requestKey/);
  assert.equal((await host(path+"/publish",{slot:0,confirmed:true})).status,400);
  await host(path+"/location",{courts:["4"],venue:"New venue",booked:true});
  assert.equal((await list())[0].court,"4");
  await join(player,path);
  assert.equal((await list())[0].remaining,0);
  assert.equal((await list())[0].waitlist,true);
  await host(path+"/cancel",{});
  assert.deepEqual(await list(),[]);
  const second=await create({visibility:"public",waitlist:false});
  assert.equal((await list()).length,1);
  const race=await Promise.all([join(player,second),join(other,second)]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.deepEqual(await list(),[]);
});

test("a waitlist offer cannot override a different confirmed booking, passing advances the queue",async t=>{
  const {device,create}=setup(t);
  const a=device(), b=device("member"), c=device();
  const one=await create(), two=await create({}, {hour:"10:00"});
  await join(a,one);
  await join(b,one);
  await join(c,one);
  await a(one+"/leave",{slot:0});
  const offer=(await get(b(one))).slots[0];
  assert.equal(offer.mine,"offered");
  assert.equal((await join(b,two)).status,200);
  await conflict(b(one+"/accept",{slot:0,entry:offer.entry}));
  assert.equal((await get(b(one))).slots[0].mine,"offered");
  await b(one+"/decline",{slot:0,entry:offer.entry});
  assert.equal((await get(c(one))).slots[0].mine,"offered");
});

test("a host may organise overlapping sessions but cannot silently reserve two places",async t=>{
  const {create,host}=setup(t);
  await create({}, {reserveSelf:true});
  const path=await create();
  await conflict(join(host,path));
  await conflict(host("",{title:"Session B",venue:"Test Park",hostName:"Organiser",
    date:"2099-02-28",requestKey:crypto.randomUUID(),slots:[
      {court:"B",hour:"10:15",duration:60,capacity:4,fee:0,level:"",reserveSelf:true}
    ]}));
  assert.equal((await get(host("/mine",undefined,"games"))).items.length,2);
  await create({}, {reserveSelf:true,hour:"10:30"});
});

test("a linked legacy entry cannot create a cross-device clash or lose the guest booking",async t=>{
  const {device,create,host}=setup(t);
  const first=await create(), cookie=crypto.randomUUID(), member=device("member"),
    guest=device(null,cookie), signed=device("member",cookie);
  await join(member,first);
  const game=await get(host("",{station:"Ueno",hostName:"Host",date:"2099-02-28",hour:"09:00",
    duration:60,open:1,fee:0,booked:false,format:"singles",level:"5",requestKey:crypto.randomUUID()},"games"));
  const path="/"+game.id;
  await guest(path+"/join",{name:"Guest"},"games");
  await conflict(signed(path+"/claim",{},"games"));
  assert.equal((await get(guest(path,undefined,"games"))).joined,true);
  await member(first+"/leave",{slot:0});
  assert.equal((await signed(path+"/claim",{},"games")).status,200);
  assert.equal((await get(member(path,undefined,"games"))).joined,true);
});

test("pre-filled places stay occupied during spare release, offer expiry and a second withdrawal",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2099-02-27T17:00+09:00")});
  const {device,create,host}=setup(t);
  const path=await create({}, {reserved:2,capacity:4,reserveSelf:true,format:"doubles"});
  const [first,a,b,c]=[device(),device(),device(),device()];
  assert.equal((await host(path+"/publish",{slot:0,confirmed:true})).status,200);
  const {items:[{token}]}=await get(first("/spares"));
  assert.equal((await first("/spares/"+token+"/join",{name:"One"})).status,200);
  assert.equal((await host(path+"/publish",{slot:0,confirmed:true})).status,409);
  for(const p of [a,b,c]) assert.equal((await get(join(p,path))).slots[0].mine,"waiting");
  const scheduled=await get(b("/mine",undefined,"games"));
  assert.equal(scheduled.items[0].slots[0].position,2);
  await first("/spares/"+token+"/leave",{});
  assert.equal((await get(a(path))).slots[0].mine,"offered");
  assert.equal((await get(b(path))).slots[0].mine,"waiting");
  t.mock.timers.tick(30*60*1000);
  assert.equal((await get(a(path))).slots[0].mine,null);
  assert.equal((await get(b(path))).slots[0].mine,"offered");
  assert.equal((await get(c(path))).slots[0].mine,"waiting");
  await host(path+"/leave",{slot:0});
  assert.equal((await get(c(path))).slots[0].mine,"offered");
  assert.equal((await get(host(path))).slots[0].open,0);
});

test("a court correction cannot create a double-booking or change price, time or audience",async t=>{
  const {create,host}=setup(t);
  const defaults={hour:"10:00",duration:60,capacity:2,format:"singles",level:"5",fee:1000};
  const path=await create({slots:[{...defaults,court:"A"},{...defaults,court:"B"}]});
  const change={venue:"Tennis centre",booked:true,courts:["Court 1","court 1"],visibility:"public",
    slots:[{...defaults,fee:0,hour:"11:00"}]};
  assert.equal((await host(path+"/location",change)).status,400);
  const result=await get(host(path+"/location",{...change,courts:["1","2"]}));
  assert.equal(result.visibility,"unlisted");
  assert.deepEqual(result.slots.map(s=>[s.court,s.hour,s.fee]),[["1","10:00",1000],["2","10:00",1000]]);
  await host(path+"/cancel",{});
  assert.equal((await host(path+"/location",{...change,courts:["3","4"]})).status,409);
});

test("only the organiser can correct a station and its public search result",async t=>{
  const {create,host,device}=setup(t);
  const player=device("player");
  const path=await create({visibility:"public",title:"Weekend hit"});
  const correction={venue:"有明テニスの森公園",station:"国際展示場駅",courts:["4"],booked:true};
  assert.equal((await player(path+"/location",correction)).status,403);
  assert.equal((await host(path+"/location",{...correction,station:"x".repeat(81)})).status,400);
  assert.equal((await get(host(path))).station,"Yoga");
  const changed=await get(host(path+"/location",correction));
  assert.equal(changed.title,"Weekend hit");
  assert.equal(changed.station,correction.station);
  const found=async area=>(await get(player("/public?area="+encodeURIComponent(area)))).items;
  assert.equal((await found("Yoga")).length,0);
  assert.equal((await found("国際展示場"))[0].id,path.slice(1));
  assert.equal((await found("Koto"))[0].station,correction.station);
  // An older client can edit just a court. Moving to a new venue clears stale directions.
  const legacy={venue:correction.venue,booked:true,courts:["5"]};
  assert.equal((await get(host(path+"/location",legacy))).station,correction.station);
  assert.equal((await get(host(path+"/location",{...legacy,venue:"Other park"}))).station,"");
});
