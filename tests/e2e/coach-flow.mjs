import { fixture, click, visible, layout } from "./helpers.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

export async function runCoachFlow(options) {
  const { page, go, check } = fixture(options);
  const p = await page(crypto.randomUUID());
  const posts = [];
  p.on("request", r => {
    if (r.method() === "POST" && r.url().includes("/api/videos")) posts.push(r.url());
  });
  await go(p, "video", "[data-a=upload]");
  await p.locator("[data-a=upload]").first().click();
  await p.locator("#uploadform input[type=file]").setInputFiles(
    fileURLToPath(new URL("../../dist/assets/sample.webm", import.meta.url)));
  const initial=options.lang==="ja"?"right":"left", other=initial==="right"?"left":"right";
  await p.selectOption("#uploadform [name=racketHand]",initial);
  await click(p,"#uploadform .coach-form summary");
  await p.selectOption("#uploadform [name=coachMode]","match");
  const prompt=options.lang==="ja"?"黒いシャツ。バックのミス":"Black shirt. Improve my backhands.";
  await p.fill("#uploadform [name=coachQuestion]",prompt+" PRIVATE-PROMPT");
  await click(p,"#uploadform button.primary");
  await visible(p,".video-coach");
  await p.waitForFunction(()=>document.querySelector(".rally-format")?.disabled===false && document.querySelector("#own-player").readyState>=2);
  assert.equal(await p.inputValue(".fh-stroke"),"backhand");
  assert.equal(await p.evaluate(()=>JSON.stringify(localStorage).includes("PRIVATE-PROMPT")),false);
  const act=k=>click(p,'[data-coach="'+k+'"]');
  await act("rallies");
  await p.selectOption(".rally-hand",other);
  assert.equal(await p.inputValue(".fh-hand"),other);
  await click(p,"[data-mode=forehand]");
  await p.selectOption(".fh-hand",initial);
  assert.equal(await p.inputValue(".rally-hand"),initial);
  const pause=async at=>{
    await p.locator("#own-player").evaluate((v,t)=>{v.pause();v.currentTime=t},at);
    await p.waitForFunction(()=>!document.querySelector("#own-player").seeking);
  };
  const save=async (at,kind)=>{
    await pause(at);
    await click(p,".coach-log summary");
    await act("save-"+kind);
  };
  const count=k=>p.innerText('[data-coach="pick-'+k+'"]');
  await save(1.25,"winner");
  assert.equal(await count("backhand-winners"),"1");
  assert.equal(await count("forehand-winners"),"—");
  await act("stats");
  await p.selectOption("#manual-stroke","backhand");
  await click(p,"[data-studio=tag][data-value=winner]");
  assert.equal(await p.evaluate(()=>reviewSession.record.tags.length),1);
  await click(p,"[data-mode=forehand]");
  await p.check(".coach-complete");
  assert.equal(await count("forehand-winners"),"0");
  await save(3.5,"error");
  assert.equal(await count("forehand-winners"),"—");
  await act("pick-backhand-winners");
  await act("replay");
  assert.ok(Math.abs(await p.locator("#own-player").evaluate(v=>v.currentTime)-1.25)<.04);
  await act("compare");
  await visible(p,".fh-pair");
  assert.equal(await p.locator(".fh-pair canvas").count(),2);
  await layout(p,options.lang);
  await act("undo-tag");
  assert.equal(await p.locator(".fh-pair").count(),0);
  assert.equal(await count("backhand-errors"),"—");
  const change=async mode=>{
    await click(p,".video-coach .coach-form summary");
    await p.selectOption(".video-coach [name=coachMode]",mode);
    await click(p,".coach-form button[type=submit]");
  };
  await change("rally");
  assert.equal(await p.locator("[data-coach=serve],.coach-table [data-coach$=winners]").count(),0);
  await change("serve");
  await pause(2.2);
  await act("in");
  await pause(3.6);
  await act("miss");
  await act("compare");
  await visible(p,".fh-pair");
  assert.equal(await p.locator("[data-fh^=phase]").count(),3);
  await layout(p,options.lang);
  await change("match");
  assert.equal(await p.evaluate(()=>reviewSession.record.tags.length),1);
  await p.reload();
  await p.waitForSelector(".video-coach,#reattach-recording");
  if(await p.locator("#reattach-recording").count())await p.locator("#reattach-recording").setInputFiles(fileURLToPath(new URL("../../dist/assets/sample.webm",import.meta.url)));
  await visible(p,".video-coach");
  assert.equal(await p.inputValue(".fh-hand"),initial);
  assert.equal(await count("backhand-winners"),"1");
  // Simulate landmarks and seeking for a batch of reviewed contacts.
  // Keep real UI, sampling schedule, grouping and result gating.
  await p.evaluate(()=>{
    const s=reviewSession;
    s.record.tags=Array.from({length:10},(_,i)=>({
      kind:i<5?"winner":"error",side:"player",stroke:"forehand",at:i+1
    }));
    window.getPoseModel=async()=>({detect:()=>({landmarks:[]})});
    window.originalDecoder=window.usingMatchDecoder;
    window.usingMatchDecoder=async(_,signal,work)=>{
      const video={videoWidth:720,videoHeight:480,duration:15};
      await work(video,async t=>{video.currentTime=t;window.lastSample=t});
    };
    window.forehandSummary=()=>({scale:.25,head:window.lastSample<6?7:35});
    drawStats(s);
  });
  await act("pick-forehand-errors");
  await click(p,".coach-body details:has(.coach-all-near) summary");
  await p.check(".coach-all-near");
  await act("measure");
  await p.waitForFunction(()=>document.querySelector(".coach-report").textContent.includes("10 / 10"));
  assert.match(await p.innerText(".coach-body"),/5 \/ 5/);
  await change("rally");
  assert.doesNotMatch(await p.innerText(".coach-body"),/5 \/ 5/);
  await click(p,"[data-mode=rallies]");
  await p.locator(".rally-settings").evaluate(el=>{el.open=true});
  await p.selectOption(".rally-format","doubles");
  await click(p,"[data-mode=forehand]");
  await p.evaluate(()=>{window.usingMatchDecoder=window.originalDecoder;window.getPoseModel=()=>{window.usedModel=true;throw Error("unexpected")}});
  await pause(1.25);
  await click(p,"[data-fh=inside]");
  await pause(3.5);
  await click(p,"[data-fh=net]");
  await click(p,"[data-fh=compare]");
  await visible(p,".fh-pair");
  assert.equal(await p.evaluate(()=>!!window.usedModel),false);
  assert.equal(await p.locator(".fh-note").count(),0);
  assert.deepEqual(posts,[]);
  check();
}
