"use strict";

// Only link facilities listed by the operator. Matching a ward or a station
// would also send nearby private clubs and schools to municipal calendars.
const courtOperators = [
  {name:["都立公園","Tokyo Parks"],url:"https://kouen.sports.metro.tokyo.lg.jp/web/",
    venues:["祖師谷公園","城北中央公園","光が丘公園","石神井公園","木場公園","舎人公園",
      "篠崎公園","赤塚公園","浮間公園","汐入公園","日比谷公園","有明テニスの森公園",
      "大井ふ頭中央海浜公園スポーツの森","猿江恩賜公園テニスコート","東綾瀬公園テニスコート",
      "芝公園","善福寺川緑地","亀戸中央公園","東白鬚公園","大島小松川公園"]},
  {name:["江東区スポーツネット","Koto Sports Net"],url:"https://yoyaku.koto-sports.net/",
    venues:["荒川・砂町庭球場","豊住庭球場","新砂庭球場","東砂庭球場","深川庭球場","潮見庭球場"]},
  {name:["大田区うぐいすネット","Ota Uguisu Net"],url:"https://www.yoyaku.city.ota.tokyo.jp/eshisetsu/menu/Welcome.cgi",
    venues:["昭和島二丁目公園テニスコート","森ヶ崎公園テニスコート","多摩川ガス橋緑地テニスコート",
      "多摩川六郷橋緑地テニスコート","本羽田公園テニスコート","平和の森公園テニスコート","下丸子公園テニスコート"]},
  {name:["渋谷区","Shibuya"],url:"https://www.yoyaku.city.shibuya.tokyo.jp/confirm/",
    venues:["代々木西原公園庭球場","渋谷区スポーツセンター"]},
  {name:["世田谷区けやきネット","Setagaya Keyaki Net"],url:"https://www.city.setagaya.lg.jp/01111/15611.html",guide:true,
    venues:["世田谷公園庭球場","玉川野毛町公園庭球場","羽根木公園テニスコート","世田谷区立総合運動場テニスコート","世田谷区立大蔵第二運動場"]},
  {name:["目黒区","Meguro"],url:"https://www.city.meguro.tokyo.jp/kusei/onlineservice/shisetsuyoyaku/index.html",guide:true,
    venues:["駒場庭球場","宮前公園テニスコート","目黒区民センター庭球場"]},
];
const operatorByVenue = new Map(courtOperators.flatMap(op=>op.venues.map(name=>[name,op])));

function courtOperatorLink(row) {
  const op=row && operatorByVenue.get(row[2]);
  if (!op) return "";
  const action=op.guide ? txt("予約案内","Booking guide") : txt("空き照会","Check slots");
  return `<a class="court-operator" href="${op.url}" target="_blank" rel="noopener noreferrer">${action} · ${txt(...op.name)} ↗</a>`;
}

function courtMatches(query,ward,linked) {
  function priority(row) {
    const op=operatorByVenue.get(row[2]);
    return !op ? 2 : op.guide ? 1 : 0;
  }
  const match=query.trim() && publicLocationFilter(query);
  return tokyoCourts.filter(row=>
    (!ward || row[1]===ward) && (!linked || operatorByVenue.has(row[2])) &&
    (!match || match({venue:row[2],station:row[4]}))
  ).sort((a,b)=>priority(a)-priority(b));
}

function courtCard(row) {
  const name=txt(row[2],row[3]);
  const place=[courtWard(row),stationLabel(row)].filter(Boolean).join(" · ");
  const destination=encodeURIComponent(row[0]+" "+row[2]);
  return `<article class="court-choice" data-court="${tokyoCourts.indexOf(row)}">
    <h3 tabindex="-1">${esc(name)}</h3>
    ${txt("",'<span lang="ja">'+esc(row[2])+'</span>')}
    <div class="meta">${esc(place)}</div>
    <div class="court-links">
      ${courtOperatorLink(row) || meta(txt("空き状況は施設に直接ご確認ください。","Contact the venue to check availability."))}
      <a href="https://www.google.com/maps/dir/?api=1&amp;destination=${destination}" target="_blank" rel="noopener noreferrer">${txt("経路","Directions")} ↗</a>
    </div>
    <div class="court-actions">
      <button type="button" class="btn small" data-play-go="here">${txt("ここの募集を見る","Games here")}</button>
      <button type="button" class="btn primary small" data-play-go="host">${txt("ここで募集する","Organise here")}</button>
    </div>
  </article>`;
}

function playShortcuts() {
  const icon=path=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  return `<nav class="play-shortcuts" aria-label="${txt("プレーの準備","Plan a game")}">
    <button type="button" data-play-go="games">${icon("M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5")}${txt("募集一覧","Games")}</button>
    <button type="button" data-play-go="courts" aria-expanded="false" aria-controls="court-finder">${icon("M2 5h20v14H2z M2 8h20M2 16h20M12 4v16M6 8v8M18 8v8M6 12h12")}${txt("コート探し","Find a court")}</button>
    <button type="button" data-play-go="players" aria-label="${txt("相手探し · 近いレベルの選手","Find players at my level")}">${icon("M12 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M1 20a7 6 0 0 1 14 0M16 5a3.5 3.5 0 0 1 0 7M17 15q5 0 5 5")}${txt("相手探し","Find players")}</button>
    <a href="#league">${icon("M7 3h10v5a5 6 0 0 1-10 0zM7 5H3q0 7 5 7M17 5h4q0 7-5 7M12 14v6M8 21h8")}${txt("リーグ作成","Start league")}</a>
  </nav>`;
}

// Preserve a chosen game date when there is room for a one-hour draft today.
function courtDraftTime(preferred,now=Date.now()) {
  const defaults=hostDefaults(now);
  if (preferred>=defaults.date) return {...defaults,date:preferred};
  const tokyo=new Date(now+9*3600000);
  const next=tokyo.getUTCHours()+1;
  if (preferred===tokyo.toISOString().slice(0,10) && next<=22) {
    return {date:preferred,hour:String(next).padStart(2,"0")+":00"};
  }
  return defaults;
}

function mountPlayTools() {
  const header=$(".playHeading");
  if (!header) return;
  header.insertAdjacentHTML("beforeend",playShortcuts());
  header.insertAdjacentHTML("afterend",'<section id="court-finder" aria-labelledby="court-heading" hidden></section>');
  const panel=$("#court-finder"), toggle=header.querySelector("[data-play-go=courts]");
  const focusAt=el=>{
    el.focus({preventScroll:true});
    // Leave the shortcuts still and ready for the next tap when closing search.
    el.scrollIntoView({block:el===toggle?"nearest":"start",behavior:"instant"});
  };
  function show(showing) {
    panel.hidden=!showing;
    toggle.setAttribute("aria-expanded",String(showing));
  }
  function open(saved) {
    if (!panel.childElementCount) bindCourtFinder(panel,saved);
    show(true);
    if (!saved) focusAt($("#court-heading"));
  }
  panel.restoreSearch=open;
  // The game inventory refreshes independently. Delegate from the current
  // Play screen, and leave both the player editor and game alert form mounted.
  function navigate(event) {
    const button=event.target.closest("[data-play-go]");
    if (!header.isConnected || !button) return;
    const action=button.dataset.playGo;
    if (action==="courts" && (button!==toggle || panel.hidden)) return open();
    if (action==="close" || action==="courts") {
      show(false);
      return focusAt(toggle);
    }
    if (action==="players") {
      show(false);
      const root=$("#player-discovery");
      const details=root.querySelector(".hit-filters") || root.querySelector(".hit-editor");
      if (details) details.open=true;
      return focusAt(root);
    }
    if (action==="games") {
      show(false);
      return focusAt($("#resultsTitle"));
    }
    const card=button.closest("[data-court]");
    if (!card) return;
    const row=tokyoCourts[card.dataset.court];
    const form=$("#filters");
    if (action==="here") {
      if (!form.reportValidity()) return;
      form.elements.area.value="";
      form.restorePlaces([row[2]]);
      show(false);
      form.requestSubmit();
    } else if (action==="host") {
      const {date:day,hour}=courtDraftTime(form.elements.date.value);
      const settings={values:{venue:row[2],date:day,visibility:"unlisted",courtStatus:"pending",waitlist:true},
        slots:[{hour,duration:60,format:"doubles",capacity:4,reserved:0,reserveSelf:false}]};
      startHostDraft(settings,txt("このタブの募集の下書きを破棄して、この会場で募集しますか？","Replace the draft in this tab with a game at this court?"));
    }
  }
  for (const section of [header,panel,$("#finder-search")]) section.addEventListener("click",navigate);
}

function bindCourtFinder(panel,saved) {
  const wards=new Map(tokyoCourts.map(row=>[row[1],courtWard(row)]));
  const places=finderAreas(gameFilters);
  const initial=saved?.q ?? ($("#finder-location").value.trim() || (places.length===1 ? places[0] : ""));
  const wardOptions=[["",txt("東京23区","All wards")],...[...wards].sort((a,b)=>a[1].localeCompare(b[1],lang))];
  panel.innerHTML=`<div class="court-top">
      <h2 id="court-heading" tabindex="-1">${txt("空きコートを探す","Find a court")}</h2>
      <button type="button" class="link" data-play-go="close">${txt("閉じる","Close")}</button>
    </div>
    <p class="meta">${txt("公式サイトで施設名と日時を選び、空きをご確認ください。Rally Clubでは空き状況の取得や施設の予約はできません。料金や利用登録が必要な場合があります。",
      "Choose a venue and time on the operator’s site to check slots. Rally Club has no live court availability and can’t reserve courts. Fees or registration may apply.")}</p>
    <div class="court-inputs">
      <label class="field">${txt("施設名・駅・エリア","Venue, station or area")}
        <input type="search" id="court-query" maxlength="80" value="${esc(initial)}" placeholder="${txt("例：有明","Try Ariake")}"></label>
      <label class="field">${txt("区","Ward")}<select id="play-court-ward">${options(wardOptions,saved?.ward || "")}</select></label>
    </div>
    <div class="court-top">
      <label class="checkLine"><input type="checkbox" id="court-linked" ${saved?.linked?"checked":""}>${txt("公式リンクありのみ","Official links only")}</label>
      <button type="button" class="link" id="court-clear">${txt("クリア","Reset")}</button>
    </div>
    <p id="court-count" role="status" class="meta"></p>
    <div id="court-results"></div>
    <div class="court-top"><button type="button" class="btn small" id="court-more">${txt("もっと見る","Show more venues")}</button>
      <a class="link" href="https://tennisnavi.jp/place/tokyo/" target="_blank" rel="noopener noreferrer">${txt("施設一覧の出典：テニスナビ","Venue directory · Tennis Navi")} ↗</a>
    </div>`;
  const query=$("#court-query"),ward=$("#play-court-ward"),linked=$("#court-linked"),list=$("#court-results"),more=$("#court-more");
  let matches;
  panel.readSearch=()=>({q:query.value,ward:ward.value,linked:linked.checked,count:list.children.length});
  function batch(limit,focus=false) {
    const start=list.children.length;
    list.insertAdjacentHTML("beforeend",matches.slice(start,start+limit).map(courtCard).join(""));
    more.hidden=list.children.length>=matches.length;
    if (focus) list.children[start]?.querySelector("h3").focus();
  }
  function search(limit=6) {
    matches=courtMatches(query.value,ward.value,linked.checked);
    const count=matches.length,links=matches.filter(row=>operatorByVenue.has(row[2])).length;
    $("#court-count").textContent=count ?
      txt(count+"施設 · 公式リンクあり "+links+"施設",count+(count===1?" venue":" venues")+" · "+links+" with official links") :
      txt("該当する施設がありません。条件を減らしてみてください。","No venues found. Try fewer filters.");
    list.replaceChildren();
    batch(limit);
  }
  for (const field of [query,ward,linked]) field.addEventListener("input",()=>search());
  $("#court-clear").onclick=()=>{
    query.value=ward.value="";
    linked.checked=false;
    search();
    query.focus();
  };
  more.onclick=()=>batch(6,true);
  search(saved?.count || 6);
}
