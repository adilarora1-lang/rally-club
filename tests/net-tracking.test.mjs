import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const app=vm.createContext({});
for(const name of ["net-tracking","net-review"]){
  vm.runInContext(await readFile(new URL("../dist/"+name+".js",import.meta.url),"utf8"),app);
}
const court={near:{x:.17,y:.73,w:.74,dy:0},far:{x:.04,y:.43,w:.33,dy:0}};
const pick={kit:[45,44,41,34,32,30],shoe:.05};
const record={rallyCourt:court,rallyPicks:[pick]};
const guide=app.netGuide(record),net={left:40,width:580,top:268};

function swing(far,dx,overrides={}){
  const x=far?160:740,y=far?315:410,h=far?70:120;
  const p={x,y,h,s:38,move:65,shoes:8,light:12,hue:1,contrast:.04,...overrides};
  return Array.from({length:42},(_,i)=>{
    const k=i-39,t=Math.abs(k+21);
    const drift=t*(1+(4-t)*(far?-.015:.038));
    const ball={x:x+h*dx+(far?7:-13)*drift,y:y-.48*h+.38*t*(t-4),v:210};
    return {k,ends:far?[null,p]:[p,null],spots:[],sparks:t<=9?[ball]:[]};
  });
}
const decide=(frames,times,hand="right")=>{
  const events=times.map(netAt=>({netAt,at:netAt-.6,score:6}));
  app.trackDecisions(events,frames,guide,hand,net);
  return events;
};

test("player matching requires singles, court and a usable clothing sample",()=>{
  assert.ok(guide);
  assert.equal(app.netGuide({...record,rallyFormat:"doubles"}),null);
  assert.equal(app.netGuide({...record,rallyCourt:null}),null);
  assert.equal(app.netGuide({...record,rallyPicks:[]}),null);
  assert.equal(app.netGuide({...record,rallyPicks:[{kit:[0,1]}]}),null);
  assert.equal(app.netGuide({...record,rallyCourt:{...court,near:{...court.near,w:Infinity}}}),null);
  const grids=app.trackGrid(court);
  assert.ok(grids.every(group=>group.length>0));
  const pixels=new Uint8Array(1280*720*4);
  assert.ok(app.trackRead(pixels,pixels,grids,pick.kit).ends.every(p=>!p));
});

test("recover the selected kit at either end and reverse handedness exactly once",()=>{
  for(const hand of ["left","right"]){
    const frames=[swing(false,.55),swing(true,-.55),swing(true,.55),swing(false,-.65)];
    const rows=decide(frames,[3,45,52,96],hand);
    assert.deepEqual(rows.map(r=>r.far),[false,true,true,false]);
    assert.deepEqual(rows.map(r=>r.stroke==="forehand"),[true,true,false,false].map(v=>hand==="right"?v:!v));
    assert.ok(rows.every(r=>r.likelyMine && !r.review && r.at<r.netAt));
  }
});

test("reject incompatible clothing, bright shoes, absent motion and incomplete evidence",()=>{
  const samples=[{shoes:90},{light:150},{hue:23},{contrast:.8},{move:0}].map(p=>swing(false,.5,p));
  samples.push(swing(false,.5).map(f=>({...f,sparks:[]})),swing(true,-.5).slice(0,10));
  const rows=decide(samples,samples.map((_,i)=>i*30+2));
  assert.ok(rows.every(r=>!r.likelyMine && !r.stroke));
});

test("conflicting ends, impossible switches and conflicting stroke scans withhold identity",()=>{
  const near=swing(false,.5),far=swing(true,-.5);
  const both=near.map((f,i)=>({...f,ends:[f.ends[0],far[i].ends[1]],sparks:f.sparks.concat(far[i].sparks)}));
  assert.ok(decide([near,far,both],[2,6,45]).every(r=>!r.likelyMine));
  const [lead]=decide([near],[8]);
  const other={netAt:20,at:19.4,score:21};
  assert.ok(app.netQueue([other,lead],[])[0].likelyMine);
  const [conflict]=app.netQueue([lead],[{at:lead.at,guess:"net",stroke:"backhand"}]);
  assert.ok(conflict.conflict && !conflict.likelyMine);
  assert.equal(app.netLesson([lead],"forehand",false),"");
});

test("anchored sites mostly survive a small court translation on both ends",()=>{
  const shifted=structuredClone(court);
  for(const side of Object.values(shifted)){side.x+=3/1280;side.y+=3/720}
  const a=app.trackAnchorGrid(court),b=app.trackAnchorGrid(shifted);
  const key=p=>[p.x,p.y,p.h].join("/");
  for(let i=0;i<2;i++){
    const keys=new Set(b[i].map(key));
    assert.ok(a[i].filter(p=>keys.has(key(p))).length>.8*a[i].length);
  }
});

test("recover from misplaced marks without mixing trajectories or assigning ambiguous hitters",()=>{
  const far=swing(true,-.55),near=swing(false,.55);
  const only=far.map(f=>({...f,ends:[null,null,...f.ends]}));
  assert.equal(decide([only],[4])[0].stroke,"forehand");
  const both=near.map((f,i)=>({...f,ends:[f.ends[0],far[i].ends[1],...far[i].ends],
    sparks:f.sparks.concat(far[i].sparks)}));
  assert.equal(decide([both],[4])[0].likelyMine,undefined);
  assert.equal(decide([only.map(f=>({...f,sparks:[]}))],[4])[0].likelyMine,undefined);
});

test("a marginal shoe area needs agreement from both searches and a pose follow-up",()=>{
  const near=swing(false,.55,{light:63}),other=swing(false,-.55,{light:63});
  const pair=near.map(f=>({...f,ends:f.ends.concat(f.ends)}));
  assert.equal(app.trackContact(pair,pick,"right",net),null);
  assert.equal(app.trackContact(pair,pick,"right",net,true)?.hit.stroke,"forehand");
  const lost=near.map(f=>({...f,ends:f.ends.concat([null,null])}));
  assert.equal(app.trackContact(lost,pick,"right",net,true),null);
  const different=near.map((f,i)=>({...f,ends:f.ends.concat(other[i].ends.map(p=>p&&({...p,x:p.x+180})))}));
  assert.equal(app.trackContact(different,pick,"right",net,true),null);
});
