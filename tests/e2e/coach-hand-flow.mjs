import {fixture,click,visible,layout} from "./helpers.mjs";
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
export async function runCoachHandFlow(options){
 const {page,go,check}=fixture(options),p=await page(crypto.randomUUID()), lang=options.lang;
 const posted=[];
 p.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/api/videos'))posted.push(r.url().split('/').pop().split('?')[0])});
 const initial=lang==='en'?'right':'left',corrected=lang==='en'?'left':'right';
 await go(p,'video','[data-a=upload]');
 await p.locator('[data-a=upload]').first().click();
 await p.locator('#uploadform input[type=file]').setInputFiles(fileURLToPath(new URL('../../dist/assets/sample.webm',import.meta.url)));
 await p.selectOption('#uploadform [name=racketHand]',initial);
 await click(p,'#uploadform button.primary');
 await visible(p,'[data-rally=short]');
 await p.waitForFunction(()=>!document.querySelector(".rally-format").disabled&&document.querySelector('#own-player').readyState>=2);
 await click(p,'[data-mode=forehand]');
 await click(p,'.fh-scan details:has([data-net=frame]) > summary');
 await click(p,'[data-net=setup]');
 await visible(p,'.rally-hand');
 await p.selectOption('.rally-hand',corrected);
 await click(p,"[data-rally=court]");
 const canvas=p.locator(".court-guide canvas"),b=await canvas.boundingBox();
 for(const [x,y] of [[.33,.2],[.67,.2],[.05,.95],[.95,.95]])await canvas.click({position:{x:b.width*x,y:b.height*y}});
 await click(p,".court-adjust summary");
 await p.selectOption(".court-adjust select","1");
 await p.waitForFunction(()=>document.querySelector(".court-adjust img")?.naturalWidth===320);
 const before=await canvas.evaluate(el=>el.toDataURL());
 await click(p,"[data-nudge='2']");
 assert.notEqual(await canvas.evaluate(el=>el.toDataURL()),before);
 await click(p,"[data-rally=undo]");
 assert.equal(await canvas.evaluate(el=>el.toDataURL()),before);
 await layout(p,lang);
 await click(p,"[data-rally=apply]");
 await p.evaluate(()=>{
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

   window.getMatchModels=async()=>({});
   window.playerReader=()=>()=>[{kit:[32,33,34,44,45,46],shoe:.05,end:'near',size:.18,x:.5,y:.8}];
   window.scanNetTape=async()=>[{netAt:2,at:1.4,score:8}];
   window.trackNetPlayer=async(file,events,geo,hand,guide)=>{window.seenHand=hand;trackDecisions(events,[swing(false,.55,{hue:-1})],guide,hand,geo)};
 });
 await click(p,'[data-rally=pick]');
 await click(p,'[data-rally=person-0]');
 await click(p,'[data-mode=forehand]');
 await click(p,'[data-net=frame]');
 const line=p.locator('#forehand-box details:has([data-net=frame]) canvas');const rect=await line.boundingBox();for (const x of [.2,.8])await line.click({position:{x:Math.floor(rect.width*x),y:Math.floor(rect.height/2)}});
 await p.evaluate(()=>{
   window.zoomScan=async()=>{
     const track={x:500,y:440,h:130,far:false,path:[{i:0,x:500,y:440}]};
     const metrics={head:18,scale:.2};
     const evidence={sole:.04,shoe:.02,shirt:5,pants:3,visibility:16,reach:.4,scale:.18};
     return {sound:4,tape:2,model:true,rows:[
       {at:1.4,track,run:{...track,path:[{i:-36,x:450,y:440},{i:0,x:500,y:440},{i:42,x:590,y:430}]},far:false,stroke:"backhand",metrics,evidence},
       {at:3.4,track:{...track,far:true},far:true,stroke:"forehand",metrics:null,evidence}
     ]};
   };
 });
 await click(p,'[data-net=zoom]');
 await visible(p,'.zoom-results canvas');
 await visible(p,'.zoom-results dl');
 await click(p,'[data-zoom=follow]');
 await p.waitForFunction(()=>!reviewSession.player.paused && reviewSession.player.currentTime<1.4);
 await p.waitForFunction(()=>reviewSession.player.paused && reviewSession.player.currentTime>=2.7);
 assert.ok(await p.evaluate(()=>reviewSession.player.currentTime<3.4));
 await p.selectOption('.zoom-filter','far');
 assert.equal(await p.locator('[data-zoom=follow]').count(),0);
 assert.equal(await p.locator('.zoom-results dl').count(),0);
 await click(p,'[data-zoom=hit]');
 await p.waitForFunction(()=>Math.abs(reviewSession.player.currentTime-3.4)<.05);
 await layout(p,lang);
 await p.selectOption('.zoom-filter','body');
 assert.equal(await p.evaluate(()=>reviewSession.record.tags.length),0);
 await click(p,'[data-net=start]');
 await visible(p,'.net-choice');
 await p.selectOption('.net-filter','likely');
 await layout(p,lang);
 const seen=await p.evaluate(()=>window.seenHand);

 await p.waitForFunction(()=>!document.querySelector('#own-player').seeking);await click(p,'[data-net=near-backhand]');await visible(p,'.net-tip');await click(p,'[data-net=undo]');
 assert.equal(await p.locator('details:has([data-net=frame]) > [role=status]').innerText(),"");
 await click(p,'[data-net=near-backhand]');
 p.removeAllListeners('dialog');
 p.once('dialog',d=>d.dismiss());
 await p.selectOption('.fh-hand',initial);
 assert.equal(await p.inputValue('.fh-hand'),corrected);
 assert.equal(await p.inputValue('.rally-hand'),corrected);
 await visible(p,'.net-tip');
 p.once('dialog',d=>d.accept());
 await p.selectOption('.fh-hand',initial);
 assert.equal(await p.locator('.net-tip,.net-choice,.zoom-pick').count(),0);
 assert.equal(await p.inputValue('.rally-hand'),initial);
 await p.selectOption('.fh-hand',corrected);
 await p.reload();
 await p.waitForSelector("[data-mode=forehand],#reattach-recording");
 if(await p.locator("#reattach-recording").count())await p.locator("#reattach-recording").setInputFiles(fileURLToPath(new URL("../../dist/assets/sample.webm",import.meta.url)));
 await click(p,"[data-mode=forehand]");
 assert.equal(await p.inputValue(".fh-hand"),corrected);
 assert.deepEqual(posted,[]);check();assert.equal(seen,corrected);
}
