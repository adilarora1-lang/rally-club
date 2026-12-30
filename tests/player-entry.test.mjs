import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function browser(search = "") {
  const roots = new Map();
  const document = {
    addEventListener() {},
    querySelector: id => roots.get(id) || null,
  };
  roots.set("#dialog", {addEventListener() {}});
  const context = vm.createContext({
    URLSearchParams, URL, location: {search, hash: ""}, document,
    localStorage: {getItem() {}, setItem() {}},
    window: {addEventListener() {}},
  });
  const run = source => vm.runInContext(source, context);
  const read = name => readFileSync(new URL("../dist/" + name + ".js", import.meta.url), "utf8");
  for (const name of ["sessions", "live", "recordings", "video-coach", "studio", "levels", "courts", "areas"]) run(read(name));
  // Stop before initial navigation and the account request.
  run(read("app").split("const sharedOuting =")[0]);
  return {run, roots, context};
}

for (const [search, labels] of [
  ["", ["参加できる募集を探す", "参加者を募集する", "動画で振り返る"]],
  ["?lang=en", ["Find a game", "Organise a game", "Analyse my game"]],
]) {
  test("Three player actions, real listings and separate demos " + (search || "default"), () => {
    const {run} = browser(search);
    const hero = run("homeHero()");
    for (const label of labels) assert.ok(hero.includes(label));
    assert.match(hero, /href="#play".*?data-a="postoptions".*?href="#video"/s);
    assert.equal(run("nav(true)").match(/<a /g).length, 5);
    assert.match(run("gameShelf()"), /id="public-games"[^>]*data-mode="preview"/);
    assert.doesNotMatch(run("gameShelf()"), /data-a="game"|demoTag/);
    assert.match(run("play()"), /id="public-games".*?href="#players".*?<details class="sampleGames".*?data-a="game"/s);
    assert.doesNotMatch(run("finderContent().search"), /data-a="game"|demoTag/);
    assert.match(run("videoHub()"), /data-a="upload".*?class="matchFormats".*?class="recordGuide".*?data-a="practice"/s);
  });
}

test("The preview follows the session demo without creating any booking", () => {
  const {run, roots} = browser();
  roots.set("#demo-status", {focus() {}});
  run("render = () => {}");
  for (const [action, state] of [
    ["join", "waiting"], ["release", "offered"], ["leave", "open"],
    ["join", "confirmed"], ["restart", "full"], ["join", "waiting"],
    ["release", "offered"], ["accept", "confirmed"],
  ]) {
    assert.ok(run("waitlistPreview()").includes('data-session-action="' + action + '"'));
    run('changeDemoBooking("' + action + '")');
    assert.equal(run("demoBooking"), state);
    assert.equal(run("state.joined"), undefined);
  }
});

test("Sample point buttons seek the existing recording without changing a match", () => {
  const {run, roots} = browser("?lang=en");
  const player = {play: async () => {}};
  roots.set(".exampleReplay video", player);
  roots.set(".exampleReplay [role=status]", {});
  for (const [index, seconds] of [[2,17], [1,12], [0,0]]) {
    run("playExamplePoint(" + index + ")");
    assert.equal(player.currentTime, seconds);
    assert.equal(run("matchTime"), 0);
  }
});

test("Unified listing refresh retains the availability draft and avoids a duplicate spare list",async()=>{
  const {run,roots,context} = browser();
  for (const id of ["#finder-search", "#finder-demos", "#player-discovery"])
    roots.set(id,{isConnected:true});
  let calls=0;
  context.mountPlayerDiscovery=async root=>{calls++;root.innerHTML="draft";};
  run("mountFinderExtras()");
  await new Promise(resolve=>setImmediate(resolve));
  const refreshed=[];
  context.loadPublicGames=()=>refreshed.push(run("gameFilters.format"));
  run('gameFilters = {format:"doubles"}; updateFinder()');
  assert.deepEqual(refreshed, ["doubles"]);
  assert.equal(calls,1);
  assert.equal(roots.get("#player-discovery").innerHTML,"draft");
  assert.match(roots.get("#finder-search").innerHTML,/value="doubles" selected/);
  assert.doesNotMatch(run("play()"),/id="spare-places"/);
  assert.match(roots.get("#finder-demos").innerHTML,/data-a="game"/);
});

test("Match setup distinguishes singles and doubles and keeps practice separate", () => {
  const {run, roots} = browser("?lang=en");
  const modal = {};
  roots.set("#modal", modal);
  roots.set("#dialog", {setAttribute() {}, showModal() {}});
  run("studioUpload(false)");
  assert.match(modal.innerHTML, /name="matchFormat".*?value="singles" selected.*?value="doubles"/s);
  assert.match(modal.innerHTML, /name="courtView".*?name="startEnd".*?name="racketHand"/s);
  run("studioUpload(true)");
  assert.doesNotMatch(modal.innerHTML, /matchFormat|courtView|startEnd|racketHand/);
});

test("every venue, area and station can be selected by either full name",()=>{
  const {run}=browser();
  run('finderSuggestions("有明")');
  assert.equal(run('finderLocations.filter(o=>o.kind==="venue").length'),run("tokyoCourts.length"));
  assert.equal(run('finderLocations.every(place=>[place.ja,place.en].every(label=>finderSuggestions(label).includes(place)))'),true);
});

test("area suggestions and sample court search share the Tokyo alias list across languages",()=>{
  for (const search of ["","?lang=en"]) {
    const {run} = browser(search);
    assert.equal(run("new Set(tokyoAreas.map(([ja])=>areaKeys(ja)[0])).size"),run("tokyoAreas.length"));
    assert.equal(run("tokyoAreas.every(([ja,...others])=>others.every(alias=>areaKeys(alias)===areaKeys(ja)))"),true);
    assert.equal(run("seeds.every(([,en,ja])=>areaKeys(en)===areaKeys(ja))"),true);
    assert.equal(run("tokyoCourts.every(([ja,en])=>areaKeys(en)===areaKeys(ja))"),true);
    const suggestions = run("finderContent().search");
    assert.ok(suggestions.includes('id="finder-areas"'));
    assert.ok(suggestions.includes(search ? 'Venue, area or nearest station' : '会場・エリア・最寄り駅'));
    assert.equal(run('finderSuggestions("ようが").some(o=>o.ja==="用賀駅" && o.en==="Yoga Station")'),true);
    for (const query of ["有明","ＡＲＩＡＫＥ"]) {
      const places=run('finderSuggestions("'+query+'")');
      for (const kind of ["venue","area","station"]) assert.ok(places.some(o=>o.kind===kind),query+" "+kind);
    }
    assert.equal(run('finderSuggestions("Kōtō").some(o=>o.ja==="江東区")'),true);
    assert.equal(run('finderSuggestions("江東区")[0].en'),"Koto Ward");
    assert.equal(run('finderSuggestions("shinjuku").some(o=>o.en==="Shinjuku Station")'),true);
    run('gameFilters = {area:"Ｙōｇａ Station"}');
    assert.match(run("finderContent().demos"),/用賀|Yoga/);
  }
});

// Exercise the actual host payload and validation functions without posting an invitation.
function hostCase(search="?lang=en") {
  const {context,run}=browser(search);
  const slot={court:"",hour:"09:00",duration:"60",capacity:"4",reserved:"2",
    reserveSelf:true,level:"",format:"doubles",fee:"500"};
  const values={title:"",venue:"",station:"Yoga",date:"2099-01-01",hostName:"Host",
    visibility:"unlisted",waitlist:true,courtStatus:"pending",meeting:""};
  const make=(slots=[slot])=>context.hostPayload(values,slots);
  return {context,run,slot,values,make};
}

test("Tokyo court defaults are future times before, at and after 09:00",()=>{
  const {context}=hostCase();
  for (const time of ["08:59","09:00","14:00","23:59"]) {
    const now=Date.parse("2026-12-31T"+time+":00+09:00");
    const {date,hour}=context.hostDefaults(now);
    assert.ok(Date.parse(date+"T"+hour+":00+09:00")>now);
    assert.equal(date,time==="08:59" ? "2026-12-31" : "2027-01-01");
    assert.equal(hour,"09:00");
  }
});

test("New invitation uses a typed station when the court is pending and counts pre-filled friends only once",()=>{
  for (const search of ["","?lang=en"]) {
    const {context,slot,make,values}=hostCase(search);
    const invitation=make();
    assert.equal(invitation.venue,"Yoga");
    assert.ok(invitation.title.includes("Yoga"));
    assert.equal(invitation.slots[0].court,"TBD");
    assert.equal(invitation.slots[0].reserved,2);
    assert.equal(invitation.visibility,"unlisted");
    assert.equal(invitation.waitlist,true);
    assert.match(context.hostCount(invitation.slots[0]),search ? /1 more needed.*¥500/ : /あと1人.*¥500/);
    values.visibility="public";
    values.waitlist=false;
    slot.reserveSelf=false;
    assert.equal(make().visibility,"public");
    assert.equal(make().waitlist,false);
    assert.match(context.hostCount(make().slots[0]),search ? /2 more needed/ : /あと2人/);
    slot.reserved="4";
    assert.equal(context.hostProblem(make())[0],"reserved");
  }
});

test("Same-court and host overlaps focus the offending field, adjacent slots are allowed",()=>{
  const {context,slot,make}=hostCase();
  const first={...slot,court:"A"};
  const second={...slot,court:"a"};
  const problem=()=>context.hostProblem(make([first,second]));
  assert.equal(problem()[0],"court");
  assert.equal(problem()[2],1);
  second.court="B";
  assert.equal(problem()[0],"reserveSelf");
  second.reserveSelf=false;
  assert.equal(problem(),undefined);
  second.reserveSelf=true;
  second.hour="10:00";
  assert.equal(problem(),undefined);
  assert.equal(context.hostProblem(make(),Date.parse("2099-01-01T09:00:00+09:00"))[0],"hour");
});

test("Host drafts clear across guest and account changes and stay out of local storage",()=>{
  const {context}=hostCase();
  const stored=new Map();
  context.sessionStorage={getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)};
  for (const [owner,next] of [["guest","A"],["A","B"],["B","guest"]]) {
    context.writeHostDraft({owner,key:"invite",values:{title:"test draft"}});
    context.writeHostDraft({owner,key:"team-invite",values:{title:"team"}},"example-team");
    assert.equal(stored.size,2);
    context.checkHostIdentity({signedIn:owner!=="guest",library:owner});
    assert.equal(context.readHostDraft().key,"invite");
    assert.equal(context.readHostDraft("example-team").key,"team-invite");
    context.checkHostIdentity({signedIn:next!=="guest",library:next});
    assert.equal(stored.size,0);
    assert.equal(context.readHostDraft(),null);
  }
});

test("Public session has one invitation and no one-place publishing controls",()=>{
  const {context}=hostCase();
  context.location.origin="https://club.test";
  context.location.pathname="/";
  const slot={id:0,court:"A",start:1,end:3600001,hour:"09:00",capacity:4,format:"doubles",
    open:1,waiting:0,roster:[],fee:0};
  const s={id:"one",host:true,visibility:"public",slots:[slot],booked:true};
  assert.equal(context.sessionInviteURL(s),"https://club.test/#session/one");
  const href=context.calendarLink({...s,title:"Game",session:true,starts:slot.start,end:slot.end});
  assert.ok(new URL(href).searchParams.get("details").includes(context.sessionInviteURL(s)));
  assert.doesNotMatch(context.sessionSlotCard(s,slot),/data-session-action="publish"/);
  s.visibility="unlisted";
  assert.equal(context.sessionInviteURL(s),"https://club.test/?outing=one");
  assert.match(context.sessionSlotCard(s,slot),/data-session-action="publish"/);
});

test("A full court offers a queue or alternatives and only confirmed bookings have a calendar",()=>{
  const {context}=hostCase();
  context.location.origin="https://club.test";
  const slot={id:0,court:"A",start:1,end:3600001,hour:"09:00",capacity:4,fee:0,open:0,waiting:0};
  const s={id:"one",title:"Session",date:"1970-01-01",slots:[slot],waitlist:false};
  const card=()=>context.sessionSlotCard(s,slot);
  assert.match(card(),/href="#play"/);
  assert.doesNotMatch(card(),/data-session-action="join"|calendar.google/);
  s.waitlist=true;
  assert.match(card(),/Join waitlist/);
  slot.mine="waiting";slot.position=2;
  assert.match(card(),/Waitlisted #2/);
  slot.mine="offered";slot.offerUntil=60000;
  assert.match(card(),/Respond by.*JST/);
  assert.doesNotMatch(card(),/calendar.google/);
  slot.mine="confirmed";delete slot.offerUntil;
  assert.match(card(),/calendar.google/);
  s.cancelled=true;
  assert.doesNotMatch(card(),/calendar.google/);
});

test("Rematch uses a fresh link-only draft with the same weekday and no identifying fields",async()=>{
  const {context}=hostCase();
  const entry={date:"2098-11-30",hour:"17:30",minutes:90,format:"singles",
    venue:"Private",partner:"Private",hostName:"Private",note:"Private",attachment:"Private"};
  context.liveFetch=async()=>({signedIn:false});
  context.crypto={randomUUID:()=>"fresh"};
  let destination;
  context.closeAndGo=route=>{destination=route;};
  context.writeHostDraft({key:"original",owner:"guest"});
  context.confirm=()=>false;
  await context.startRematchDraft(entry);
  assert.equal(context.readHostDraft().key,"original");
  assert.equal(destination,undefined);
  context.confirm=()=>true;
  await context.startRematchDraft(entry);
  assert.equal(destination,"session/new");
  const draft=context.readHostDraft();
  assert.equal(draft.key,"fresh");
  assert.equal(draft.values.visibility,"unlisted");
  assert.equal(draft.values.date,context.nextRepeatDate(entry.date));
  assert.equal(draft.slots[0].hour,"17:30");
  assert.equal(draft.slots[0].duration,90);
  assert.equal(draft.slots[0].capacity,2);
  assert.equal(draft.slots[0].format,"singles");
  assert.doesNotMatch(JSON.stringify(draft),/Private/);
  for (const [minutes,expected] of [[5,15],[900,720],[undefined,60]]) {
    const {slots}=context.rematchSettings({minutes,format:"doubles"});
    assert.equal(slots[0].duration,expected);
    assert.equal(slots[0].capacity,4);
  }
});

test("saved places collapse bilingual duplicates without merging a ward and a station",()=>{
  const {run}=browser();
  assert.equal(run(`
    finderDirectory().every(({ja,en})=>{
      lang="ja";
      const saved=finderPlaceLabels([ja,en]);
      lang="en";
      return saved.length===1 && saved[0]===ja && finderPlaceLabels(saved)[0]===en;
    })
  `),true);
  assert.deepEqual([...run('finderPlaceLabels(["Shibuya Ward","渋谷区","Shibuya Station","渋谷駅","West Court"])')],
    ["Shibuya Ward","Shibuya Station","West Court"]);
  run('gameFilters={area:"用賀駅"}');
  assert.deepEqual([...run('finderParams(gameFilters).getAll("area")')],["用賀駅"]);
  assert.match(run("filterDescription()"),/Yoga Station/);
});

test("Court drafts use Tokyo dates and advance late starts to a valid morning", () => {
  const {run,context} = browser();
  run(readFileSync(new URL("../dist/play-courts.js",import.meta.url),"utf8"));
  const plan=(preferred,time)=>context.courtDraftTime(preferred,Date.parse("2030-05-01T"+time+":00+09:00"));
  assert.equal(plan("2030-05-01","08:45").hour,"09:00");
  assert.equal(plan("2030-05-01","15:20").hour,"16:00");
  assert.equal(plan("2030-05-01","22:01").date,"2030-05-02");
  assert.equal(plan("2030-05-03","22:01").date,"2030-05-03");
  assert.equal(plan("","23:59").hour,"09:00");
  assert.equal(plan("2030-04-30","05:10").date,"2030-05-01");
});
