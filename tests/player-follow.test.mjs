import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";

const app=vm.createContext({});
for(const file of ["net-tracking","player-follow","player-zoom"]){
  vm.runInContext(await readFile(new URL("../dist/"+file+".js",import.meta.url),"utf8"),app);
}
const kit=[40,40,40,24,24,24],pick={kit,shoe:.05};
const person=(x=400,y=330,h=72,s=75)=>({x,y,h,s});
const series=(n,read)=>Array.from({length:n},(_,i)=>read(i));
const farFrames=series(90,i=>[[],[person(250+2*i)]]);
const shot=(at,far=false,followed=false)=>({
  at,far,followed,stroke:"forehand",
  track:person(250+12*at),strength:10,metrics:{head:20},
  evidence:{reach:.15,scale:.14,visibility:16,shirt:10,pants:10,sole:0,shoe:0}
});

test("track through a short occlusion and limit playback to the supported rally",()=>{
  const frames=farFrames.map((f,i)=>i===42||i===43?[[],[]]:f);
  const index=app.followIndex(frames);
  const link=app.followAt(index,true,7);
  assert.equal(link.points.length,88);
  assert.equal(app.followAt(index,false,7),null);
  const run=app.followPath(link,7,true);
  assert.equal(run.path[0].i,-180);
  assert.equal(run.path.at(-1).i,180);
  const box=app.zoomBox(run,0);
  assert.ok(Math.abs(box.x+box.w/2-334)<2);
});

test("reacquire at another end without bridging a long gap or jumping to a neighbour",()=>{
  const index=app.followIndex(series(50,i=>i<14?[[person(500)],[]]:
    i<19?[[],[]]:i<33?[[],[person(200)]]:[[],[person(650)]]));
  assert.equal(app.followAt(index,false,1).x,500);
  assert.equal(app.followAt(index,false,16/6),null);
  assert.equal(app.followAt(index,true,16/6),null);
  assert.equal(app.followAt(index,true,4).x,200);
  assert.equal(app.followAt(index,true,4).points.at(-1).i,32);
  assert.equal(app.followAt(index,true,7).x,650);
  assert.equal(app.followAt(index,true,7,person(200)),null);
});

test("similar competing players with no distinguishing anchor stay unassigned",()=>{
  const index=app.followIndex(series(30,()=>[[],[person(320),person(450)]]));
  assert.equal(app.followAt(index,true,2),null);
  assert.equal(app.followAt(index,true,2,person(320)).x,320);
  assert.equal(app.followAt(app.followIndex([]),false,0),null);
});

test("a trajectory is not a stroke without high-rate ball and kit evidence",()=>{
  const index=app.followIndex(series(30,()=>[[],[person(250,315,72)]]));
  const frames=series(42,i=>{
    const k=i-39,t=Math.abs(k+21),d=t*(1+(4-t)*-.015);
    return {k,ends:[null,{...person(250,315,72,27),move:14,hue:0,contrast:.1}],
      spots:[],sparks:t<=9?[{x:210+7*d,y:280+.38*t*(t-4),v:210}]:[]};
  });
  const read=rows=>app.followContact(index,{at:2.1,netAt:2.8},rows,pick,"right",
    {left:40,width:580,top:268});
  const leads=[];
  const skipped=frames.map(f=>({...f,ends:[null,{...f.ends[1],s:20}]}));
  const base=app.zoomHits([{at:2.1,netAt:2.8}],[skipped],{pick},"right",
    {left:40,width:580,top:268},index,leads);
  assert.equal(base.length,0);
  assert.equal(leads.length,1);
  const r=read(frames);
  assert.ok(r.far && r.followed && r.stroke==="forehand");
  assert.equal(read(frames.map(f=>({...f,sparks:[]}))),null);
  assert.equal(read(frames.map(f=>({...f,ends:[null,null]}))),null);
});

test("require independent evidence on the right end and do not chain new guesses",()=>{
  const a=shot(1,true),b=shot(36,true,true),c=shot(72,true,true),d=shot(41,false,true);
  app.zoomResolve([a,b,c],pick);
  assert.ok(a.usable && b.usable && !c.usable);
  app.zoomResolve([a,b,c,d],pick);
  assert.ok(a.usable && !b.usable && !c.usable && !d.usable);
  app.zoomResolve([a,b,shot(45,false)],pick);
  assert.ok(!b.usable);
  assert.equal(app.followCombine([a],[shot(1.2,true,true)],pick).length,1);
});

test("remeasure supported clips once and preserve the original measurement on a failed retry",()=>{
  const index=app.followIndex(farFrames);
  const a=shot(1,true),b={...shot(7,true),metrics:null};
  const jobs=app.followPlan(index,[a,b],[shot(1.1,true,true),shot(7.05,true,true)],pick);
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].at,7);
  assert.ok(jobs[0].run.path.length>40);
  const result=app.followCombine([a,b],[{...a,metrics:null},shot(7,true,true)],pick);
  assert.equal(result.length,2);
  assert.equal(result[0],a);
  assert.ok(result[1].followed);
  app.zoomResolve(result,pick);
  assert.ok(result.every(r=>r.usable));
});

test("sparse far-side retries need a sustained track and agreeing independent neighbours",()=>{
  const r=shot(150,true,true);
  const before=shot(40,true),after=shot(250,true);
  assert.ok(!app.followSupported(r,[before,after]));
  r.original=r.track;
  r.run={path:series(40,i=>({i}))};
  assert.ok(app.followSupported(r,[before,after]));
  assert.ok(!app.followSupported(r,[before]));
  assert.ok(!app.followSupported(r,[before,shot(90),after]));
  assert.ok(!app.followSupported(r,[before,shot(260,false)]));
  assert.ok(!app.followSupported(r,[before,shot(400,true)]));
});

test("tracking playback leaves headroom without changing the measured crop",()=>{
  const track={x:500,y:440,h:110,far:false,path:[{i:0,x:500,y:440}]};
  const crop=app.zoomBox(track,0),wide=app.followBox(track,0);
  assert.ok(wide.y<crop.y && wide.w>crop.w);
  assert.equal(wide.y+wide.w,crop.y+crop.w);
  assert.equal(wide.x+wide.w/2,crop.x+crop.w/2);
  assert.equal(app.zoomBox(track,0).w,crop.w);
});

test("a distant ready step is not a recovered swing even next to a strong hit",()=>{
  const weak=shot(45,true,true),clear=shot(40,true);
  weak.evidence.reach=.06;
  app.zoomResolve([weak,clear],pick);
  assert.ok(clear.usable && !weak.usable);
});
