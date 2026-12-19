import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const context = vm.createContext({
  document:{addEventListener(){}},location:{origin:"https://club.test"},
  URL,URLSearchParams,txt:(_,en)=>en,fmt:()=> "Singles",
});
const read = file => readFileSync(new URL("../dist/"+file,import.meta.url),"utf8");
vm.runInContext(read("live.js"),context);
const app = read("app.js");
for (const name of ["localDate","weekendDates"]) {
  const start = app.indexOf("function "+name+"(");
  vm.runInContext(app.slice(start,app.indexOf("\n}",start)+2),context);
}

test("Tokyo weekends, future same weekday and cross-midnight session calendar",()=>{
  for(const today of ["2026-12-14","2026-12-19","2026-12-20"])
    assert.deepEqual([...context.weekendDates(today)],["2026-12-19","2026-12-20"]);
  assert.equal(context.nextRepeatDate("2026-12-06","2026-12-19"),"2026-12-20");
  assert.equal(context.nextRepeatDate("2026-12-13","2026-12-20"),"2026-12-27");
  assert.equal(context.nextRepeatDate("2026-12-27","2026-12-19"),"2027-01-03");
  const starts=Date.parse("2027-01-03T23:30:00+09:00"),end=starts+3600000;
  const event={id:"example",venue:"Park",court:"B",starts,end,title:"Training",session:true};
  const params=new URL(context.calendarLink(event)).searchParams;
  assert.equal(params.get("dates"),"20270103T143000Z/20270103T153000Z");
  assert.equal(params.get("location"),"Park · B");
  assert.match(params.get("details"),/club.test\/\?outing=example/);
  assert.equal(context.timeRange(starts,end),"23:30–00:30 (+1)");
  const game=new URL(context.calendarLink({...event,session:false,end:undefined,duration:90})).searchParams;
  assert.equal(game.get("dates"),"20270103T143000Z/20270103T160000Z");
  assert.match(game.get("details"),/club.test\/\?game=example/);
});

test("schedule prioritises offers and confirmed games, separates hosting, and keeps sessions together",()=>{
  const slot=(start,mine)=>({start,end:start+5,mine});
  const session=(id,...slots)=>({id,slots,session:true});
  const groups=context.scheduleGroups([
    session("pair",slot(30,"confirmed"),slot(40,"waiting")),
    {...session("host",slot(11,null)),role:"host"},
    {id:"cancelled",role:"player",starts:12,duration:60,cancelled:true},
    session("past",slot(1,"confirmed")),session("queue",slot(13,"waiting")),
    session("offer",slot(25,"offered")),{id:"playing",role:"player",starts:20,duration:60},
  ],10);
  const ids=list=>Array.from(list,x=>x.game.id);
  assert.deepEqual(ids(groups.offers),["offer"]);
  assert.equal(groups.next.game.id,"playing");
  assert.deepEqual(ids(groups.upcoming),["host","pair"]);
  assert.equal(groups.upcoming[1].slots.length,2);
  assert.deepEqual(ids(groups.waiting),["queue"]);
  assert.deepEqual(ids(groups.previous),["cancelled","past"]);
});
