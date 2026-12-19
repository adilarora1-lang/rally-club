import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const code = vm.createContext({});
for (const name of ["match-scan", "my-rallies", "impact-scan"])
  vm.runInContext(await readFile(new URL("../dist/" + name + ".js", import.meta.url), "utf8"), code);

const player = {kit:[30,45,104,12,16,25], x:0.32, y:0.61, size:0.15};
const rival = {kit:[150,160,179,81,82,65], x:0.56, y:0.4, size:0.03};
const pick = {...player, end:"near", rival:rival.kit};
const hit = at => ({at, base:0.08, top:0.03, power:0.05, rise:10});
const sample = (at,...people) => ({at,people});
const run = {start:0, at:2, end:6, hits:[2,3.5], frames:[sample(2,player),sample(3,player,rival)]};
const auto = (...runs) => code.impactPassages({runs,checked:runs.length},[pick]);

test("streamed impacts use media time, across arbitrary packet boundaries and rates", () => {
  for (const rate of [16000,44100,48000]) {
    const meter = code.impactMeter();
    const data = new Float32Array(rate*3);
    for (const at of [0.7, 2.2]) {
      for (let i=0; i<rate*0.03; i++)
        data[Math.round(rate*at)+i] = 0.6*Math.exp(-i/(rate*0.009)) *
          (Math.sin(2*Math.PI*500*i/rate)+0.3*Math.sin(2*Math.PI*3000*i/rate));
    }
    for (let i=0; i<data.length; i+=1024)
      meter.push(data.subarray(i,i+1024),rate,9+i/rate);
    const groups=code.impactRuns(meter.peaks,13);
    assert.equal(groups.length,1);
    assert.equal(groups[0].hits.length,2);
    assert.ok(Math.abs(groups[0].at-9.7)<0.02);
    assert.ok(Math.abs(groups[0].hits[1]-11.2)<0.02);
    assert.equal(groups[0].end,13);
  }
});

test("silence, sustained tone, low-frequency rumble and bright clicks alone are insufficient",()=>{
  const meter=code.impactMeter();
  meter.push(new Float32Array(32000),16000,0);
  meter.push(Float32Array.from({length:32000},(_,i)=>Math.sin(2*Math.PI*80*i/16000)*0.4),16000,2);
  assert.equal(code.impactRuns([...meter.peaks,{...hit(5),top:0.08}],6).length,0);
});

test("echoes collapse, a break splits play and a single hit goes to review",()=>{
  const groups=code.impactRuns([hit(1),hit(1.25),hit(4),hit(20)],22);
  assert.equal(groups.length,2);
  assert.equal(groups[0].hits.length,2);
  assert.equal(groups[0].start,0);
  assert.equal(groups[1].end,22);
  assert.equal(auto({...groups[1],frames:run.frames})[0].likely,false);
});

test("a loud exchange alone cannot assign a player or a score",()=>{
  const [matched,empty,one,wrong,ambiguous] = auto(run,
    {...run,frames:[]}, {...run,frames:[sample(2,player)]},
    {...run,frames:[sample(2,rival),sample(3,rival)]},
    {...run,frames:[sample(2,player,player),sample(3,player,player)]});
  assert.equal(matched.likely,false);
  assert.equal(matched.markers.length,0);
  assert.equal(matched.outcome,undefined);
  for(const clip of [empty,one,wrong,ambiguous]) assert.equal(clip.likely,false);
  assert.equal(code.impactPassages({runs:[run],checked:1},[])[0].likely,false);
  assert.equal(code.impactPassages({runs:[run],checked:0},[pick]).length,0);
});

test("completed visual scans accept an audio pass without discarding their decisions",async()=>{
  const prior=code.collectImpacts;
  const saved=code.saveMatchScan;
  let scans=0;
  code.collectImpacts=async s=>{scans++;s.match.sound={done:true,checked:0,runs:[]};};
  code.saveMatchScan=async()=>{};
  const s={file:{},record:{rallyChoices:{2:false}},match:{finished:true,items:[{id:'existing'}]}};
  try {
    await code.analyzeMatch(s,{});
    await code.analyzeMatch(s,{});
    assert.equal(scans,1);
    assert.equal(s.match.items[0].id,"existing");
    assert.equal(s.record.rallyChoices[2],false);
  } finally {code.collectImpacts=prior;code.saveMatchScan=saved;}
});


test("quiet replies can extend the lead-in or bridge a gap without creating standalone clips",()=>{
  const quiet = at => ({...hit(at),power:0.018});
  const bridged = code.impactRuns([quiet(6.5),hit(10),quiet(12),quiet(15),hit(17)],25);
  assert.equal(bridged.length,1);
  assert.equal(bridged[0].start,4);
  assert.equal(bridged[0].hits.length,2);
  assert.equal(code.impactRuns([hit(10),quiet(12),hit(17)],25).length,2);
});

test("long exchanges check inside the rally when the player is hidden at the ends",()=>{
  const times=code.impactTimes({hits:[1,5,10,15]},15.2);
  assert.ok(times.some(t=>t>=6 && t<=10));
  assert.ok(times.every(t=>t>=0 && t<15.2));
  assert.ok(times.length<=10);
  assert.equal(auto({...run,frames:[sample(0),sample(1,player),sample(2,player),sample(3)]})[0].likely,false);
});

test("a paused sound check never includes pending runs or markers from other players",()=>{
  const first={...run,frames:[sample(1,rival),sample(2,rival)]};
  const pending={...run,frames:undefined};
  const clips=code.impactPassages({runs:[first,pending],checked:1},[pick]);
  assert.equal(clips.length,1);
  assert.equal(clips[0].markers.length,0);
  assert.equal(clips[0].likely,false);
});

const guide = code.rallyCourt([
  {x:0.4,y:0.4},{x:0.1,y:0.4},{x:0.25,y:0.75},{x:0.91,y:0.75}
]);
const black = [31,28,29,16,15,17], teal = [11,56,68,18,18,19];
const anchor = {kit:black,shoe:0.04,end:"near",at:1};
// Zero means no bright shoe pixels in either sampling area.
const person = (end,kit,shoe=0) => ({end,kit,shoe,x:0.3,
  y:end==="far"?0.38:0.64,size:end==="far"?0.024:0.08});
const series = (t,...people) => ({start:t-1,end:t+5,at:t,hits:[t,t+2],
  frames:[0,1,2].map(i=>sample(t+i,...people.map(p=>({...p,x:p.x+i*0.04}))))});
const guided = (...runs) => code.impactPassages({runs,court:guide,checked:runs.length},[anchor]);

test("court guide sorts baseline ends, rejects inverted and degenerate outlines and fences off neighbors",()=>{
  assert.equal(guide.far.x,0.1);
  assert.equal(code.rallyCourt([]),null);
  for (const y of [0.25,0.4,Infinity]) {
    assert.equal(code.rallyCourt([{x:0,y:0.4},{x:0.3,y:0.4},{x:0,y},{x:1,y}]),null);
  }
  assert.equal(code.courtPosition(guide,0.2,0.4,0.08,1.7),"far");
  assert.equal(code.courtPosition(guide,0.55,0.76,0.19,1.7),"near");
  assert.equal(code.courtPosition(guide,0.76,0.41,0.08,1.7),null);
  assert.equal(code.courtPosition(guide,0.2,0.4,0.5,1.7),null);
});
test("a single pick follows a switch and rotation without borrowing the other player's marker",()=>{
  const a=person("near",black), b=person("far",teal);
  const first=series(2,a,b), next=series(21,person("near",teal),person("far",black));
  const absent=series(50,person("near",black,0.39),b);
  const clips=guided(first,next,absent,series(82,a,b));
  assert.deepEqual(Array.from(clips,c=>c.side),["near","far","unknown","near"]);
  assert.deepEqual(Array.from(clips,c=>c.likely),[true,true,false,true]);
  assert.ok(clips[1].markers.every(m=>m.end==="far" && m.y===0.38));
  assert.equal(clips[2].markers.length,0);
});
test("matching shorts cannot override a different shirt or conflicting footwear",()=>{
  assert.ok(code.rallyDistance(black,teal)>27);
  for (const runner of [person("near",teal),person("far",black,0.15),person("near",black,0.46)]){
    const [clip]=guided(series(5,runner));
    assert.equal(clip.likely,false);
    assert.equal(clip.side,"unknown");
  }
});
test("same kit on both sides needs independent evidence and crowded frames stay unassigned",()=>{
  const near=person("near",black), far=person("far",black);
  const [same,crowded,distinct] = guided(series(4,near,far),
    series(70,{...far,crowded:true}),series(150,{...near,shoe:0.45},far));
  assert.equal(same.markers.length,0);
  assert.equal(crowded.markers.length,0);
  assert.equal(distinct.side,"far");
});
test("stationary bystanders and isolated impacts are not automatically accepted",()=>{
  const p=person("far",black);
  const stationary={...run,frames:[sample(1,p),sample(2,p),sample(3,p)]};
  const [idle,single,short]=guided(stationary,{...series(15,p),hits:[15]},
    {...series(24,p),frames:[sample(25,p)]});
  for(const clip of [idle,single,short]) assert.equal(clip.likely,false);
  assert.equal(single.kind,"isolated");
});
test("motion and local shoe support cannot supply missing detections or jump a long break",()=>{
  const near=person("near",black);
  const clips=guided(series(1,{...near,shoe:0.4}),series(15,{...near,shoe:null}),
    series(25,{...near,shoe:0.4}),series(37),series(160,near));
  assert.deepEqual(Array.from(clips,c=>c.likely),[false,false,false,false,true]);
});
test("pending runs do not influence identity and rescoring respects the saved guide",()=>{
  const good=series(1,person("near",black)), pending={...run,frames:undefined};
  const sound={court:guide,timingVersion:2,checked:1,runs:[good,pending],done:true};
  assert.equal(code.impactPassages(sound,[anchor]).length,1);
  const s={match:{sound},record:{rallyCourt:JSON.parse(JSON.stringify(guide))}};
  assert.equal(code.needsPlayerScan(s),false);
  s.record.rallyCourt=null;
  assert.equal(code.needsPlayerScan(s),true);
  sound.runs=[];
  assert.equal(code.needsPlayerScan(s),false);
});

test("truncated far boxes and the net crossing the shorts do not count as white kit",()=>{
  const net=person("far",black.slice(0,3).concat([200,200,200]),0.2);
  const short=series(10,{...net,size:0.012});
  const full=series(35,person("far",black));
  assert.equal(guided(short,full)[0].side,"far");
  assert.equal(guided(series(10,{...net,kit:teal.slice(0,3).concat([200,200,200])}),full)[0].likely,false);
});
test("a held pose needs movement, and wrist motion can support a planted stroke",()=>{
  const p=person("near",black);
  const a={...p,hands:[{dx:0.5,dy:0}]}, b={...p,hands:[{dx:-1,dy:0.2}]};
  const [swing,idle]=guided({...run,frames:[sample(2,a),sample(2.6,b)]},
    {...run,frames:[sample(2,a),sample(2.6,a)]});
  assert.equal(swing.likely,true);
  assert.equal(idle.likely,false);
});
test("the same patch occupies less of a full stance than an individual shoe crop",()=>{
  const [near,far]=guided(series(100,person("near",black,0.01)),
    series(200,person("far",black,0.01)));
  assert.equal(near.side,"near");
  assert.equal(far.side,"unknown");
});
test("a recent manual pick cannot rescue strongly conflicting footwear or a rival shirt",()=>{
  const [shoes,shirt]=guided(series(5,person("near",black,0.27)),series(9,person("near",teal)));
  assert.equal(shoes.likely,false);
  assert.equal(shirt.likely,false);
});

test("guided timing recognizes a soft return without accepting an echo, click or steady background",()=>{
  const pair = fields => [hit(10),{...hit(11.5),power:0.008,...fields}];
  assert.equal(code.impactRuns(pair(),21)[0].reply,false);
  const [recovered]=code.guidedImpactRuns(pair(),21);
  assert.equal(recovered.reply,true);
  assert.equal(recovered.end,15.6);
  for(const fields of [{at:10.3},{rise:2.5},{top:0.074},{top:0.005},{at:15}])
    assert.equal(code.guidedImpactRuns(pair(fields),21)[0].reply,false);
  const p=person("near",black);
  const clips=guided({...recovered,frames:[sample(10,p),sample(11,p)]},
    {...recovered,frames:series(10,p).frames});
  assert.deepEqual(Array.from(clips,c=>c.likely),[false,true]);
});

test("a quiet pair in a break gets independent player checks and its own decision key",()=>{
  const soft=at=>({...hit(at),power:0.017});
  const peaks=[hit(1),soft(11),soft(12.2),soft(17),hit(19)];
  assert.equal(code.impactRuns(peaks,20).length,2);
  const groups=code.guidedImpactRuns(peaks,20);
  assert.equal(groups.length,3);
  assert.equal(groups[1].soft,true);
  assert.equal(groups[2].end,20);
  const times=groups.flatMap(r=>code.impactTimes(r,20));
  assert.ok(times.every((t,i)=>!i || t>=times[i-1]));
  const [unverified]=guided({...groups[1],frames:[]});
  assert.equal(unverified.likely,false);
  assert.equal(unverified.choiceAt,"soft-11");
  for(const t of [11.3,14])
    assert.equal(code.guidedImpactRuns([hit(1),soft(11),soft(t)],30).length,1);
});

test("supported lead and tail preserve a continuous exchange and original review choice",()=>{
  const peaks=[{...hit(6.8),power:0.015},hit(10),hit(14),hit(18)];
  const [old]=code.impactRuns(peaks,30);
  const [clip]=code.guidedImpactRuns(peaks,30);
  assert.equal(clip.end,20.5);
  assert.ok(clip.start<old.start);
  assert.equal(guided({...clip,frames:[]})[0].choiceAt,old.start);
  const extended=code.guidedImpactRuns([...peaks,{...hit(21),power:0.015}],23);
  assert.equal(extended.length,1);
  assert.equal(extended[0].end,23);
  assert.equal(code.guidedImpactRuns([],30).length,0);
});

test("only guided legacy timings need a refresh, and a refreshed scan can resume",()=>{
  const sound={runs:[run],checked:1,done:true};
  const s={record:{},match:{sound}};
  assert.equal(code.needsPlayerScan(s),false);
  sound.court=s.record.rallyCourt=guide;
  assert.equal(code.needsPlayerScan(s),true);
  sound.timingVersion=2;
  assert.equal(code.needsPlayerScan(s),false);
  sound.done=false;
  assert.equal(code.needsTimingUpdate(s),false);
  assert.equal(code.needsPlayerScan(s),true);
  s.record.rallyCourt=null;
  assert.equal(code.needsTimingUpdate(s),true);
});

test("legacy unguided, doubles and timing-only data retain every clip without claiming a player",()=>{
  const r=series(12,person("near",black));
  const sound={runs:[r],checked:1,court:guide};
  assert.equal(code.impactPassages(sound,[anchor])[0].likely,true);
  for(const [source,picks,format] of [
    [{...sound,court:null},[anchor]], [sound,[anchor],"doubles"],
    [sound,[]], [{...sound,timingOnly:true},[anchor]], [{...sound,runs:[{...r,frames:undefined}]},[anchor]]
  ]) {
    const [clip]=code.impactPassages(source,picks,format);
    assert.equal(clip.start,r.start);
    assert.equal(clip.side,"unknown");
    assert.equal(clip.likely,false);
    assert.equal(clip.markers.length,0);
  }
  const s={record:{rallyCourt:guide,rallyFormat:"doubles"},match:{sound:{...sound,timingOnly:true,done:true,timingVersion:2}}};
  assert.equal(code.needsPlayerScan(s),false);
  s.record.rallyFormat="singles";
  assert.equal(code.needsPlayerScan(s),true);
});
