import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { evaluate } from "../scripts/evaluate-rallies.mjs";

const read = p=>readFileSync(new URL(p,import.meta.url),"utf8");
const pred = JSON.parse(read("./fixtures/rally-predictions.json"));
const truth = JSON.parse(read("./fixtures/rally-labels.json"));

test("one-to-one timing separates duplicate detections from wrong and unassigned players",()=>{
  const {timing,player,shortlist,measurement}=evaluate(pred,truth);
  assert.deepEqual(timing,{references:6,predictions:6,matched:4,missed:2,extras:2,duplicates:1});
  assert.deepEqual(player.near,{targets:1,verified:1});
  assert.deepEqual(player.far,{targets:3,verified:0});
  assert.equal(player.wrong,1);
  assert.equal(player.noAssignment,1);
  assert.equal(player.missedTiming,1);
  assert.equal(player.unmatchedSuggestions,2);
  assert.equal(player.falseOnOther,1);
  assert.equal(player.otherWithMarker,2);
  assert.equal(shortlist.playbackSeconds,17);
  assert.equal(measurement.savedSeconds,25);
});

test("missing evidence is unverified, uncertain outcomes and absent timing measurements remain unscored",()=>{
  const r=evaluate({...pred,manualSeconds:null},{...truth,markerChecks:{}});
  assert.equal(r.player.verified,0);
  assert.equal(r.player.unverified,1);
  assert.equal(r.outcomes.ambiguous,1);
  assert.equal(r.outcomes.wrong,1);
  assert.equal(r.strokes.correct,1);
  assert.equal(r.strokes.wrong,1);
  assert.equal(r.strokes.uncalled,1);
  assert.equal(r.strokes.missed,1);
  assert.equal(r.measurement.savedSeconds,null);
  assert.equal(evaluate(pred,{...truth,strokes:null}).strokes,null);
  assert.throws(()=>evaluate(pred,{...truth,exhaustive:false}));
  assert.throws(()=>evaluate(pred,{...truth,duration:71}));
  assert.throws(()=>evaluate({...pred,clips:[{...pred.clips[0],markers:[51]}]},truth));
});

test("capture only exports machine suggestions and refuses partial or corrected scans",()=>{
  const s={record:{rallyFormat:"doubles",name:"private",rallyPicks:[{kit:[1,2,3]}]},duration:20,
    match:{finished:true,sound:{done:true,checked:1,runs:[{at:5,hits:[5,6],start:2,end:9}]}}};
  const code=vm.createContext({reviewSession:s});
  for (const f of ["match-scan","my-rallies","impact-scan"])
    vm.runInContext(read("../dist/"+f+".js"),code);
  const capture=()=>vm.runInContext(read("../scripts/capture-rallies.js"),code);
  const snapshot=capture();
  assert.equal(snapshot.clips[0].player,null);
  assert.equal(snapshot.clips[0].shortlisted,true);
  assert.doesNotMatch(JSON.stringify(snapshot),/private|kit/);
  s.record.rallyReviews={example:"me"};
  assert.throws(capture,/fresh/);
  s.matchTask=true;
  assert.throws(capture,/Finish/);
});
