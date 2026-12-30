import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const c=vm.createContext({txt:(ja,en)=>en,document:{addEventListener(){}}});
for(const file of ["forehand-scan","coach-court","video-coach"]){
  vm.runInContext(await readFile(new URL("../dist/"+file+".js",import.meta.url),"utf8"),c);
}

test("Interpret bilingual focus without keeping prompt text or guessing from shorts",()=>{
  const fd=new FormData();
  fd.set("coachQuestion","I’m in a black T-shirt, blue shoes. Check my backhands. SECRET");
  const prefs=c.coachPreferences(fd);
  assert.equal(prefs.color,"black");
  assert.equal(prefs.focus,"backhand");
  assert.ok(!JSON.stringify(prefs).includes("SECRET"));
  assert.equal(c.coachIntent("blue shorts").color,"");
  assert.equal(c.coachIntent("サーブなし。フォアの強みは？").mode,"rally");
  assert.equal(c.coachIntent("バックの強みは？").positive,true);
  assert.equal(c.coachIntent("where am I doing well?").focus,"strength");
  assert.equal(c.coachIntent("double faults").focus,"serve");
  assert.notEqual(c.coachIntent("serve","rally").focus,"serve");
  assert.equal(c.coachIntent("ラリーだけでバックを改善").focus,"backhand");
});

test("Shirt hints require exactly one match",()=>{
  const a={kit:[20,24,32,220,220,220]}, b={kit:[56,100,178]};
  assert.equal(c.coachCandidate([a,b],"black"),0);
  assert.equal(c.coachCandidate([a,b],"blue"),1);
  assert.equal(c.coachCandidate([a,b,a],"black"),null);
  assert.equal(c.coachCandidate([{},b],"black"),null);
});

test("Separate winners, forced and unforced errors, leads and reviewed net balls",()=>{
  const tags=[
    {kind:"winner",at:1,stroke:"backhand",side:"opponent"},
    {kind:"winner",at:2,stroke:"forehand",side:"player"},
    {kind:"error",at:3,stroke:"backhand",side:"player"},
    {kind:"forced",at:4,stroke:"backhand",side:"player"},
    {kind:"fault",at:5,side:"player"},{kind:"serve",at:6,side:"player"}
  ];
  const net=[{stroke:"backhand",likelyMine:true,at:7},{review:{skip:true}},
    {review:{stroke:"forehand",at:8}}];
  const batch={forehand:[{review:"net",at:8.1},{guess:"inside",at:10}]};
  const {strokes:[fh,bh],faults}=c.coachFacts({tags},net,batch,"match");
  assert.equal(fh.winners.length,1);
  assert.equal(fh.misses.length,1);
  assert.equal(fh.inside.length,0);
  assert.equal(bh.winners.length,0);
  assert.equal(bh.misses.length,0);
  assert.equal(bh.errors.length,1);
  assert.equal(bh.forced.length,1);
  assert.equal(bh.leads.length,1);
  assert.equal(faults.length,1);
  for(const mode of ["rally","serve"])assert.equal(c.coachFacts({tags},net,batch,mode).faults.length,0);
});

test("No movement cue until enough distinct confirmed and comparable shots",()=>{
  const [row]=c.coachFacts({tags:[]},[],{},"match").strokes;
  const measured=new Map();
  for(let i=0;i<5;i++){
    const win={at:2*i},error={at:2*i+1};
    row.winners.push(win);row.errors.push(error);
    measured.set(win,{scale:.23,narrow:600});
    assert.equal(c.coachPattern(row,measured).cue,undefined);
    measured.set(error,{scale:.23,narrow:250});
  }
  const pattern=c.coachPattern(row,measured);
  assert.equal(pattern.cue,"narrow");
  assert.match(c.coachCue(pattern,"winners / errors"),/5 \/ 5/);
  row.errors.push({...row.errors[0]});
  assert.equal(c.coachPattern(row,measured).cue,undefined);
  row.errors.pop();
  measured.set(row.errors[0],{scale:.1,narrow:250});
  assert.equal(c.coachPattern(row,measured).cue,undefined);
});

test("Line preview abstains on blank images and follows four clear painted lines",()=>{
  const width=500,height=300,data=new Uint8ClampedArray(width*height*4);
  const marks={far:{x:.25,y:.21,w:.5,dy:0},near:{x:.1,y:.81,w:.8,dy:0}};
  c.rallyCourt=points=>points;
  assert.equal(c.coachCourtLines({width,height,data},marks),null);
  for(const [ax,ay,bx,by] of [[125,60,375,60],[50,240,450,240],[125,60,50,240],[375,60,450,240]]){
    for(let i=0;i<=500;i++){
      const x=Math.round(ax+(bx-ax)*i/500),y=Math.round(ay+(by-ay)*i/500);
      data.fill(245,4*(y*width+x),4*(y*width+x+1));
    }
  }
  const fit=c.coachCourtLines({width,height,data},marks);
  assert.ok(fit && Math.abs(fit[0].y-.2)<.005 && Math.abs(fit[3].y-.8)<.005);
});

test("A completed example scorecard preserves actual totals and excludes the other player",()=>{
  const tags=[];
  for(const [stroke,kind,count] of [["forehand","winner",12],["forehand","error",8],["backhand","error",3]]){
    for(let i=0;i<count;i++)tags.push({stroke,kind,at:tags.length*5,side:"player"});
  }
  tags.push({stroke:"backhand",kind:"winner",side:"opponent",at:120});
  const [a,b]=c.coachFacts({tags},[],{},"match").strokes;
  assert.deepEqual([a.winners.length,b.winners.length,a.errors.length,b.errors.length],[12,0,8,3]);
  assert.equal(c.coachPattern(a,new Map()).cue,undefined);
  assert.equal(a.misses.length+b.misses.length,0);
});
