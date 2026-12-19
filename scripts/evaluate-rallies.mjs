import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

// Freeze the rule before seeing any labels. Highest overlap first, one use per row.
function pair(labels, predictions, quality, cutoff) {
  const candidates = [];
  const overlaps = labels.map(()=>0);
  for (const [i,label] of labels.entries()) {
    for (const [j,prediction] of predictions.entries()) {
      const score = quality(label,prediction);
      if (score >= cutoff) {
        candidates.push({i,j,score});
        overlaps[i]++;
      }
    }
  }
  candidates.sort((a,b)=>b.score-a.score);
  const used = new Set(), matches = new Map();
  for (const {i,j} of candidates) {
    if (used.has(j) || matches.has(i)) continue;
    matches.set(i,j);
    used.add(j);
  }
  return {matches, extras:predictions.length-used.size,
    duplicates:overlaps.reduce((n,v)=>n+Math.max(v-1,0),0)};
}

function iou(a,b) {
  const seconds = Math.max(0,Math.min(a.end,b.end)-Math.max(a.start,b.start));
  return seconds/(Math.max(a.end,b.end)-Math.min(a.start,b.start));
}

function events(labels, calls, tolerance, duration) {
  if (!labels) return null; // No independent annotation for this task.
  assert(Array.isArray(labels) && Array.isArray(calls));
  for (const v of labels.concat(calls)) {
    assert(Number.isFinite(v.at) && v.at>=0 && v.at<=duration);
    assert(v.type==null || typeof v.type==="string");
  }
  const {matches,extras,duplicates} = pair(labels,calls,(a,b)=>-Math.abs(a.at-b.at),-tolerance);
  const result = {correct:0,wrong:0,uncalled:0,missed:0,ambiguous:0,extras,duplicates,errors:[]};
  for (const [i,event] of labels.entries()) {
    const call = calls[matches.get(i)];
    if (!event.type || event.type==="unknown") result.ambiguous++;
    else if (!call) result.missed++;
    else if (!call.type || call.type==="unknown") result.uncalled++;
    else if (event.type===call.type) result.correct++;
    else {
      result.wrong++;
      result.errors.push({i,expected:event.type,actual:call.type});
    }
  }
  return result;
}

export function evaluate(pred, truth) {
  const {duration,clips} = pred, labels = truth.clips;
  assert(Number.isFinite(duration) && duration>0 && duration===truth.duration,"Mismatched duration");
  assert(Array.isArray(labels) && Array.isArray(clips));
  assert(truth.exhaustive===true,"Mark all rallies including other players and breaks");
  for (const row of labels.concat(clips)) {
    assert(Number.isFinite(row.start) && Number.isFinite(row.end) &&
      row.start>=0 && row.end>row.start && row.end<=duration,"Invalid interval");
    assert(["me","other",null].includes(row.player),"Player must be me, other or null");
    assert(row.side==null || ["near","far","unknown"].includes(row.side));
  }
  for (const c of clips) {
    assert((c.markers||[]).every(t=>Number.isFinite(t) && t>=c.start && t<=c.end));
  }
  const {matches,extras,duplicates} = pair(labels,clips,iou,0.5);
  const timing = {references:labels.length, predictions:clips.length, matched:matches.size,
    missed:labels.length-matches.size, extras, duplicates};
  const player = {suggestions:clips.filter(c=>c.player==="me").length,
    unassigned:clips.filter(c=>!c.player).length, targets:0, verified:0,
    near:{targets:0,verified:0},far:{targets:0,verified:0},
    wrong:0, unverified:0, missedTiming:0, noAssignment:0, noMarker:0,
    other:0, falseOnOther:0, otherWithMarker:0, ambiguous:0,
    unmatchedSuggestions:0};
  const matched = new Set(matches.values());
  for (const [j,c] of clips.entries()) {
    if (!matched.has(j) && c.player==="me") player.unmatchedSuggestions++;
  }
  for (const [i,r] of labels.entries()) {
    const j = matches.get(i), c = clips[j];
    const inside = p=>p.markers?.some(t=>t>=r.start && t<r.end);
    if (r.player===null) { player.ambiguous++; continue; }
    if (r.player==="other") {
      player.other++;
      if (c?.player==="me") player.falseOnOther++;
      if (clips.some(p=>p.player==="me" && inside(p))) player.otherWithMarker++;
      continue;
    }
    player.targets++;
    const end = ["near","far"].includes(r.side) && player[r.side];
    if (end) end.targets++;
    if (!c) player.missedTiming++;
    else if (!c.player) player.noAssignment++;
    else if (c.player!=="me" || (end && r.side!==c.side)) player.wrong++;
    else if (!inside(c)) player.noMarker++;
    else if (truth.markerChecks?.[j]===false) player.wrong++;
    else if (truth.markerChecks?.[j]!==true) player.unverified++;
    else {
      player.verified++;
      if (end) end.verified++;
    }
  }
  const five = clips.filter(c=>c.shortlisted).sort((a,b)=>a.start-b.start);
  assert(five.length<=5 && five.every((c,i)=>!i || c.start>=five[i-1].end));
  const selected = pair(labels,five,iou,0.5);
  const seconds = five.reduce((n,c)=>n+c.end-c.start,0);
  const {manualSeconds,reviewSeconds,scanSeconds,device} = pred;
  for (const t of [manualSeconds,reviewSeconds,scanSeconds]) {
    assert(t==null || Number.isFinite(t) && t>=0);
  }
  return {timing,player,shortlist:{count:five.length,matches:selected.matches.size,
    playbackSeconds:seconds,footageOmittedSeconds:duration-seconds},
    measurement:{device:device ?? null,scanSeconds:scanSeconds ?? null,
      manualSeconds:manualSeconds ?? null,reviewSeconds:reviewSeconds ?? null,
      savedSeconds:manualSeconds!=null && reviewSeconds!=null ? manualSeconds-reviewSeconds : null},
    strokes:events(truth.strokes,pred.strokes,0.30,duration),
    outcomes:events(truth.outcomes,pred.outcomes,1.0,duration)};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2);
  assert(files.length===2,"Expected predictions.json labels.json");
  console.log(JSON.stringify(evaluate(...files.map(f=>JSON.parse(readFileSync(f,"utf8")))),null,2));
}
