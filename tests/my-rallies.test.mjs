import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const code = vm.createContext({});
for (const name of ["match-scan","my-rallies"])
  vm.runInContext(await readFile(new URL("../dist/"+name+".js",import.meta.url),"utf8"), code);

const blue = [24,47,125,15,18,24], white = [187,185,192,23,25,26];
const pick = {kit:blue, rival:white, y:0.65,size:0.13,end:"near"};
const hitter = (at,kit,far=false) => ({
  at,kit,x:0.5,y:far ? 0.42 : 0.65,size:far ? 0.04 : 0.13,type:"stroke"
});
const windowOf = (start,end,...play) => ({start,end,play,type:"strokes"});
const passages = (...jobs) => code.personalPassages({jobs,checked:jobs.length},[pick],250);

test("unbounded clothing matches at both ends remain unassigned", () => {
  const clips = passages(windowOf(0,20,hitter(2,blue),hitter(3,white,true)),
    windowOf(20,40,hitter(22,white),hitter(23,blue,true)),
    windowOf(40,60,hitter(48,white,true)));
  assert.deepEqual(Array.from(clips,c=>[c.side,c.kind,c.likely]),[
    ["unknown","rally",false],["unknown","rally",false],["unknown","single",false]
  ]);
  assert.equal(clips[1].count,0);
});

test("similar outfits, missing selections and motion without hits never auto-assign", () => {
  const event={...hitter(3,blue),other:hitter(3,blue,true)};
  assert.equal(passages(windowOf(0,10,event))[0].likely,false);
  const [manual]=code.personalPassages({jobs:[windowOf(0,10,event)],checked:1},[],20);
  assert.equal(manual.markers.length,0);
  assert.equal(code.personalPassages({jobs:[]},[],20).length,0);
  assert.equal(passages(windowOf(0,10))[0].likely,false);
});

test("the full timeline includes late play beyond the ranked twelve, once per exchange", () => {
  const jobs=Array.from({length:16},(_,i)=>windowOf(i*10,i*10+8,
    hitter(i*10+1,blue),hitter(i*10+2.5,white,true)));
  const clips=passages(...jobs.reverse());
  assert.equal(clips.length,16);
  assert.equal(clips.at(-1).at,151);
  assert.equal(clips[0].start,0);
  assert.equal(code.personalPassages({jobs,checked:1},[pick],160).length,1);
});

test("split windows keep nearby strokes together and leave longer breaks out", () => {
  const clips=passages(windowOf(0,20,hitter(19,blue)),windowOf(20,40,
    hitter(22.75,blue),hitter(22.9,blue),hitter(34,blue)));
  assert.equal(clips.length,2);
  assert.equal(clips[0].end,24.55);
  assert.equal(clips[0].kind,"single");
  assert.equal(code.rallyDuration([{start:3,end:9},{start:7,end:11}]),8);
});

test("motion baseline preserves sustained practice while ignoring a quiet camera",()=>{
  for (const silent of [0,10,17,19]) {
    const rows=Array.from({length:200},(_,i)=>i<silent*2?[0,0]:[20,25]);
    assert.equal(code.planMatch(rows,100).jobs.at(-1).end,100);
  }
  assert.equal(code.planMatch(Array.from({length:200},()=>[2,1]),100).jobs.length,0);
});

test("checkpoint migration retains decisions while rebuilding player evidence",async()=>{
  code.mediaDB=async()=>({strokeVersion:2,finished:true,items:[{id:"saved"},{id:"other"}]});
  code.state={uploads:[{id:"sample",matchDecisions:{saved:{dismissed:true}}}]};
  const m=await code.readMatchScan("sample");
  assert.equal(m.strokeVersion,3);
  assert.equal(m.finished,false);
  assert.deepEqual(Array.from(m.reviewed,x=>x.id),["saved"]);
});

test("playlist advances past breaks and stops after the last clip",()=>{
  const s={player:{currentTime:2,play:async()=>{},pause(){this.paused=true;}},
    rallyPlaylist:[{start:0,end:2},{start:10,end:13}]};
  code.advanceRallies(s);
  assert.equal(s.player.currentTime,10);
  s.player.currentTime=13;
  code.advanceRallies(s);
  assert.equal(s.player.paused,true);
  assert.equal(s.rallyPlaylist,null);
});

test("a serve with an observed return is an exchange, a lone overhead needs review",()=>{
  const serve = {...hitter(3,blue),type:"overhead"};
  const [exchange] = passages(windowOf(0,10,serve,hitter(5,white,true)));
  assert.equal(exchange.kind,"rally");
  assert.equal(exchange.likely,false);
  assert.equal(exchange.markers.length,0);
  assert.equal(passages(windowOf(0,10,serve))[0].likely,false);
});

test("a sparse feed during a one-sided drill stays replayable outside the exchange list",()=>{
  const drill = Array.from({length:9},(_,i)=>hitter(3+4*i,blue));
  const [clip]=passages(windowOf(0,40,...drill,hitter(17,white,true)));
  assert.equal(clip.kind,"drill");
  assert.equal(clip.likely,false);
  assert.equal(clip.markers.length,0);
});

test("repeated alternating swings survive an otherwise one-sided segment",()=>{
  const drill = Array.from({length:9},(_,i)=>hitter(3+4*i,blue));
  const [clip] = passages(windowOf(0,40,...drill,
    {...hitter(13,white,true),type:"swing"},hitter(17,white,true)));
  assert.equal(clip.kind,"rally");
});

test("five supported replay windows span the recording and exclude duplicate or isolated moments",()=>{
  const clips = [1,2,3,4,5,6,7,8,9,10,30,50,70,90].map(start=>({
    start,end:start+5,kind:"impact",count:2,likely:start<20
  }));
  const picks = code.rallyShortlist([...clips,{start:11,end:19,kind:"isolated",likely:true}],100);
  assert.deepEqual(Array.from(picks,c=>c.start),[1,30,50,70,90]);
  assert.deepEqual(Array.from(code.rallyShortlist(clips.slice(0,3),100),c=>c.start),[1]);
  assert.equal(code.rallyShortlist([],100).length,0);
});

test("review decisions stay with their format and source across retiming, separate from stats",()=>{
  const record={impactChoices:{2:true},tags:[]};
  const c={start:1,choiceAt:2,likely:true,markers:[{at:4}],side:"far"};
  assert.equal(code.reviewedRally(record,c,true).decision,"me");
  assert.equal(code.reviewedRally(record,c,false).mine,false);
  record.rallyFormat="doubles";
  const pending=code.reviewedRally(record,c,true);
  assert.equal(pending.mine,false);
  assert.equal(pending.side,"unknown");
  assert.equal(pending.markers.length,0);
  record.rallyReviews={[pending.key]:"partner"};
  assert.equal(code.reviewedRally(record,{...c,start:0},true).decision,"partner");
  assert.equal(code.reviewedRally(record,c,false).decision,"");
  record.rallyFormat="singles";
  const saved=code.reviewedRally(record,c,true);
  assert.equal(saved.decision,"me");
  for (const value of ["opponent","skip","unknown"]) {
    record.rallyReviews[saved.key]=value;
    const correction=code.reviewedRally(record,c,true);
    assert.equal(correction.mine,false);
    assert.equal(correction.markers.length,0);
  }
  assert.equal(record.tags.length,0);
  assert.equal(record.matchDecisions,undefined);
});

test("doubles uses motion before singles pose checks and never accepts a stale scoring action",async()=>{
  const s={record:{rallyFormat:"doubles",tags:[]},match:{finished:false,checked:0,
    jobs:[windowOf(6,15),windowOf(1,8),{type:"serve",start:15,end:20},windowOf(22,28)]}};
  assert.equal(code.rallyScanDone(s),true);
  await code.analyzeMatch(s,{});
  assert.equal(s.match.finished,false);
  assert.equal(s.match.checked,0);
  const clips=code.doublesPassages(s.match,25);
  assert.deepEqual(Array.from(clips,c=>[c.start,c.end,c.likely]),[[1,15,false],[22,25,false]]);
  s.currentSuggestion={id:"saved",kind:"rally"};
  code.handleMatchAction(s,"matchconfirm","player");
  assert.equal(s.record.matchDecisions,undefined);
  s.record.rallyFormat="singles";
  assert.equal(code.rallyScanDone(s),false);
  s.record.courtView="left";
  s.record.rallyFormat="doubles";
  assert.equal(code.doublesReview(s),false);
});

test("a quick pass stops before pose analysis with either supported audio or a motion plan",async()=>{
  const sound={done:true,checked:1,runs:[{hits:[3,5]}]};
  const s={record:{},match:{sound,checked:0,finished:false}};
  assert.equal(code.highlightsReady(s),true);
  await code.analyzeMatch(s,{},true);
  assert.equal(s.match.finished,false);
  sound.runs[0].hits=[3];
  assert.equal(code.highlightsReady(s),false);
  s.match.jobs=[windowOf(1,12)];
  assert.equal(code.highlightsReady(s),true);
  await code.analyzeMatch(s,{},true);
  assert.equal(s.match.checked,0);
  assert.equal(code.rallyScanDone(s),false);
});

test("save at paused media time inside a long clip, suppress repeats, undo only the matching decision",()=>{
  const clip={key:"singles/sound/12",start:12,end:59};
  const record={tags:[{kind:"rally",at:10}],rallyReviews:{[clip.key]:"opponent"}};
  assert.equal(code.rallyPointTime(clip,null),58);
  for (const outside of [0,59,NaN,Infinity]) assert.equal(code.rallyPointTime(clip,outside),58);
  assert.equal(code.rallyPointTime(clip,12),12);
  assert.equal(code.saveRallyPoint(record,clip,"me","backhand","error",27.184),"saved");
  assert.equal(record.tags[1].at,27.184);
  assert.equal(record.tags[1].side,"player");
  assert.equal(record.tags[1].stroke,"backhand");
  assert.equal(record.rallyReviews[clip.key],"me");
  assert.equal(code.saveRallyPoint(record,clip,"me","forehand","winner"),"duplicate");
  code.undoRallyPoint(record,clip.key);
  assert.equal(record.rallyReviews[clip.key],"opponent");
  assert.equal(record.tags.length,1);
  assert.equal(record.tags[0].at,10);
});

test("no inferred player or outcome enters stats and doubles partners never count as the player",()=>{
  const clip={key:"doubles/sound/1",start:1,end:4,likely:true};
  const record={tags:[]};
  assert.equal(code.saveRallyPoint(record,clip,"","forehand","winner"),"missing");
  for(const [actor,result] of [["unknown","winner"],["partner","winner"],["me","unknown"]])
    assert.equal(code.saveRallyPoint(record,clip,actor,"forehand",result),"review");
  assert.equal(record.tags.length,0);
  assert.equal(code.saveRallyPoint(record,clip,"opponent2","unknown","fault"),"saved");
  assert.equal(record.tags[0].side,"opponent");
  assert.equal(record.tags[0].stroke,undefined);
});
