import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";

const app=vm.createContext({});
for(const file of ["net-tracking","forehand","forehand-scan","player-zoom","match-scan"]){
  vm.runInContext(await readFile(new URL("../dist/"+file+".js",import.meta.url),"utf8"),app);
}
const pick={kit:[42,40,39,24,26,26],shoe:.05};
const row=(at,far=false)=>({at,far,stroke:"forehand",strength:11,metrics:{head:13},
  evidence:{shirt:18,pants:15,reach:.25,visibility:15,shoe:.06,sole:.04,scale:.18}});

test("a sound window is not a contact until ball and player tracking agree",()=>{
  const windows=app.zoomImpacts([{at:2,power:.7,base:.8,rise:4,top:.3}],4);
  assert.equal(windows.length,1);
  assert.ok(windows[0].impact);
  assert.equal(app.zoomHits(windows,[[]],{pick},"right",{left:50,width:800,top:280}).length,0);
});

test("both ends follow the selected body, ignore jumps and interpolate crop positions",()=>{
  for(const far of [false,true]){
    const frames=Array.from({length:32},(_,i)=>{
      const k=i-33;
      const a={x:i===14?1100:500+i,y:410,h:125};
      return {k,ends:far?[null,a]:[a,null]};
    });
    const track=app.zoomTrack(frames,{x:514,y:410,h:125,k:-16,far});
    assert.ok(track.path.every(p=>p.x<550));
    const a=app.zoomBox(track,-.25),b=app.zoomBox(track,0);
    assert.ok(a.x<b.x);
    assert.equal(a.w,b.w);
    assert.equal(app.zoomTrack(frames,{x:514,y:410,h:125,k:-16,far:!far}),null);
  }
});

test("one result per swing, contradictory hits stay unassigned, end changes can be recovered",()=>{
  const a=row(42),b=row(42.05),c=row(102,true);
  b.strength=18;
  const merged=app.zoomMerge([a,c,b]);
  assert.equal(merged.length,2);
  assert.equal(merged[0],b);
  assert.equal(app.zoomMerge([a,row(42.2,true)]).length,0);
  app.zoomResolve(merged,pick);
  assert.ok(merged.every(q=>q.usable));
  const rival=row(46,true);
  app.zoomResolve([a,rival],pick);
  assert.ok(!a.usable && !rival.usable);
  rival.evidence.sole=.6;
  app.zoomResolve([a,rival],pick);
  assert.ok(a.usable && !rival.usable);
});

test("movement alone, poor visibility and conflicting kit cannot create coaching",()=>{
  const sample=row(2);
  for(const patch of [{sole:.25},{shirt:60},{pants:84},{reach:.01},{visibility:6}]){
    assert.ok(!app.zoomUsable({...sample,evidence:{...sample.evidence,...patch}},pick));
  }
  assert.ok(!app.zoomUsable({...sample,metrics:null},pick));
  const close=row(4,true);
  close.evidence.scale=.24;
  assert.ok(!app.zoomUsable(close,pick));
  assert.equal(sample.review,undefined);
});

test("the same contact cannot be logged twice from different panels",()=>{
  const tags=[{at:1.25,kind:"winner",side:"player"}];
  assert.ok(app.duplicateContact(tags,1,"winner","player"));
  assert.ok(app.duplicateContact(tags,1.25,"error","player"));
  assert.ok(!app.duplicateContact(tags,2.25,"winner","player"));
  assert.ok(!app.duplicateContact(tags,1.25,"winner","opponent"));
});

test("far close-up landmarks are measured in the original crop",()=>{
  const person=[[{x:.25,y:.75,visibility:.85}]];
  const [points]=app.zoomReproject(person,{x:30,y:50,w:60},{x:10,y:30,w:100});
  assert.equal(points[0].x,.35);
  assert.equal(points[0].y,.65);
  assert.equal(points[0].visibility,.85);
  assert.equal(person[0][0].x,.25);
});

test("a partially hidden kit needs repeated evidence on both thighs and matching top",()=>{
  const shot=row(3,true);
  Object.assign(shot.evidence,{pants:58,paired:7});
  assert.equal(app.zoomUsable(shot,pick),false);
  shot.evidence.paired=8;
  assert.equal(app.zoomUsable(shot,pick),true);
  shot.evidence.shirt=32;
  assert.equal(app.zoomUsable(shot,pick),false);
  shot.evidence.shirt=10;
  shot.far=false;
  assert.equal(app.zoomUsable(shot,pick),false);
  const sample=(n,b)=>Object.fromEntries(Array.from({length:n},(_,i)=>[i,
    {pose:{size:.15},look:{thighs:[[pick.kit.slice(3)],[b]]}}]));
  assert.equal(app.zoomEvidence(sample(9,[255,255,255]),pick).paired,0);
  assert.equal(app.zoomEvidence(sample(9,pick.kit.slice(3)),pick).paired,9);
});

test("isolated small movements cannot corroborate one another or cross a changeover",()=>{
  const a=row(10),b=row(20),other=row(40,true),clear=row(60);
  a.evidence.reach=b.evidence.reach=.07;
  app.zoomResolve([a,b,other],pick);
  assert.ok(!a.usable && !b.usable && other.usable);
  app.zoomResolve([a,b,clear],pick);
  assert.ok(a.usable && b.usable && clear.usable);
  app.zoomResolve([a,b,row(200)],pick);
  assert.ok(!a.usable && !b.usable);
});
