import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { workerFixture } from "./worker-fixture.mjs";

const source = path => readFileSync(new URL("../"+path,import.meta.url),"utf8");
const date = "2099-01-04", start = Date.parse(date+"T18:00:00+09:00");
const slot = {id:crypto.randomUUID(),slot:0,date,hour:"18:00",duration:60,start,end:start+3600000,
  venue:"世田谷テニスコート",station:"用賀駅",court:"Court A",format:"doubles",level:"6",
  remaining:2,booked:true,fee:500,waitlist:true};

function context(){
  const ctx = vm.createContext({
    document:{addEventListener(){}}, URLSearchParams, txt:(ja,en)=>en, fmt:()=> "Doubles",
    dayLabel:d=>d, esc:String, meta:s=>s, link:(text,to)=>to+" "+text, currentPlayer:null,
  });
  for (const path of ["dist/courts.js","dist/areas.js","dist/levels.js","dist/sessions.js","dist/live.js","worker/profiles.mjs"])
    vm.runInContext(source(path),ctx);
  return ctx;
}

test("new public slots use the same station, venue, level and time rules as public spares and games", async t=>{
  const ctx=context(), {device}=workerFixture(t);
  const host=device("host"), player=device();
  const post=await host("",{...slot,hostName:"Secret host",details:"Private notes",meeting:"Private meeting",
    visibility:"public",open:2,requestKey:crypto.randomUUID()});
  assert.equal(post.status,201);
  const session=await host("",{title:"Secret group",hostName:"Name",venue:"用賀駅 · 世田谷テニスコート",date,
    slots:[{...slot,capacity:1}],requestKey:crypto.randomUUID()},"sessions");
  assert.equal(session.status,201);
  const {id}=await session.json();
  assert.equal((await host("/"+id+"/publish",{confirmed:true,slot:0},"sessions")).status,200);
  for(const [query,count] of [
    ...["Yoga","Yoga Station","用賀","用賀駅","世田谷","Setagaya"].map(area=>["area="+area,1]),
    ["area=Ueno&area=Yoga&area=用賀駅",1],["area=Ueno&area=上用賀",0],
    ["area=Kamiyoga",0],["level=5",0],["level=5&flex=1",1],["level=4&flex=1",0],["level=4&flex=2",1],
    ["window=0,evening",1],["window=0,",1],["window=6,",0],["window=,18:00-18:15",1],
    ["window=0,17:00-18:00",0],["window=0,am&window=1,evening",0],["window=0,evening&window=6,am",1],
    ["window=1,evening&window=0,evening&area=Shibuya",0],["window=0,malformed",0],
    ["when=am",0],["when=pm",1],["when=afternoon",0],["when=evening",1],
    ["format=practice",0],["format=doubles",1],["date=2099-01-03&date="+date,1],["date=2099-01-05",0],
  ]) {
    assert.equal(Number(ctx.publicSessionMatches(slot,new URLSearchParams(query))),count,query);
    const games=await (await player("?"+query)).json();
    const spares=await (await player("/spares?"+query,undefined,"sessions")).json();
    assert.equal(games.items.length,count,query);
    assert.equal(spares.items.length,count,query);
    assert.doesNotMatch(JSON.stringify([games,spares]),/Secret|Private|meeting|hostName|roster/);
    assert.ok(!JSON.stringify(spares).includes(id));
    if(count) {
      assert.equal(games.items[0].venue,slot.venue);
      assert.equal(games.items[0].duration,60);
    }
  }
});

test("one chronological feed includes spares, paged legacy games and public sessions with correct routes",async()=>{
  const ctx=context();
  const spare={...slot,start:start-3600000,end:start,hour:"17:00",token:crypto.randomUUID(),meeting:"Hidden"};
  const game={...slot,id:crypto.randomUUID(),hour:"20:00",start:start+7200000};
  ctx.liveFetch=async path=>{
    if(path.startsWith("sessions/public?")) return {items:[slot,{...slot,remaining:0,waitlist:false}]};
    if(path.startsWith("sessions/spares?")) return {items:[spare]};
    return path.includes("after=")?{items:[{...game,hour:"21:00",start:start+10800000}]}:{items:[game],next:"page"};
  };
  const {items,incomplete}=await ctx.finderInventory(new URLSearchParams(),()=>true);
  assert.equal(incomplete,false);
  assert.deepEqual(Array.from(items,x=>x.hour),["17:00","18:00","20:00","21:00"]);
  const form=ctx.publicGameRow(items[0]);
  assert.match(form,/spareForm/);
  assert.ok(!form.includes(slot.id) && !form.includes("Hidden"));
  assert.match(ctx.publicGameRow(items[1]),/18:00–19:00 JST.*session\//s);
  assert.ok(ctx.publicGameRow(items[2]).includes("live/"+game.id));
  assert.match(ctx.publicGameRow({...items[1],remaining:0}),/View waitlist/);
  const options=ctx.nearestAlternatives(items,new URLSearchParams("area=Yoga&when=evening&format=singles"));
  assert.equal(options.length,3);
  assert.equal(options[0].changes[0],"format");
  assert.equal(ctx.levelGuide().match(/<li>/g).length,9);
});

test("a missing session feed or service interruption marks results incomplete and preserves other listings",async()=>{
  const ctx=context();
  for(const error of ["not_found","service_error"]){
    ctx.liveFetch=async path=>{
      if(path.startsWith("sessions/public")) throw Error(error);
      return {items:path.startsWith("games")?[slot]:[]};
    };
    const result=await ctx.finderInventory(new URLSearchParams(),()=>true);
    assert.equal(result.items.length,1);
    assert.equal(result.incomplete,true);
  }
});

test("session alerts exclude hosted accounts via the provider, fit whole windows and reveal only public fields",async()=>{
  const ctx=context(), now=start-86400000;
  const plan={preference:"doubles",level:"5",tolerance:1,windows:JSON.stringify([{day:date,from:"17:30",until:"19:00"}])};
  ctx.digest=async()=> "test-key";
  const db={prepare:()=>({bind:()=>({first:()=>plan})})};
  ctx.gameRows=async()=>[{id:"legacy",event:JSON.stringify({...slot,hour:"18:20"}),remaining:1}];
  ctx.publicSessionSlots=async (database,time,exclude)=>{
    assert.equal(database,db);
    assert.equal(time,now);
    assert.equal(exclude,"account:test-key");
    return [{...slot,hostName:"Secret",meeting:"Hidden",videos:["private"]},{...slot,end:slot.end+1},
      {...slot,remaining:0},{...slot,level:"8"},{...slot,format:"practice"},{...slot,station:"Ueno"}];
  };
  const hits=await ctx.discoveryGames(db,"me","id",now,"Yoga");
  assert.deepEqual(Array.from(hits,h=>h.id),[slot.id,"legacy"]);
  assert.equal(hits[0].session,true);
  assert.ok(ctx.publicGameRow(hits[0]).includes("session/"+slot.id));
  assert.doesNotMatch(JSON.stringify(hits),/Secret|Hidden|private/);
});

test("a Japanese directory choice stays discoverable by its English label and ward", async t=>{
  const {device}=workerFixture(t,"sessions");
  const host=device("organiser"), viewer=device();
  const posted=await host("",{title:"Sunday tennis",hostName:"A",venue:"有明テニスの森公園",
    visibility:"public",date,slots:[{...slot,capacity:2}],requestKey:crypto.randomUUID()});
  assert.equal(posted.status,201);
  for (const [area,expected] of [["Ariake Tennis Park",1],["有明",1],["Koto",1],["Kōtō Ward",1],["江東区",1],["Ariake Tennis no M",1],["Ariake Tennis no Mori Station",1],["有明テニスの森駅",1],["Ariake Station",0],["Shibuya",0]]) {
    const response=await viewer("/public?area="+encodeURIComponent(area));
    assert.equal((await response.json()).items.length,expected,area);
  }
  const ctx=context();
  const query=ctx.finderParams({areas:["Koto","Shibuya"],windows:["0,am","1,evening"]});
  assert.deepEqual(query.getAll("window"),["0,am","1,evening"]);
  assert.equal((await (await viewer("/public?"+query)).json()).items.length,0);
  assert.deepEqual([...ctx.nearestAlternatives([{...slot,venue:"有明テニスの森公園"}],query)[0].changes],["when"]);
  query.append("window","60,18:00-21:00");
  assert.equal((await (await viewer("/public?"+query)).json()).items.length,1);
  assert.equal(ctx.publicAreaFilter("有明テニスの森公園")("Ariake Tennis Park"), true);
  assert.notEqual(ctx.areaKeys("Ariake")[0],ctx.areaKeys("Koto")[0]);
});

test("specific stations honour the host's selection and stay distinct from wards and venues",()=>{
  const ctx=context();
  const matches=(area,item)=>ctx.publicSessionMatches({...slot,...item},new URLSearchParams({area}));
  const game={venue:"有明テニスの森公園",station:"有明駅"};
  for (const query of ["Ariake Station","有明駅","Koto Ward","Ariake Tennis Park"]) assert.ok(matches(query,game),query);
  for (const query of ["Ariake Tennis no Mori Station","有明テニスの森駅"]) assert.ok(!matches(query,game),query);
  const park={venue:"Ariake Tennis Park",station:"Shibuya Station"};
  assert.ok(!matches("渋谷区",park));
  assert.ok(matches("渋谷駅",park));
  assert.ok(!matches("Shibuya Station",{venue:"Custom court",station:"渋谷区"}));
  assert.ok(!matches("Shibuya Ward",{venue:"Custom court",station:"渋谷駅"}));
  assert.ok(matches("Custom",{venue:"Custom court"}));
  assert.ok(!matches("Yoga Station",{station:"上用賀"}));
  assert.match(ctx.publicGameRow({...slot,venue:game.venue,station:""}),/Ariake Tennis no Mori Station/);
});

test("a published spare can match its public venue's stop without indexing the private meeting station",async t=>{
  const {device}=workerFixture(t,"sessions");
  const host=device("host"), viewer=device();
  const created=await host("",{title:"Private invitation",hostName:"Private host",venue:"有明テニスの森公園",station:"渋谷駅",
    date,slots:[{...slot,capacity:1}],requestKey:crypto.randomUUID()});
  assert.equal(created.status,201);
  const {id}=await created.json();
  const search=async area=>(await (await viewer("/spares?area="+encodeURIComponent(area))).json()).items;
  assert.deepEqual(await search("Koto Ward"),[]);
  assert.equal((await host("/"+id+"/publish",{confirmed:true,slot:0})).status,200);
  for (const query of ["Ariake Tennis Park","江東区","Ariake Tennis no Mori Station","有明テニスの森駅"]) {
    const rows=await search(query);
    assert.equal(rows.length,1,query);
    assert.doesNotMatch(JSON.stringify(rows),/Private|渋谷|station/);
  }
  for (const query of ["Shibuya Station","渋谷"]) assert.deepEqual(await search(query),[]);
});

test("multi-location OR works across pages, keeps all other filters and lists each match once",async t=>{
  const {device}=workerFixture(t), host=device("host"), viewer=device();
  const ctx=context();
  const filters={areas:["上野駅","Yoga Station","Ariake Tennis Park","江東区"],date,format:"singles",level:"6",when:"evening"};
  const query=ctx.finderParams(filters);
  assert.deepEqual(query.getAll("area"),filters.areas);
  assert.deepEqual(ctx.finderParams({area:"Yoga"}).getAll("area"),["Yoga"]);
  const expected=[];
  for(let i=0;i<36;i++){
    const venue=i%2?"有明テニスの森公園":"Local court";
    const station=i%2?"有明テニスの森駅":i===0?"上用賀":"用賀駅";
    const response=await host("",{...slot,venue,station,hostName:"Host",format:i===1?"doubles":"singles",
      visibility:i===2?"unlisted":"public",open:1,requestKey:crypto.randomUUID()});
    assert.equal(response.status,201);
    if (i>2) expected.push((await response.json()).id);
  }
  const first=await (await viewer("?"+query)).json();
  assert.equal(first.items.length,30);
  query.set("after",first.next);
  const second=await (await viewer("?"+query)).json();
  assert.deepEqual([...first.items,...second.items].map(x=>x.id).sort(),expected.sort());
  const alts=ctx.nearestAlternatives([slot],query);
  assert.deepEqual([...alts[0].changes],["format"]);
});
