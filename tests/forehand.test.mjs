import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const coach = vm.createContext({});
vm.runInContext(await readFile(new URL("../dist/forehand.js", import.meta.url),"utf8"),coach);

function person() {
  const p=[];
  for(const [i,x,y] of [
    [7,.46,.18],[8,.52,.18],[11,.42,.3],[12,.58,.3],[15,.28,.61],[16,.72,.48],
    [23,.44,.5],[24,.56,.5],[25,.44,.7],[26,.56,.7],[27,.44,.9],[28,.56,.9],
  ]) p[i]={x,y,visibility:1};
  return p;
}
function series() {
  const f={};
  for(let i=-12;i<=3;i++) f[i]={pose:coach.forehandPose([person()],1,"left")};
  return f;
}
test("forehand coach respects handedness, uncertain hand and multiple players",()=>{
  const p=person();
  assert.equal(coach.forehandPose([p],1,"left").wrist.x,.28);
  assert.equal(coach.forehandPose([p],1,"right").wrist.x,.72);
  assert.equal(coach.forehandPose([p],1,"unknown").wrist,null);
  assert.equal(coach.forehandPose([p,person()],1,"right"),null);
  assert.equal(coach.forehandPose([],1,"left"),null);
  p[11].visibility=.2;
  assert.equal(coach.forehandPose([p],1,"right"),null);
});
test("camera translation does not become head drift, missing landmarks stay unscored",()=>{
  const f=series();
  for(const [i,{pose:p}] of Object.entries(f)){
    p.head.x+=Number(i)*.005;
    p.hip.x+=Number(i)*.005;
  }
  const a=coach.forehandSummary(f,1);
  assert.equal(a.head,0); assert.equal(a.knee,180);assert.equal(a.drop,55);
  f[-2].pose.knees[0]=null;
  f[-3].pose.wrist=null;
  const b=coach.forehandSummary(f,1);
  assert.equal(b.drop,null);assert.equal(b.knee,null);assert.equal(b.head,0);
  f[0].pose=null;
  assert.equal(coach.forehandSummary(f,1),null);
});
test("one-frame noise cannot mark a turn and a jump between people rejects the comparison",()=>{
  const f=series();
  f[-9].pose.width=.25;
  assert.equal(coach.forehandSummary(f,1).narrow,null);
  f[-8].pose.width=.23;
  assert.equal(coach.forehandSummary(f,1).narrow,600);
  f[-7].pose.hip.x=.01;
  assert.equal(coach.forehandSummary(f,1),null);
});
test("comparison identifies only supported cues, abstaining across substantial scale changes",()=>{
  const a={scale:.15,narrow:670,drop:35,knee:125,head:15,feet:12};
  for(const [key,change] of Object.entries({
    similar:{},legs:{knee:155},lift:{drop:10},feet:{feet:65},head:{head:50},
    turn:{narrow:400},unclear:{scale:.29},
  })) assert.equal(coach.forehandAdvice(a,{...a,...change},"net"),key);
  assert.equal(coach.forehandAdvice(a,{...a,drop:10},"out"),"different");
  assert.equal(coach.forehandAdvice(a,null,"net"),"unclear");
  assert.equal(coach.forehandAdvice(a,{scale:.15},"net"),"unclear");
});
test("manual event timing supports anticipation and rejects out-of-window events",()=>{
  const p={at:15,reply:13.75};
  assert.equal(coach.forehandMark(p,"move",13.6).move,13.6);
  assert.equal(coach.forehandMark(p,"finish",15.4).finish,15.4);
  for(const [key,at] of [["back",16],["move",NaN],["finish",15],["finish",18],
    ["reply",3],["bounce",13.1],["result",14]]) assert.equal(coach.forehandMark(p,key,at),null);
  assert.deepEqual(p,{at:15,reply:13.75});
});

vm.runInContext(await readFile(new URL("../dist/forehand-scan.js", import.meta.url),"utf8"),coach);

function swing(hand,net=false){
  const frames={},balls={};
  for(let t=-12;t<=3;t++){
    const p=person();
    p[hand==="left"?16:15].x=.50;
    if(t>0)p[hand==="left"?15:16].y-=t*.06;
    frames[t]=[p];
  }
  for(let t=0;t<=25;t++){
    const d=(hand==="left"?-1:1);
    const x=.5+d*(.30-.012*Math.min(17,t));
    const y=net ? .46+.00065*(t-8)**2 : .52-.023*t+.0007*t*t;
    balls[t]=[{x,y,strength:320}];
  }
  return {frames,balls,at:10,netY:.5,aspect:1,power:1};
}
test("impact windows group echoes and skip peaks too close to either edge",()=>{
  const hits=[.1,1.4,1.5,2.8,3.9].map((at,i)=>({at,power:i===2?.9:.5,base:1,top:.4,rise:4}));
  assert.deepEqual([...coach.forehandWindows(hits,4)].map(h=>h.at),[1.47,2.77]);
  assert.equal(coach.forehandWindows([],4).length,0);
});
test("foreground swings need the selected side and evidence, with occlusion and serves rejected",()=>{
  for(const hand of ["left","right"]){
    const row=swing(hand);
    assert.equal(coach.forehandWindow(row,hand).candidate,true);
    assert.equal(coach.forehandWindow(row,hand==="left"?"right":"left").candidate,false);
    assert.equal(coach.forehandWindow(row,"unknown").candidate,false);
    for(const frame of Object.values(row.frames))frame.push(person());
    assert.equal(coach.forehandWindow(row,hand).candidate,false);
  }
  const serve=swing("right");
  serve.frames[0][0][16].y=.11;
  assert.equal(coach.forehandWindow(serve,"right").candidate,false);
  assert.equal(coach.forehandFlight({}),null);
});
test("net requires flight evidence and a stop or ripple, silence alone stays unclear",()=>{
  const miss=swing("right",true);
  const a=coach.forehandWindow(miss,"right");
  assert.equal(a.net,true);
  assert.equal(coach.forehandResults([a])[0].guess,"net");
  delete miss.netY;
  assert.equal(coach.forehandWindow(miss,"right").net,false);
  const b=coach.forehandWindow(swing("right"),"right");
  assert.equal(coach.forehandResults([b])[0].guess,"unknown");
  const next={at:13,shot:true,candidate:false,power:.8};
  assert.equal(coach.forehandResults([b,next])[0].guess,"inside");
  assert.equal(coach.forehandResults([a,next])[0].guess,"unknown");
  const bounce={...b,at:9.4,power:.3};
  const rows=coach.forehandResults([bounce,b,next]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].at,10);
});
test("only sufficiently repeated comparable observations prompt a cue, corrections override estimates",()=>{
  const rows=Array.from({length:10},(_,i)=>({guess:i<5?"inside":"net",metrics:{scale:.16,drop:i<5?32:5}}));
  const groups=()=>coach.forehandGroups(rows);
  assert.equal(groups().cue,undefined);
  assert.equal(coach.forehandGroups(rows,"net",true).active.length,0);
  for(const r of rows)r.review=r.guess;
  assert.equal(coach.forehandGroups(rows,"net",true).cue,"drop");
  for(const r of rows)delete r.review;
  rows[9].metrics.scale=.25;
  assert.equal(groups().cue,undefined);
  rows[9].metrics.scale=.16;
  rows[9].review="exclude";
  assert.equal(groups().active.length,9);
  assert.equal(groups().cue,undefined);
  rows[9].review="inside";
  assert.equal(groups().inside.length,6);
  assert.equal(coach.forehandGroups(rows,"net",true).inside.length,1);
  assert.equal(groups().stats[1].n,0);
  assert.equal(groups().flight.length,0);
});
test("moving color alone cannot turn a static spot or a low flight into a miss",()=>{
  const frame={width:40,height:30,data:new Uint8ClampedArray(40*30*4)};
  const next={...frame,data:frame.data.slice()};
  next.data.set([235,244,10,255],(12*40+20)*4);
  assert.equal(coach.forehandSpots(next,frame).length,1);
  assert.equal(coach.forehandSpots(next,next).length,0);
  assert.equal(coach.forehandTape(next),null);
  const row=swing("right",true);
  for(const [t,[b]] of Object.entries(row.balls))b.x=.8-.012*t;
  assert.equal(coach.forehandWindow(row,"right").net,false);
});

test("a quiet follow-up does not label a forehand in play",()=>{
  const hit=coach.forehandWindow(swing("right"),"right");
  const quiet={shot:true,candidate:false,at:13,power:.27};
  assert.equal(coach.forehandResults([hit,quiet])[0].guess,"unknown");
});

test("large reverse differences remain visible without suggesting a drill",()=>{
  const a={scale:.15,knee:160};
  assert.equal(coach.forehandAdvice(a,{scale:.15,knee:115},"net"),"different");
  assert.equal(coach.forehandAdvice(a,{scale:.15,knee:157},"net"),"similar");
});
test("the highlighted turn frame shows the shoulder difference",()=>{
  const a={},b={};
  for(let j=-12;j<=0;j++){
    a[2*j]={pose:{width:j>=-6?.24:.7}};
    b[2*j]={pose:{width:j>=-3?.24:.7}};
  }
  assert.equal(coach.turnEvidence([a,b],400,200),-12);
  assert.equal(coach.turnEvidence([a,a],400,200),null);
});
test("look past a bounce for the next swing, never score missing footage as a miss",()=>{
  const r={candidate:true,shot:true,at:3,power:1,margin:10};
  const bounce={at:5,shot:true,power:.3,candidate:false};
  const hit={at:6.25,power:.8,candidate:true,shot:false};
  assert.equal(coach.forehandResults([r,bounce,hit])[0].guess,"unknown");
  assert.equal(coach.forehandResults([r,bounce,{...hit,shot:true}])[0].reason,"reply");
  assert.equal(coach.forehandResults([r,bounce])[0].guess,"unknown");
  assert.equal(coach.forehandResults([r,{...hit,at:9}])[0].guess,"unknown");
});
test("calibrated landings withhold close, absent, occluded and conflicting calls",()=>{
  const court={far:{x:.3,y:.4,w:.4,dy:0},near:{x:.2,y:.6,w:.6,dy:0}};
  const land=(x,y)=>coach.strokeLanding({x,y},court);
  assert.equal(land(.5,.36),"long");
  assert.equal(land(.81,.49),"wide");
  assert.equal(land(.5,.48),"in");
  assert.equal(land(.5,.399),null);
  assert.equal(land(.25,.5),null);
  assert.equal(coach.strokeLanding({x:.5,y:.4},null),null);
  const balls={};
  for(let t=12;t<=28;t++)balls[t]=[{t,x:.5,y:.5-Math.abs(t-23)*.011,strength:301}];
  const path={late:[balls[12][0],balls[13][0]]};
  assert.equal(coach.strokeBounce(path,balls,.42).t,23);
  delete balls[22];
  assert.equal(coach.strokeBounce(path,balls,.42),null);
  const r={candidate:true,at:3,power:1,bounce:{x:.81,y:.49}};
  assert.equal(coach.forehandResults([r],court)[0].reason,"wide");
  assert.equal(coach.forehandResults([r,{shot:true,power:.9,at:6}],court)[0].guess,"unknown");
});
test("backhands require ball evidence on the opposite side of the selected hand",()=>{
  for(const hand of ["left","right"]){
    const opposite=hand==="left"?"right":"left";
    const row=swing(opposite);
    for(const [time,people] of Object.entries(row.frames)){
      people[0][hand==="right"?16:15].x=hand==="right"?.31:.69;
      if(+time>0)people[0][hand==="right"?16:15].y-=.06*time;
    }
    const windows=coach.strokeWindows(row,hand);
    assert.equal(windows.forehand.candidate,false);
    assert.equal(windows.backhand.candidate,true);
    assert.equal(coach.strokeWindows(row,opposite).backhand.candidate,false);
    row.balls={};
    assert.equal(coach.strokeWindows(row,hand).backhand.candidate,false);
  }
});
test("do not count an opponent's early impact as the next near-side swing",()=>{
  const a={at:4,shot:true,candidate:true,margin:12,power:1};
  assert.equal(coach.forehandResults([a,{...a,at:6}])[0].guess,"unknown");
  assert.equal(coach.forehandResults([a,{...a,at:7}])[0].guess,"inside");
});

test("a stationary wrist, remote trajectory or missing hitter cannot produce a coaching outcome",()=>{
  for(const hand of ["left","right"]){
    const wrist=hand==="left"?15:16;
    for(const distant of [false,true]){
      const r=swing(hand,true);
      r.aspect=16/9;
      for(const [p] of Object.values(r.frames)){
        if(!distant)p[wrist].y=.48;
        else for(const point of p)if(point)point.x+=hand==="left"?.25:-.25;
      }
      for(const item of Object.values(coach.strokeWindows(r,hand))){
        assert.equal(item.candidate,false);
        assert.equal(item.shot,false);
      }
    }
    const a={at:7,shot:true,candidate:true,power:1,margin:12};
    const empty=coach.strokeWindows({...swing(hand),frames:{}},hand);
    for(const q of Object.values(empty))
      assert.equal(coach.forehandResults([a,{...q,outgoing:true}])[0].guess,"unknown");
  }
});

vm.runInContext(await readFile(new URL("../dist/net-review.js",import.meta.url),"utf8"),coach);

test("tape selection rejects bad ordering, tiny regions and incomplete inputs",()=>{
  assert.equal(coach.netGeometry({x:.8,y:.45},{x:.2,y:.45}),null);
  assert.equal(coach.netGeometry({x:.2,y:.45},{x:.21,y:.45}),null);
  assert.equal(coach.netGeometry({x:.2,y:.45}),null);
  assert.equal(coach.netGeometry({x:.2,y:.45},{x:.8,y:.67}),null);
  assert.equal(coach.netGeometry({x:.2,y:.45},{x:.8,y:.45}).width,756);
});

test("tape motion rejects still scenes and global camera shifts, retaining one short ripple",()=>{
  function frame(left,right){
    const line=new Uint8Array(54*64).fill(40);
    for(let x=0;x<54;x++)for(let y=30;y<=33;y++)
      line[(y+(x<27?left:right))*54+x]=210;
    return line;
  }
  function run(l,r){
    const block=Array.from({length:60},(_,j)=>({at:j/30,line:j===34||j===35?frame(l,r):frame(0,0)}));
    return coach.netEvents(coach.netSignals(block));
  }
  assert.equal(run(0,0).length,0);
  assert.equal(run(1,1).length,0);
  assert.equal(run(-1,0).length,1);
  assert.equal(coach.netEvents([{at:1,score:3}]).length,0);
  assert.equal(coach.netEvents(Array.from({length:75},(_,i)=>({at:i/30,score:6}))).length,0);
  assert.equal(coach.netSignals(Array.from({length:30},()=>({line:new Uint8Array(54*64)}))).length,0);
});

test("end and hand change the wrist side, crowded courts and ambiguous swings abstain",()=>{
  const view={x:0,y:0,w:640,h:720,far:false},net={top:288};
  const pose=(hand,v)=>coach.netPose([person()],v,net,hand);
  assert.ok(pose("right",view).dx>0);
  assert.ok(pose("left",view).dx>0);
  assert.ok(pose("right",{...view,far:true,y:-52}).dx<0);
  assert.equal(coach.netPose([person(),person()],view,net,"right"),null);
  const sample=[1,.5,-.4].map((dx,j)=>({px:57,py:35,h:50,at:3+j/10,dx,dy:j*.48}));
  const swing=coach.netSwing(sample,false);
  assert.equal(swing.stroke,"forehand");
  assert.equal(coach.netSwing(sample.map(p=>({...p,dx:-p.dx})),true).stroke,"backhand");
  assert.equal(coach.netSwing(sample.map(p=>({...p,dx:1})),false),null);
  assert.equal(coach.netPick(swing,swing),null);
});

test("combine flight and tape leads once, disallow a conflict, never coach a guess",()=>{
  const event={at:2,netAt:2.6,score:7},shot={at:2,guess:"net",stroke:"forehand"};
  const combined=coach.netQueue([event],[shot]);
  assert.equal(combined.length,1);
  assert.equal(combined[0].flight,true);
  assert.equal(coach.netLesson(combined,"forehand",false),"");
  assert.equal(coach.netQueue([], [{...shot,review:"exclude"}]).length,0);
  const conflict=coach.netQueue([{...event,stroke:"backhand",far:true}],[shot])[0];
  assert.equal(conflict.stroke,undefined);
  assert.equal(conflict.conflict,true);
  coach.txt=(ja,en)=>en;
  const rows=[{review:{stroke:"forehand",far:false}},{review:{skip:true}}];
  assert.equal(coach.netLesson(rows,"forehand",true),"");
  assert.match(coach.netLesson(rows,"forehand",false),/10 forehands/);
});
test("paired flight feedback requires both observed heights and reports either direction",()=>{
  coach.txt=(ja,en)=>en;
  assert.equal(coach.netFlightComparison(null,{margin:4}),"");
  assert.equal(coach.netFlightComparison({margin:5},{margin:4}),"");
  assert.match(coach.netFlightComparison({margin:11},{margin:4}),/lower/);
  assert.match(coach.netFlightComparison({margin:4},{margin:11}),/higher/);
});
test("reply matching prefers the same apparent player size then respects explicit corrections",()=>{
  const rows=[{at:4,guess:"net",metrics:{scale:.15}},
    {at:7,guess:"inside",metrics:{scale:.28}},
    {at:12,guess:"inside",metrics:{scale:.14}}];
  assert.equal(coach.strokeReply(rows,4).at,12);
  rows[2].review="exclude";
  assert.equal(coach.strokeReply(rows,4).at,7);
  rows[1].review="net";
  assert.equal(coach.strokeReply(rows,4),undefined);
});
test("moving crops separate ends and ignore a still scene",()=>{
  const net={left:300,top:288,width:648};
  const a=new Uint8Array(1280*720*4),b=a.slice();
  assert.equal(coach.netFocus(a,b,net,false),null);
  for(let y=280;y<328;y++)for(let x=580;x<620;x++)b[(1280*y+x)*4+1]=200;
  const view=coach.netFocus(a,b,net,true);
  assert.ok(view.far && view.x<580 && view.x+view.w>620);
  assert.equal(coach.netFocus(a,b,net,false),null);
});
test("repeated flight observations keep ties and exclude reused or unreviewed pairs and other ends",()=>{
  coach.txt=(ja,en)=>en;
  const shots=[12,5,11,4,6,5,2].map(margin=>({margin}));
  const pair=(at,replyAt,far=false,stroke="forehand")=>({review:{at,replyAt,far,stroke}});
  const rows=[pair(1,0),pair(3,0),pair(3,2,true),pair(3,2,false,"backhand"),{},pair(3,9)];
  const report=()=>coach.netTrend(rows,"forehand",i=>shots[i]);
  assert.equal(report(),"");
  rows.push(pair(3,2),pair(5,4));
  assert.match(report(),/2\/3.*higher/);
  rows.pop();
  rows.pop();
  assert.equal(report(),"");
});
