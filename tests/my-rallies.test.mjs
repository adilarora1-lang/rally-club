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

test("the same outfit follows an end change and the opponent stays out", () => {
  const clips = passages(windowOf(0,20,hitter(2,blue),hitter(3,white,true)),
    windowOf(20,40,hitter(22,white),hitter(23,blue,true)),
    windowOf(40,60,hitter(48,white,true)));
  assert.deepEqual(Array.from(clips,c=>[c.side,c.kind,c.likely]),[
    ["near","rally",true],["far","rally",true],["unknown","single",false]
  ]);
  assert.equal(clips[1].count,1);
});

test("similar outfits, missing selections and motion without hits never auto-assign", () => {
  const event={...hitter(3,blue),other:hitter(3,blue,true)};
  assert.equal(code.identifySwing(event,[pick]).mine,false);
  assert.equal(code.identifySwing(hitter(4,blue),[{...pick,rival:blue}]).mine,false);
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
  assert.equal(clips[0].count,2);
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
  assert.equal(exchange.likely,true);
  assert.equal(exchange.markers.length,1);
  assert.equal(passages(windowOf(0,10,serve))[0].likely,false);
});

test("a sparse feed during a one-sided drill stays replayable outside the exchange list",()=>{
  const drill = Array.from({length:9},(_,i)=>hitter(3+4*i,blue));
  const [clip]=passages(windowOf(0,40,...drill,hitter(17,white,true)));
  assert.equal(clip.kind,"drill");
  assert.equal(clip.likely,true);
  assert.equal(clip.markers.length,9);
});

test("repeated alternating swings survive an otherwise one-sided segment",()=>{
  const drill = Array.from({length:9},(_,i)=>hitter(3+4*i,blue));
  const [clip] = passages(windowOf(0,40,...drill,
    {...hitter(13,white,true),type:"swing"},hitter(17,white,true)));
  assert.equal(clip.kind,"rally");
});
