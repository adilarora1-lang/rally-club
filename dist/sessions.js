"use strict";
const sessionAction = (action, label, cls="", slot="") =>
  '<button type="button" class="btn '+cls+'" data-session-action="'+action+'" data-slot="'+slot+'">'+label+'</button>';
function sessionField(label, input) {return '<label class="field">'+label+input+'</label>';}
function sessionFormat(value) {
  return value==="practice" ? txt("練習","Practice") : fmt(value);
}
function offerDeadline(ms) {
  if (!ms) return "";
  const time=new Intl.DateTimeFormat(txt("ja-JP","en-GB"),{timeZone:"Asia/Tokyo",month:"short",day:"numeric",
    hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(ms);
  return txt("返答期限 "+time+"（日本時間）","Respond by "+time+" JST");
}
// One invitation can cover one court or several. Keep new drafts in this tab only.
const hostDraftKey = "rally-host-draft-v1";
const memoryDrafts = new Map();
function readHostDraft(team="") {
  const key=team ? hostDraftKey+"-"+team : hostDraftKey;
  try { return JSON.parse(sessionStorage.getItem(key)) || memoryDrafts.get(key) || null; }
  catch { return memoryDrafts.get(key) || null; }
}
function writeHostDraft(draft,team="") {
  const key=team ? hostDraftKey+"-"+team : hostDraftKey;
  if (draft) memoryDrafts.set(key,draft);
  else memoryDrafts.delete(key);
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
  } catch { /* In restricted browsers retain the draft only until reload. */ }
}
function checkHostIdentity(data) {
  const owner = data.signedIn ? data.library : "guest";
  const keys=new Set(memoryDrafts.keys());
  try {
    for (let i=0;i<sessionStorage.length;i++) keys.add(sessionStorage.key(i));
  } catch { /* Storage may be unavailable. */ }
  for (const key of keys) {
    if (key!==hostDraftKey && !key?.startsWith(hostDraftKey+"-")) continue;
    const team=key.slice(hostDraftKey.length+1), draft=readHostDraft(team);
    if (draft && (!owner || draft.owner!==owner)) writeHostDraft(null,team);
  }
  return owner;
}
function hostDefaults(now = Date.now()) {
  const day = new Date(now + 9*3600000).toISOString().slice(0,10);
  return {date: Date.parse(day+"T09:00:00+09:00") > now ? day : localDate(day,1), hour:"09:00"};
}
// Allowlist play settings only. A log can also contain names, video IDs and private notes.
function rematchSettings(entry) {
  const defaults=hostDefaults();
  const day=/^\d{4}-\d{2}-\d{2}$/.test(entry.date) && Number.isFinite(Date.parse(entry.date)) &&
    new Date(entry.date).toISOString().slice(0,10)===entry.date;
  const date=day ? nextRepeatDate(entry.date) : defaults.date;
  const hour=/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(entry.hour) ? entry.hour : defaults.hour;
  const minutes=Number(entry.minutes);
  const duration=Number.isFinite(minutes) && minutes>0 ? Math.max(15,Math.min(720,Math.round(minutes))) : 60;
  const format=["singles","doubles","practice"].includes(entry.format) ? entry.format : "doubles";
  return {values:{date,visibility:"unlisted",hostName:"",waitlist:true},
    slots:[{hour,duration,format,capacity:format==="singles"?2:4,reserved:0,reserveSelf:false}]};
}
async function startRematchDraft(entry={}) {
  return startHostDraft(rematchSettings(entry),txt("このタブの募集の下書きを破棄して、もう一度募集しますか？",
    "Replace the draft in this tab with a new rematch?"));
}
async function startHostDraft(settings,replacePrompt) {
  const from=location.hash;
  try {
    const data=await liveFetch("profiles/me");
    if (location.hash!==from) return;
    const owner=checkHostIdentity(data);
    if (!owner || (recordings && recordings.scope!==owner)) {location.reload();return;}
    if (readHostDraft() && !confirm(replacePrompt)) return;
    writeHostDraft({...settings,owner,key:crypto.randomUUID(),expanded:false});
    closeAndGo("session/new");
  } catch {toast(txt("下書きを開けませんでした。再度お試しください。","Couldn’t open a draft. Please try again."));}
}
function hostBookingStatus(value = "pending") {
  return sessionField(txt("コートの予約状況","Court reservation"),
    '<select name="courtStatus">'+options([["pending",txt("未確保","Not booked yet")],["booked",txt("確保済み","Booked")]],value)+'</select>');
}
function sessionSlotForm(hour="09:00") {
  return `<fieldset class="sessionSlot"><legend>${txt("コート・時間","Court and time")} <span></span></legend>
    <div class="hostGrid">
      ${sessionField(txt("開始（日本時間）","Start (Tokyo)"),'<input type="time" name="hour" value="'+esc(hour)+'" required>')}
      ${sessionField(txt("時間（分）","Minutes"),'<input type="number" name="duration" value="60" min="15" max="720" required>')}
      ${sessionField(txt("コート番号","Court number"),'<input name="court" maxlength="60" placeholder="'+txt("未定でも可","Can be TBD")+'">')}
      ${sessionField(txt("種目","Format"),'<select name="format">'+options(["doubles","singles","practice"].map(f=>[f,sessionFormat(f)]),"doubles")+'</select>')}
      ${sessionField(txt("定員（全員）","Total players"),'<input type="number" name="capacity" value="4" min="1" max="100" required>')}
      ${sessionField(txt("確定済みの仲間","Already filled"),'<input type="number" name="reserved" value="0" min="0" max="100" required>')}
    </div>
    <p class="meta">${txt("確定済みの仲間には自分を含めません。","“Already filled” counts your friends only.")}</p>
    <label class="checkLine"><input type="checkbox" name="reserveSelf">${txt("主催者も参加する（定員に含む）","I’m playing too (counts as one)")}</label>
    <div class="hostGrid">
      ${sessionField(txt("参加費（円／人）","Fee each (¥)"),'<input type="number" name="fee" value="0" min="0" max="100000" required>')}
      ${sessionField(txt("レベル","Level"),'<select name="level">'+options([["",txt("全レベル","All levels")],...levelOptions()],"")+'</select>')}
    </div>
    <output class="hostCount" aria-live="polite"></output>
    ${sessionAction("remove-slot",txt("この枠を削除","Remove slot"),"small")}
  </fieldset>`;
}
function sessionCreatePage() {
  return `<section class="hostPage">
    <div class="pageTop"><div class="spread wrap"><h1>${txt("参加者を募集する","Organise a game")}</h1>
      ${link(txt("閉じる","Close"),qs().has("team")?"share?view=teams":"play","btn small")}</div>
      ${meta(txt("会場と日時を決めて、参加者を募集しましょう。コートの予約は施設で別途お願いします。","Choose a venue and time, then invite players. You’ll need to book the court directly with the venue."))}
    </div>
    <div id="host-editor">${meta(txt("入力内容を確認中…","Checking for a draft…"))}</div>
    <div class="actions">${link(txt("キャンセル待ちを試す","Try the waitlist demo"),"session/demo","link")}
      ${link(txt("仲間とリーグ戦を始める","Start a league with friends"),"league","link")}</div>
  </section>`;
}
// One location per invitation, shared by every court and time.
function hostVenueFields(id,required=false) {
  return `<div class="venueBlock">
    <div class="venueSearch">
      ${sessionField(txt("会場","Venue"),`<input name="venue" maxlength="80" ${required?"required":""}
        placeholder="${txt("例：有明、Ariake または施設名を入力","Search Ariake, 有明 or enter a venue")}"
        role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-venues">`)}
      <div id="${id}-venues" role="listbox" aria-label="${txt("会場候補","Venue suggestions")}" hidden></div>
    </div>
    <div class="venueAccess" aria-live="polite" hidden>
      <div><strong data-venue-name></strong><div data-venue-area></div></div>
      <a target="_blank" rel="noopener" data-venue-map>${txt("経路を見る","Directions")}</a>
    </div>
    <div data-venue-operator></div>
    <details class="venueTravel">
      <summary>${txt("会場が未定の場合は駅名・エリアを入力","Venue undecided? Use a station or area")}</summary>
      <label class="field"><span></span><input name="station" maxlength="80" ${id==="game"?"required":""}></label>
      <small class="meta" data-station-help hidden>${txt("入口やバスの経路に合わせて変更できます。","Change it if another station is easier for your entrance or bus route.")}</small>
    </details>
  </div>`;
}
function courtWard([ward,roman]) {
  return txt(ward,roman[0].toUpperCase()+roman.slice(1)+" Ward");
}
function stationLabel(row) {
  return row?.[4] ? txt(row[4]+"駅",row[5]+" Station") : "";
}
function sameStation(row,value) {
  return row?.[4] && [row[4],row[5]].some(n=>areaKey(n)===areaKey(value));
}
function sessionPlace(venue,station) {
  const row=directoryCourt(venue);
  const place=row ? txt(row[2],row[3]+" ("+row[2]+")") : venue;
  const stop=sameStation(row,station||"") ? stationLabel(row) : station;
  return [...new Set([place,row && courtWard(row),station!==venue && stop].filter(Boolean))].join(" · ");
}
// The host chooses a facility. In the finder Enter can also submit the
// original free text, even when a single suggestion is visible.
function bindLocationPicker(input,list,suggest,select,freeText=false) {
  let active=-1;
  function close() {
    list.hidden=true;
    active=-1;
    input.setAttribute("aria-expanded","false");
    input.removeAttribute("aria-activedescendant");
  }
  input.addEventListener("blur",close);
  list.addEventListener("mousedown",e=>e.preventDefault());
  list.addEventListener("click",e=>{
    const choice=e.target.closest("[data-choice]");
    if (choice) select(Number(choice.dataset.choice));
  });
  input.addEventListener("keydown",e=>{
    if (e.isComposing || e.keyCode===229) return;
    if (e.key==="Escape" && !list.hidden) {e.preventDefault();e.stopPropagation();close();return;}
    if (e.key==="Enter" && !list.hidden) {
      if (active<0 && freeText) {close();return;}
      e.preventDefault();
      if (active>=0 || list.children.length===1) select(Math.max(active,0));
      else close();
      return;
    }
    if (!["ArrowDown","ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    if (list.hidden) suggest(true);
    if (list.hidden) return;
    if (active>=0) list.children[active].setAttribute("aria-selected","false");
    active=e.key==="ArrowDown" ? (active+1)%list.children.length : active<=0 ? list.children.length-1 : active-1;
    const item=list.children[active];
    item.setAttribute("aria-selected","true");
    input.setAttribute("aria-activedescendant",item.id);
    item.scrollIntoView({block:"nearest"});
  });
  return close;
}
function bindHostVenue(form) {
  const {venue,station,ward}=form.elements;
  const block=venue.closest(".venueBlock"), list=block.querySelector('[role=listbox]');
  const travel=block.querySelector("details"), access=block.querySelector(".venueAccess");
  let shown=[], current;
  const close=bindLocationPicker(venue,list,suggest,select);
  function update(initial=false) {
    const row=directoryCourt(venue.value);
    if (initial || row!==current) {
      // Keep a host's chosen entrance when restoring a draft. A new venue must
      // never inherit a station from the previous directory selection.
      if (!initial || !station.value || sameStation(row,station.value)) station.value=stationLabel(row);
      current=row;
      access.hidden=!row;
      if (typeof courtOperatorLink==="function") block.querySelector("[data-venue-operator]").innerHTML=courtOperatorLink(row);
      if (row) {
        access.querySelector("[data-venue-area]").textContent=txt("エリア","Area")+" · "+courtWard(row);
        access.querySelector("a").href="https://www.google.com/maps/dir/?api=1&destination="+encodeURIComponent(row[0]+" "+row[2]);
      } else {
        access.querySelector("a").removeAttribute("href");
        access.querySelector("[data-venue-name]").textContent="";
        access.querySelector("[data-venue-area]").textContent="";
      }
    }
    if (row) access.querySelector("[data-venue-name]").textContent=areaKey(venue.value)===areaKey(row[2]) ? row[3] : row[2];
    const typed=!!venue.value.trim();
    const label=row ? txt("最寄り駅の候補（変更可）","Suggested nearest station") : txt("駅名・エリア","Station or area");
    travel.querySelector("span").textContent=label;
    travel.querySelector("summary").hidden=!!row;
    travel.querySelector("[data-station-help]").hidden=!row;
    travel.querySelector("summary").textContent=typed ? txt("駅名・エリアを追加","Add a station or area") :
      txt("会場が未定の場合は駅名・エリアを入力","Venue undecided? Use a station or area");
    travel.open=!!(row || station.value || (typed && !shown.length) || station.required);
    station.placeholder=row ? txt("駅名を入力","Enter a station") : txt("例：用賀","e.g. Yoga");
  }
  function suggest(browse=false) {
    close();
    const query=areaKey(venue.value);
    if (!query && !ward?.value && !browse) { shown=[]; return; }
    shown=tokyoCourts.filter(([w,r,ja,en])=>(!ward?.value || w===ward.value) &&
      [ja,en,w,r].some(n=>areaKey(n).includes(query)));
    if (!shown.length || directoryCourt(venue.value)) return;
    list.innerHTML=shown.map((row,i)=>`<div role="option" id="${list.id}-${i}" aria-selected="false" data-choice="${i}">
      <strong>${esc(txt(row[2],row[3]))}</strong><small>${esc(courtWard(row))} · ${esc(txt(row[3],row[2]))}</small></div>`).join("");
    list.hidden=false;
    venue.setAttribute("aria-expanded","true");
  }
  function select(i) {
    venue.value=shown[i][2];
    venue.dispatchEvent(new Event("input",{bubbles:true}));
    close();
  }
  venue.addEventListener("input",()=>{suggest();update();});
  venue.addEventListener("change",()=>{update();close();});
  venue.addEventListener("focus",()=>{if (venue.value || ward?.value) suggest();});
  ward?.addEventListener("change",()=>{venue.focus();});
  update(true);
}
function hostForm(repeat=false) {
  return `<form id="session-create" class="stack" novalidate autocomplete="off">
    <div class="hostBasics stack">
      ${hostVenueFields("session")}
      <div class="hostGrid">
        ${sessionField(txt("開催日","Date"),'<input type="date" name="date" min="'+tokyoToday()+'" value="'+hostDefaults().date+'" required>')}
        ${repeat ? "" : hostBookingStatus()}
      </div>
    </div>
    <div id="session-fields" class="stack">${sessionSlotForm()}</div>
    <div class="actions">${sessionAction("add-slot",txt("コート・時間帯を追加","Add another court or time"))}</div>
    <div class="hostBasics stack">
      <div class="hostGrid">
        ${sessionField(txt("主催者名","Host name"),'<input name="hostName" required maxlength="40">')}
        ${sessionField(txt("公開範囲","Audience"),'<select name="visibility">'+options([["unlisted",txt("リンク限定","Link only")],["public",txt("一般公開","Public")]],"unlisted")+'</select>')}
      </div>
      <p class="hostPrivacy meta" role="status"></p>
      <label class="checkLine"><input type="checkbox" name="waitlist" checked>${txt("満員になったらキャンセル待ちを受け付ける","Allow a waitlist when full")}</label>
    </div>
    <details class="hostExtras" ${repeat ? "open" : ""}><summary>${txt("募集名・集合場所・会場検索（任意）","Title, meeting details and venue search (optional)")}</summary>
      <div class="stack">
        ${sessionField(txt("区で会場候補を絞る","Filter venue suggestions by ward"),'<select data-session-ward name="ward">'+options([["",txt("東京23区すべて","All 23 Tokyo wards")],...[...new Map(tokyoCourts.map(([n,r])=>[n,r]))].map(([n,r])=>[n,txt(n,r+" · "+n)])],"")+'</select>')}
        ${sessionField(txt("募集名","Game title"),'<input name="title" maxlength="80" placeholder="'+txt("空欄なら場所と種目から作成","Defaults to place and format")+'">')}
        ${sessionField(txt("集合場所・連絡事項（参加前も表示）","Meeting details (visible before joining)"),'<textarea name="meeting" rows="2" maxlength="160"></textarea>')}
      </div>
    </details>
    ${repeat ? repeatChecks(true) : ""}
    <section class="hostPreview stack" aria-labelledby="preview-title"><h2 id="preview-title">${txt("招待内容の確認","Invitation preview")}</h2>
      <div class="hostSummary stack"></div>
      <button type="submit" class="btn primary">${txt("招待リンクを作成","Create invitation link")}</button>
      <p class="hostError" role="alert"></p>
    </section>
    ${repeat ? "" : `<div class="spread wrap">${meta(txt("下書きはこのタブだけに保存されます。","Draft saved in this tab only."))}${sessionAction("discard",txt("下書きを破棄","Discard draft"),"small")}</div>`}
  </form>`;
}
function slotInputs(form) {
  return [...form.querySelectorAll(".sessionSlot")];
}
function hostValues(root) {
  const values = {};
  for (const field of root.querySelectorAll("[name]")) {
    if (root.tagName==="FORM" && field.closest(".sessionSlot")) continue;
    values[field.name] = field.type==="checkbox" ? field.checked : field.value;
  }
  return values;
}
function restoreHostFields(root, values) {
  for (const field of root.querySelectorAll("[name]")) {
    if (!Object.hasOwn(values, field.name)) continue;
    if (field.type==="checkbox") field.checked=!!values[field.name];
    else field.value=values[field.name] ?? "";
  }
}
function restoreHostSlots(form, slots) {
  form.querySelector("#session-fields").innerHTML=slots.map(()=>sessionSlotForm()).join("");
  slotInputs(form).forEach((field,i)=>restoreHostFields(field,slots[i]));
}
async function openHostEditor(editor) {
  try {
    const data=await liveFetch("profiles/me");
    if (!editor.isConnected) return;
    const owner=checkHostIdentity(data);
    if (!owner) throw Error("forbidden");
    const team=qs().has("team") ? await liveFetch("profiles/social?view=organise&team="+encodeURIComponent(qs().get("team"))) : null;
    if (!editor.isConnected) return;
    if (team && (team.actor!==data.profile?.id || !team.recipients.length)) throw Error("team_unavailable");
    let draft=readHostDraft(team?.id);
    if(draft && owner!==draft.owner) {writeHostDraft(null,team?.id);draft=null;}
    editor.innerHTML=hostForm();
    const form=editor.querySelector("form");
    form.dataset.key=draft?.key || crypto.randomUUID();
    form._owner=owner;
    form.elements.hostName.value=data.profile?.name || "";
    if (draft) {
      restoreHostFields(form,draft.values);
      restoreHostSlots(form,draft.slots);
      form.querySelector(".hostExtras").open=draft.expanded;
    }
    if (team) setTeamAudience(form,team);
    bindHostVenue(form);
    refreshHostPreview(form,false);
  } catch (error) {
    if (editor.isConnected && error.message==="team_unavailable") {
      editor.innerHTML=meta(sessionMessage(error))+link(txt("チームへ戻る","Back to teams"),"share?view=teams");
      return;
    }
    if (editor.isConnected) editor.innerHTML=meta(txt("入力画面を開けませんでした。","Unable to open the form."))+sessionAction("retry-form",txt("再試行","Retry"));
  }
}
function repeatSession(s) {
  if (!s.host) return;
  block(txt("もう一度募集する","Repeat session"),hostForm(true));
  const form=$("#session-create");
  form.dataset.key=crypto.randomUUID();
  fillRepeat(form,s,["title","station","venue","hostName","meeting"]);
  if (automaticSessionTitle(s.title,s.venue)) form.elements.title.value="";
  bindHostVenue(form);
  // The repeat API currently accepts only link-only invitations.
  form.elements.visibility.value="unlisted";
  form.elements.visibility.disabled=true;
  form.elements.waitlist.checked=s.waitlist!==false;
  restoreHostSlots(form,s.slots.map(slot=>({...slot,format:slot.format || "practice",
    duration:(slot.end-slot.start)/60000,reserveSelf:false,reserved:0})));
  refreshHostPreview(form,false);
}
function hostPayload(values,slots) {
  const row=directoryCourt(values.venue);
  const station=sameStation(row,values.station) ? row[4]+"駅" : values.station.trim();
  const venue=row?.[2] || values.venue.trim() || station;
  const format=slots.length===1 ? sessionFormat(slots[0].format) : txt("テニス","Tennis");
  const title=values.title.trim() || (venue ? venue+" · "+format : format).slice(0,80);
  return {title,venue,station,date:values.date,hostName:values.hostName.trim(),meeting:values.meeting.trim(),
    visibility:values.visibility,waitlist:values.waitlist,booked:values.courtStatus==="booked",
    confirmed:!!values.confirmed,slots:slots.map((slot,i)=>({
      ...slot,capacity:Number(slot.capacity),reserved:Number(slot.reserved),fee:Number(slot.fee),
      duration:Number(slot.duration),court:slot.court.trim() || (slots.length===1 ? "TBD" : "TBD "+(i+1)),
    }))};
}
function displaySessionCourt(court) {
  return court.replace(/^TBD(?= \d+$|$)/,txt("コート未定","Court TBD"));
}
function hostCount(slot) {
  const left=slot.capacity-slot.reserved-Number(slot.reserveSelf);
  const role=slot.reserveSelf ? txt("主催者も参加","You’re playing") : txt("主催のみ","Hosting only");
  const count=slot.reserved>=slot.capacity ? txt("確定人数を確認","Check filled places") : !left ? txt("満員","Full") : txt("あと"+left+"人募集",left+" more needed");
  return role+" · "+count+" · "+txt("1人","")+"¥"+slot.fee.toLocaleString()+txt(""," each");
}
function refreshHostPreview(form, save=true) {
  const values=hostValues(form), fields=slotInputs(form), slots=fields.map(hostValues);
  if (save && !form.dataset.repeat)
    writeHostDraft({owner:form._owner,key:form.dataset.key,values,slots,expanded:form.querySelector(".hostExtras").open},form._team?.id);
  const p=hostPayload(values,slots), isPublic=p.visibility==="public";
  const team=form._team;
  form.querySelector("button[type=submit]").textContent=team ?
    txt("募集を作成して"+team.recipients.length+"人を招待","Create game & invite "+team.recipients.length+(team.recipients.length===1?" teammate":" teammates")) : isPublic ?
    txt("一般公開して募集する","Publish game publicly") : txt("招待リンクを作成","Create invitation link");
  const privacy=form.querySelector(".hostPrivacy");
  privacy.classList.toggle("public",isPublic);
  const message=isPublic ? txt("一般公開です。主催者名や集合場所も誰でも閲覧できます。個人情報は入力しないでください。","Public listing. Anyone can see the host name and meeting details. Leave out private information.") :
    txt("リンクを知っている人が募集内容を閲覧・参加できます。","Anyone with the link can see the details and join.");
  if (message!==privacy.textContent) privacy.textContent=message;
  const lines=p.slots.map((slot,i)=>{
    const count=hostCount(slot), output=fields[i].querySelector("output");
    if (output.textContent!==count) output.textContent=count;
    const help=fields[i].querySelector(".meta");
    help.id="filled-help-"+i;
    fields[i].elements.reserved.setAttribute("aria-describedby",help.id);
    fields[i].querySelector("legend span").textContent=fields.length>1 ? i+1 : "";
    const start=Date.parse(p.date+"T"+slot.hour+":00+09:00");
    const when=Number.isFinite(start) && slot.duration>0 && slot.duration<=720 ?
      timeRange(start,start+slot.duration*60000) : "—";
    const court=displaySessionCourt(slot.court);
    return `<div><strong>${esc(court)} · ${when} JST</strong>
      ${meta(sessionFormat(slot.format)+" · "+(slot.level ? lvl(slot.level) : txt("全レベル","All levels")))}
      ${meta(count)}</div>`;
  });
  form.querySelector("[data-session-action=add-slot]").disabled=fields.length>=40;
  form.querySelector(".hostSummary").innerHTML=`<strong>${isPublic ? txt("一般公開","Public") : txt("リンク限定","Link only")} · ${p.waitlist ? txt("キャンセル待ちあり","Waitlist on") : txt("キャンセル待ちなし","No waitlist")}</strong>
    <div>${esc(p.title)} · ${esc(p.hostName)}<br>${esc(p.date)} · ${esc(sessionPlace(p.venue,p.station))} · ${p.booked ? txt("確保済み","Booked") : txt("未確保","Court pending")}</div>
    ${lines.join("")}${p.meeting ? "<p>"+esc(p.meeting)+"</p>" : ""}`;
  return p;
}
function hostError(form,field,message) {
  const group=field.closest("details");
  if (group) group.open=true;
  const error=document.createElement("span");
  error.className="hostIssue";
  error.id="host-issue";
  error.setAttribute("role","alert");
  error.textContent=message;
  field.setAttribute("aria-invalid","true");
  field.setAttribute("aria-errormessage",error.id);
  field.closest("label").append(error);
  field.focus();
  field.scrollIntoView({block:"center",behavior:"instant"});
}
function clearHostError(form) {
  form.querySelector(".hostIssue")?.remove();
  const field=form.querySelector('[aria-invalid="true"]');
  field?.removeAttribute("aria-invalid");
  field?.removeAttribute("aria-errormessage");
  form.querySelector(".hostError").textContent="";
}
function hostProblem(p,now=Date.now()) {
  if (!p.venue) return ["venue",txt("駅名・エリアまたは会場を入力してください。","Enter a station, area or venue.")];
  if (!p.hostName) return ["hostName",txt("表示名を入力してください。","Enter a host name.")];
  const prior=[];
  for (const [i,slot] of p.slots.entries()) {
    const start=Date.parse(p.date+"T"+slot.hour+":00+09:00"), end=start+slot.duration*60000;
    if (!(start>now)) return ["hour",txt("今日は現在時刻より後の開始時刻を選んでください。","Choose a later start time today or change the date."),i];
    if (slot.reserved>=slot.capacity)
      return ["reserved",txt("確定済みの仲間は定員より少なくしてください。","Already filled must be less than the total number of players."),i];
    for (const other of prior) {
      if (start>=other.end || end<=other.start) continue;
      if (slot.court.toLowerCase()===other.slot.court.toLowerCase())
        return ["court",txt("同じコートの時間が重なっています。","Two slots overlap on the same court."),i];
      if (slot.reserveSelf && other.slot.reserveSelf)
        return ["reserveSelf",txt("同じ時間帯に参加できるのは1枠です。","You can only play in one slot at a time."),i];
    }
    prior.push({start,end,slot});
  }
}
function updateHostForm(event) {
  const form=event.target.form;
  if (form?.id!=="session-create") return;
  clearHostError(form);
  refreshHostPreview(form);
}
document.addEventListener("input",updateHostForm);
document.addEventListener("change",updateHostForm);
document.addEventListener("submit",async e=>{
  const f=e.target;
  if (f.id!=="session-create") return;
  e.preventDefault();
  const button=f.querySelector("button[type=submit]");
  if (button.disabled) return;
  clearHostError(f);
  const p=refreshHostPreview(f);
  const invalid=f.querySelector("input:invalid,select:invalid,textarea:invalid");
  if (invalid) {
    const message=invalid.validity.valueMissing ? txt("この項目を入力してください。","Complete this field.") :
      invalid.name==="date" ? txt("今日以降の日付を選択してください。","Choose today or a later date.") :
      invalid.type==="number" ? txt(invalid.min+"～"+invalid.max+"の整数を入力してください。","Enter a whole number from "+invalid.min+" to "+invalid.max+".") : invalid.validationMessage;
    return hostError(f,invalid,message);
  }
  if (p.booked && !f.elements.venue.value.trim())
    return hostError(f,f.elements.venue,txt("予約した会場を入力してください。","Enter the booked venue."));
  const issue=hostProblem(p);
  if (issue) {
    const [name,message,index]=issue;
    return hostError(f,index===undefined ? f.elements[name] : slotInputs(f)[index].querySelector('[name="'+name+'"]'),message);
  }
  button.disabled=true;
  f.inert=true;
  try {
    await liveFetch("session");
    if (!f.dataset.repeat) {
      const owner=checkHostIdentity(await liveFetch("profiles/me"));
      if (owner!==f._owner) {location.reload();return;}
    }
    if (!f.isConnected || (f.dataset.repeat && !$("#dialog").open)) return;
    const team=f._team;
    const result=await liveFetch("sessions",{...p,requestKey:f.dataset.key,repeatOf:f.dataset.repeat,
      teamInvite:team ? {id:team.id,revision:team.revision} : undefined});
    if (result.invited && f.isConnected)
      toast(txt(result.invited+"人に招待を送りました。","Team invitations sent · "+result.invited));
    if (!f.dataset.repeat && readHostDraft(team?.id)?.key===f.dataset.key) writeHostDraft(null,team?.id);
    if (f.isConnected && (!f.dataset.repeat || $("#dialog").open)) closeAndGo("session/"+result.id);
  } catch(err) {
    const status=f.querySelector(".hostError");
    status.textContent=sessionMessage(err);
    status.scrollIntoView({block:"center"});
  } finally {button.disabled=false;f.inert=false;}
});
function changeHostSlots(form,button,action) {
  const fields=form.querySelector("#session-fields");
  clearHostError(form);
  if (action==="add-slot" && fields.children.length<40) {
    const previous=fields.lastElementChild.elements;
    const next=Date.parse("2000-01-01T"+previous.hour.value+":00Z")+Number(previous.duration.value)*60000;
    const hour=Number.isFinite(next) && next<Date.parse("2000-01-02T00:00:00Z") ?
      new Date(next).toISOString().slice(11,16) : previous.hour.value;
    fields.insertAdjacentHTML("beforeend",sessionSlotForm(hour));
    fields.lastElementChild.querySelector("input").focus();
  } else if (action==="remove-slot" && fields.children.length>1) {
    button.closest("fieldset").remove();
    form.querySelector('[data-session-action="add-slot"]').focus();
  }
  refreshHostPreview(form);
}
function sessionInviteURL(s) {
  return location.origin+location.pathname+(s.visibility==="public" ? "#session/"+s.id : "?outing="+s.id);
}
function editSessionLocation(el) {
  const s=el._session;
  if (!s.host || s.cancelled) return;
  block(txt("会場とコートを変更","Update venue and courts"),`
    <form id="session-location" class="stack">
      ${hostVenueFields("edit",true)}
      ${hostBookingStatus(s.booked?"booked":"pending")}
      ${s.slots.map(slot=>sessionField(timeRange(slot.start,slot.end)+" · "+txt("コート","Court"),
        '<input name="court" maxlength="60" placeholder="TBD" value="'+esc(slot.court)+'">')).join("")}
      ${meta(txt("変更内容は招待ページに表示されます。参加者には別途連絡してください。","Changes appear on the invitation. Please tell players separately."))}
      <p role="alert"></p><button type="submit" class="btn primary">${txt("変更を保存","Save changes")}</button>
    </form>`);
  const form=$("#session-location");
  form.elements.venue.value=s.venue;
  form.elements.station.value=s.station || "";
  bindHostVenue(form);
  form.onsubmit=async event=>{
    event.preventDefault();
    if (el.dataset.saving || !el.isConnected) return;
    const data=new FormData(form),button=form.querySelector("button[type=submit]");
    el.dataset.saving="1";
    ++sessionVersion;
    button.disabled=true;
    try {
      const row=directoryCourt(data.get("venue"));
      const updated=await liveFetch("sessions/"+s.id+"/location",{
        station:sameStation(row,data.get("station")) ? row[4]+"駅" : data.get("station").trim(),
        venue:row?.[2] || data.get("venue").trim(),booked:data.get("courtStatus")==="booked",
        courts:data.getAll("court").map((court,i)=>court.trim() || (s.slots.length===1?"TBD":"TBD "+(i+1))),
      });
      if (el.isConnected) drawCourtSession(el,updated);
      if (form.isConnected && $("#dialog").open) closeModal();
    } catch(err) {form.querySelector("[role=alert]").textContent=sessionMessage(err);}
    finally {delete el.dataset.saving;button.disabled=false;}
  };
}
const sessionLabels = () => ({
  confirmed:txt("参加確定","Confirmed"), waiting:txt("キャンセル待ち","Waitlisted"),
  offered:txt("空き枠を確保中","A place is held for you")
});
function lineControls(slot) {
  if (!slot.lineAlert || slot.guestEntry) return "";
  if (slot.lineAlert === "off") {
    if (slot.mine !== "waiting") return "";
    return '<div class="lineOpt stack">'+
      sessionAction("line-on",txt("LINEで空き通知を受け取る","Notify me on LINE"),"small",slot.id)+
      meta(txt("この枠だけの個別通知です。サイトを閉じてもLINEで参加・辞退を選べます。",
        "Private alert for this spot only. Accept or pass in LINE, even with Rally Club closed."))+
      '<div class="linePair" role="status"></div></div>';
  }
  const status=slot.lineAlert==="failed" ?
    txt("LINEに送信できませんでした。このページでご返答ください。","LINE alert failed. Respond on this page.") :
    slot.lineAlert==="sent" ? txt("LINEに送信済み。このページでも返答できます。","Sent to LINE. You can also respond here.") :
    txt("この枠のLINE通知はオンです。","LINE alerts on for this spot.");
  return '<div class="lineOpt stack" role="status"><strong>'+status+'</strong>'+
    sessionAction("line-off",txt("LINE通知をオフ","Turn off LINE alerts"),"small",slot.id)+'</div>';
}
function showLinePair(button, pair) {
  const box=button.closest(".lineOpt").querySelector(".linePair");
  box.innerHTML='<p>'+txt("Rally Clubを友だち追加し、トークに入力されたコードを10分以内に送信してください。返信が届いたら設定完了です。",
    "Add Rally Club as a friend and send the prefilled code within 10 minutes. Wait for the confirmation in LINE.")+'</p>'+
    '<a class="btn primary" target="_blank" rel="noopener noreferrer" href="'+esc(pair.url)+'">'+
    txt("LINEを開く","Open LINE")+'</a>'+
    '<details><summary>'+txt("コードが表示されない場合","No prefilled code?")+'</summary><p>'+
    txt("このコードはRally Clubの公式アカウントにだけ送ってください。ほかの人には共有しないでください。",
    "Send this code only to the Rally Club official account. Never share it with anyone else.")+'</p><code>'+esc(pair.code)+'</code></details>'+
    meta(txt("通知と返答のため、この枠にLINEのユーザーIDを保存します。停止するには「停止」と送信してください。",
    "We store your LINE user ID for this spot so you can receive and answer the offer. Send STOP to turn off all alerts."));
  button.hidden=true;
  box.querySelector("a").focus();
  setTimeout(()=>{
    if(!box.isConnected)return;
    box.textContent=txt("期限切れです。もう一度お試しください。","Code expired. Try again.");
    button.hidden=false;
  },600000);
}
function sessionSlotCard(s,slot) {
  const labels=sessionLabels(), closed=s.cancelled || slot.closed;
  const mine=slot.mine, busy=s.slots.some(other=>other.id!==slot.id && other.mine && other.start<slot.end && slot.start<other.end);
  const end = new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit"}).format(slot.end);
  const nextDay=new Date(slot.end+9*3600000).toISOString().slice(0,10)!==s.date ? " (+1)" : "";
  const line=closed ? txt("受付終了","Closed") : mine ? labels[mine]+(slot.position?" #"+slot.position:"") :
    slot.open ? txt("空き "+slot.open+" 枠",slot.open+" open") : txt("満員","Full");
  let controls="";
  if (!closed) {
    if (slot.guestEntry) controls=sessionAction("claim",txt("アカウントに追加","Link my booking"),"primary",slot.id);
    else if (mine) controls=(mine==="confirmed" && s.id ?
      '<a class="btn primary" target="_blank" rel="noopener noreferrer" href="'+esc(calendarLink({...s,...slot,session:true,id:s.id,starts:slot.start}))+'">'+txt("カレンダーに追加","Add to calendar")+'</a>' : "")+(mine==="offered"?sessionAction("accept",txt("参加を確定","Accept place"),"primary",slot.id):"")+
      sessionAction(mine==="offered" && slot.entry ? "decline" : "leave",
        mine==="confirmed" ? txt("自分の参加を取り消す","Cancel my place") :
          mine==="offered" ? txt("辞退する","Decline") : txt("順番を辞退","Leave waitlist"),"small",slot.id);
    else if (busy) controls=meta(txt("この時間帯は他の枠を選択済みです。変更するには先にその枠を取り消してください。","You have another slot at this time. Leave it first to switch."));
    else if (!slot.open && s.waitlist===false) controls=link(txt("他の募集を見る","Find another game"),"play");
    else controls=sessionAction("join",slot.open?txt("この枠に参加","Reserve a place"):txt("キャンセル待ちに登録","Join waitlist"),"primary",slot.id);
  }
  let publish="";
  if (!closed && s.host && s.visibility!=="public" && slot.format && typeof s.booked==="boolean") {
    if (slot.spareToken) publish=sessionAction("revoke",txt("公開募集を取り下げる","Withdraw public place"),"small",slot.id);
    else if (slot.open && !s.slots.some(x=>x.spareToken && !x.closed))
      publish=sessionAction("publish",txt("空き1枠を公開募集","List one place publicly"),"small",slot.id);
  }
  const roster=s.host && slot.roster.length ? '<details data-roster="'+slot.id+'"><summary>'+txt("参加者・順番を見る","View players and queue")+
    ' ('+slot.roster.length+')</summary><ol>'+slot.roster.map(e=>'<li>'+esc(e.name)+' · '+(e.status==="offered"?txt("返答待ち","Place offered"):labels[e.status])+
      (e.position?" #"+e.position:"")+(e.offerUntil?" · "+offerDeadline(e.offerUntil):"")+'</li>').join("")+'</ol></details>' : "";
  const court=displaySessionCourt(slot.court);
  return '<article class="card pad stack sessionChoice" data-court-slot="'+slot.id+'"><div class="spread wrap"><h3>'+esc(court)+'</h3><strong class="slotBadge">'+line+
    '</strong></div><strong>'+slot.hour+'–'+end+nextDay+'</strong>'+meta((slot.format?sessionFormat(slot.format)+" · ":"")+(slot.level?lvl(slot.level):txt("全レベル","All levels"))+" · ¥"+slot.fee.toLocaleString()+" · "+
    txt("定員 "+slot.capacity,slot.capacity+(slot.capacity===1?" place":" places"))+" · "+(s.waitlist===false ? txt("キャンセル待ちなし","No waitlist") : txt("待ち "+slot.waiting+"人",slot.waiting+" waiting"))+
    (slot.reserved ? txt(" · 確定済みの仲間 "+slot.reserved+"人"," · "+slot.reserved+" pre-filled") : ""))+
    (!closed && slot.offerUntil?'<strong class="placeDeadline">'+offerDeadline(slot.offerUntil)+txt(" · 閉じていても期限が過ぎると次の方へ"," · Expires even if this page is closed")+'</strong>' :"")+
    '<div class="actions">'+controls+'</div>'+(!closed?lineControls(slot):'')+roster+(publish?'<div class="spareControls">'+publish+'</div>':"")+'</article>';
}
// An isolated example uses the live court card. Its scripted transitions stay
// in this tab. Real reservations go through the server in worker/sessions.mjs.
let demoBooking = "full";
function sessionDemoPage() {
  const start = Date.parse("2030-04-07T09:00:00+09:00");
  const slot = {
    id:0, court:txt("用賀・コートA", "Yoga · Court A"), hour:"09:00", start, end:start+3600000,
    capacity:4, fee:500, level:"5", open:Number(demoBooking==="open"),
    mine:["waiting","offered","confirmed"].includes(demoBooking) ? demoBooking : null,
    waiting:Number(demoBooking==="waiting"), position:Number(demoBooking==="waiting")
  };
  const players=[txt("ユイ","Yui"),txt("レン","Ren"),txt("ナオ","Nao")];
  const lastPlace={
    full:txt("ミキ","Miki"), waiting:txt("ミキ","Miki"),
    offered:txt("あなたのために確保","Held for you"), confirmed:txt("あなた","You"), open:txt("空き枠","Open place")
  };
  const roster='<ul class="demoPlayers" aria-label="'+txt("この枠の選手","Players on this court")+'">'+
    players.map(name=>'<li>'+name+'</li>').join("")+'<li class="demoLast">'+lastPlace[demoBooking]+'</li></ul>';
  const messages = {
    full:txt("4人の枠が埋まりました。キャンセル待ちに登録してみましょう。","All four places are taken. Join the waitlist to put your name next in line."),
    waiting:txt("あなたは1番目です。ミキがキャンセルしたらどうなるでしょう？","You’re first in line. See what happens if Miki cancels."),
    offered:txt("空いた枠はあなたのために確保されています。参加するか辞退するか選べます。","The released place is held for you. You can accept it or give it up."),
    confirmed:txt("参加が確定しました。実際の練習会では主催者の名簿も更新されます。","You have the fourth place. In a live session, the organizer’s roster updates too."),
    open:txt("1枠空いています。そのまま参加できます。","One place is open. You can reserve it directly.")
  };
  return '<div class="sessionDemoPage">'+heading(txt("キャンセル待ちを試す","Try a tennis waitlist"),
    meta(txt("練習用デモ · 実際の予約は行いません。","Practice session · No real places are booked.")))+
    '<section id="session-demo" class="stack">'+sessionSlotCard({slots:[slot],date:"2030-04-07"},slot)+roster+
    '<div class="stack"><p tabindex="-1" id="demo-status">'+messages[demoBooking]+'</p><div class="actions">'+
    (demoBooking==="waiting" ? sessionAction("release",txt("参加者のキャンセルを試す","Simulate a player cancelling"),"primary") : "")+
    (demoBooking!=="full" ? sessionAction("restart",txt("最初から試す","Start again"),"small") : "")+
    '</div></div></section><section class="section"><div class="actions">'+
    link(txt("サンプル試合を見る","Watch the sample match"),"match/r1p1?season=demo","btn")+
    link(txt("実際の練習会を作成","Create a real session"),"session/new","link")+'</div></section></div>';
}
function changeDemoBooking(action) {
  const transitions = {
    full:{join:"waiting"}, waiting:{release:"offered",leave:"full"},
    offered:{accept:"confirmed",leave:"open"}, confirmed:{leave:"open"}, open:{join:"confirmed"}
  };
  demoBooking = action==="restart" ? "full" : transitions[demoBooking][action] || demoBooking;
  render();
  document.querySelector("#demo-status").focus({preventScroll:true});
}
function sessionMessage(e) {
  const messages={
    team_unavailable:["招待にはチームのメンバーが自分のほかに1人以上必要です。","Join a team with at least one other member to invite teammates."],
    team_changed:["メンバーが変わりました。再読み込みして招待先を確認してください。","Team membership changed. Reload to review the recipients."],
    line_unavailable:["LINE通知は現在利用できません。","LINE alerts are unavailable right now."],court_conflict:["同じコートの時間が重なっています。","Two slots overlap on the same court."],
    overlap_or_closed:["選択した時間が重なっているか、受付が終了しました。","You already picked an overlapping slot, or booking has closed."],
    claim_conflict:["同じ時間帯のアカウント予約を確認してください。","Check your account for an overlapping booking before linking."],
    no_offer:["期限切れ、または現在返答できない枠です。","This offer has expired or is no longer available."],
    invalid_session:["開催日、枠の時間、人数、レベルを確認してください。","Check the session date, slot times, places and levels."]};
  return messages[e.message]?txt(...messages[e.message]):liveError(e.message);
}
let sessionPoll, sessionVersion=0;
function mountCourtSession() {
  clearInterval(sessionPoll);
  const editor=document.querySelector("#host-editor");
  if (editor) openHostEditor(editor);
  mountPlaceUpdates();
  const el=document.querySelector("#court-session");
  if (!el) return;
  reloadCourtSession(el);
  sessionPoll=setInterval(()=>{if (!document.hidden && !el.dataset.saving) reloadCourtSession(el);},10000);
}
async function reloadCourtSession(el) {
  const version=++sessionVersion;
  try {
    const s=await liveFetch("sessions/"+el.dataset.id);
    if (!el.isConnected || version!==sessionVersion || el.dataset.saving) return;
    drawCourtSession(el,s);
  } catch(e) {
    if (!el.isConnected || version!==sessionVersion) return;
    if (!el.querySelector(".sessionChoices")) el.innerHTML=meta(sessionMessage(e))+sessionAction("refresh",txt("再読み込み","Retry"));
  }
}
// Keep the live region tied to the slot whose join it acknowledged. Polls
// may change that slot even if the current player has not taken an action.
function updateSessionFeedback(feedback, session) {
  const slot = session.slots[feedback.dataset.joinedSlot];
  if (!slot) return;
  const text = session.cancelled || slot.closed || !slot.mine ? "" :
    sessionLabels()[slot.mine] + (slot.position ? " #" + slot.position : "");
  if (!text) delete feedback.dataset.joinedSlot;
  if (feedback.textContent !== text) feedback.textContent = text;
}
function drawCourtSession(el,s) {
  const previous=el._session;
  el._session=s;
  if (!s.cancelled) {
    for (const slot of s.slots) {
      if (slot.mine==="offered") announceOffer(s.venue,slot);
      const old=previous?.slots[slot.id];
      if (old?.mine==="offered" && !slot.mine && old.offerUntil<=Date.now())
        notifyPlaceOnce("expired-"+old.entry,txt("空き枠の返答期限が過ぎました。","Offer expired.")+" · "+slot.court);
    }
  }
  const url=sessionInviteURL(s), isPublic=s.visibility==="public";
  if (!el.querySelector(".sessionChoices")) {
    el.innerHTML=`<div class="sessionInfo"></div>
      <div class="actions sessionShare">${sessionAction("copy",txt("招待リンクをコピー","Copy invite link"),"primary")}
        <a class="btn" target="_blank" rel="noopener noreferrer" href="https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(url)}">${txt("LINEで共有","Share on LINE")}</a>
        <span class="repeatSession"></span></div>
      <section class="section stack"><h2>${txt("参加枠","Places")}</h2>
        <div class="sessionName">${sessionField(txt("主催者に表示する名前","Name for the host"),'<input id="session-player" maxlength="40" autocomplete="nickname" value="'+esc(currentPlayer?.name || "")+'">')}</div>
        <p role="status" class="sessionFeedback"></p><div class="sessionChoices"></div>
        <div class="queueHelp stack">
          ${meta(txt("空き枠は順番にご案内します。返答期限は30分後または開始時刻の早い方です。ページを閉じていても、辞退・期限切れで次の人に移ります。","Offers go in queue order. Respond within 30 minutes or before play starts, whichever comes first. Declining or missing the deadline moves the place on, even with this page closed."))}
          ${placeAlertControls()}
        </div>
      </section>
      <section class="section stack"><h2>${txt("プレー動画","Game footage")}</h2><div class="sessionVideos stack"></div></section>
      <div class="sessionManage actions"></div>`;
  }
  const available=!s.cancelled && s.slots.some(slot=>!slot.closed);
  // Keep the host’s invitation tools first and the player’s place first.
  if (!previous || previous.host!==s.host) {
    const share=el.querySelector(".sessionShare");
    if (s.host) el.querySelector(".sessionInfo").after(share);
    else el.querySelector(".sessionManage").before(share);
  }
  const info=heading(esc(s.title),meta(dayLabel(s.date)+" · "+esc(sessionPlace(s.venue,s.station))+" · "+txt("主催","Host")+" "+esc(s.hostName)))+
    meta([isPublic ? txt("一般公開","Public") : txt("リンク限定","Link only"),
      s.booked ? txt("コート確保済","Court booked") : txt("コート未定","Court pending"),
      s.waitlist===false ? txt("キャンセル待ちなし","No waitlist") : txt("キャンセル待ちあり","Waitlist on")].join(" · "))+
    (s.meeting?'<p>'+esc(s.meeting)+'</p>':"");
  if (el._info!==info) {el.querySelector(".sessionInfo").innerHTML=info;el._info=info;}
  el.querySelector(".sessionName").hidden=!available || !s.slots.some(slot=>!slot.closed && !slot.mine && (slot.open || s.waitlist!==false));
  el.querySelector(".queueHelp").hidden=!available || s.waitlist===false;
  for (const control of el.querySelectorAll(".sessionShare > a,.sessionShare > button")) control.hidden=!available;
  const repeat=el.querySelector(".repeatSession");
  if (s.host && !repeat.firstChild) repeat.innerHTML=sessionAction("repeat",txt("もう一度募集する","Repeat game"));
  if (!s.host) repeat.replaceChildren();
  if(s.host && !s.guestHost && s.signedIn && !s.cancelled && s.slots.some(slot=>!slot.closed)) {
    if(!repeat.querySelector("[data-progress]")) repeat.insertAdjacentHTML("beforeend",inviteGroupButton("session",s.id));
  } else repeat.querySelector("[data-progress]")?.remove();
  const editable=s.host && !s.guestHost && !s.cancelled && s.slots.some(slot=>slot.end>Date.now());
  const edit=repeat.querySelector('[data-session-action="location"]');
  if (editable && !edit) repeat.insertAdjacentHTML("beforeend",sessionAction("location",txt("会場・コートを変更","Update venue and courts")));
  if (!editable) edit?.remove();
  updateSessionFeedback(el.querySelector(".sessionFeedback"), s);
  const choices=el.querySelector(".sessionChoices"), html=(s.cancelled?'<h3>'+txt("募集は中止されました","Game cancelled")+'</h3>':"")+s.slots.map(slot=>sessionSlotCard(s,slot)).join("");
  if (el._slotHtml!==html) {
    const opened=[...choices.querySelectorAll("details[open]")].map(d=>d.dataset.roster);
    choices.innerHTML=html;el._slotHtml=html;
    for (const d of choices.querySelectorAll("details")) d.open=opened.includes(d.dataset.roster);
  }
  const requested=qs().get("slot");
  if (requested!==null && /^\d+$/.test(requested)) {
    const target=choices.querySelector('[data-court-slot="'+requested+'"]');
    target?.classList.add("selectedSlot");
    if (target && !el._targeted) {
      el._targeted=true;
      target.tabIndex=-1;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:"center",behavior:"instant"});
    }
  }
  const clips=(s.videos || []).map(v=>link(esc(v.title)+" · "+time(v.duration),"watch/"+v.id,"link")).join("");
  const videoHtml=(isPublic ? meta(txt("一般公開を選んだ動画だけがここに表示されます。","Only videos explicitly shared publicly can appear here.")) : "")+(clips || meta(txt("共有された動画はここに表示されます。","Footage shared with this session will appear here.")))+
    (!s.cancelled && (s.host || s.slots.some(slot=>slot.mine==="confirmed" && !slot.guestEntry))
      ? sessionAction("review-video",txt("試合動画を追加","Add match footage")) : "");
  if (el._videoHtml!==videoHtml) {el.querySelector(".sessionVideos").innerHTML=videoHtml;el._videoHtml=videoHtml;}
  const manage=el.querySelector(".sessionManage");
  const buttons=
    (s.guestHost ? sessionAction("claim-host",txt("主催権をアカウントに追加","Link session to my account")):"")+
    (!s.signedIn ? '<a class="link" target="_top" href="/signin-with-chatgpt?return_to='+encodeURIComponent("/#session/"+s.id)+'">'+txt("他の端末でも管理するにはログイン","Sign in to manage across devices")+'</a>':"")+
    (s.host && !s.cancelled ? sessionAction("cancel",txt("募集全体を中止","Cancel for everyone"),"small"):"");
  if(el._manageHtml!==buttons){manage.innerHTML=buttons;el._manageHtml=buttons;}
}
document.addEventListener("click",async e=>{
  const b=e.target.closest("[data-session-action]");if(!b)return;
  if (b.closest("#session-demo")) {changeDemoBooking(b.dataset.sessionAction);return;}
  const action=b.dataset.sessionAction;
  if (action==="retry-form") return openHostEditor(b.closest("#host-editor"));
  if (action==="discard") {
    if (confirm(txt("下書きを破棄しますか？","Discard this draft?"))) {
      writeHostDraft(null,b.form?._team?.id);
      const editor=b.closest("#host-editor");
      editor.replaceChildren();
      await openHostEditor(editor);
      editor.querySelector("input")?.focus();
    }
    return;
  }
  if (action==="add-slot" || action==="remove-slot") return changeHostSlots(b.form,b,action);
  const el=b.closest("#court-session");if(!el || el.dataset.saving)return;
  if(action==="repeat"){repeatSession(el._session);return;}
  if (action==="location") return editSessionLocation(el);
  if (action==="review-video") {
    studioUpload(false,el.dataset.id);
    if (el._session.visibility==="public") $("#video-hint").insertAdjacentHTML("afterbegin",meta(txt("この募集には一般公開を選んだ動画だけが表示されます。","This is a public game. Only videos explicitly shared publicly will appear on it.")));
    return;
  }
  if(action==="refresh"){reloadCourtSession(el);return;}
  if(action==="copy"){
    const url=sessionInviteURL(el._session);
    try{await navigator.clipboard.writeText(url);toast(txt("コピーしました","Invitation copied"));}catch{block(txt("招待リンク","Invitation link"),'<input readonly onclick="this.select()" value="'+esc(url)+'">');}return;
  }
  const input=el.querySelector("#session-player"),feedback=el.querySelector(".sessionFeedback");
  if(action==="join" && !input.value.trim()){delete feedback.dataset.joinedSlot;feedback.textContent=txt("表示名を入力してください。","Enter your name to reserve or join the waitlist.");input.focus();return;}
  if (action==="leave" || action==="decline") {
    const s=el._session, slot=s.slots[Number(b.dataset.slot)];
    if (!confirm(b.textContent+"?\n"+[dayLabel(s.date),timeRange(slot.start,slot.end),s.venue,slot.court].join(" · "))) return;
  }
  if(action==="publish") {
    const s=el._session, slot=s.slots[Number(b.dataset.slot)];
    if (!confirm([txt("1枠だけ公開しますか？","Make one place public?"),
      s.venue,slot.court,dayLabel(s.date),timeRange(slot.start,slot.end),
      sessionFormat(slot.format),slot.level?lvl(slot.level):txt("全レベル","All levels"),"¥"+slot.fee,
      s.booked?txt("コート確保済","Court booked"):txt("コート未定","Court pending"),
      txt("上記のみ公開されます。会場名とコート名に個人情報がないか確認してください。先着1名が参加できます。",
        "Anyone can see these details and one player can join. Check the venue and court for private information.")].join("\n"))) return;
  }
  if(action==="cancel" && !confirm(txt("参加者全員の募集を中止しますか？","Cancel this session for everyone?")))return;
  delete feedback.dataset.joinedSlot;
  el.dataset.saving="1";++sessionVersion;b.disabled=true;
  try{
    const index=Number(b.dataset.slot);
    if (action==="line-on" || action==="line-off") {
      const pair=await liveFetch("sessions/"+el.dataset.id+"/"+action,{slot:index,entry:el._session.slots[index]?.entry,lang});
      if(el.isConnected && action==="line-on")showLinePair(b,pair);
      if(el.isConnected && action==="line-off")toast(txt("LINE通知をオフにしました。","LINE alerts off for this spot."));
      return;
    }
    const s=await liveFetch("sessions/"+el.dataset.id+"/"+action,{slot:index,entry:el._session.slots[index]?.entry,name:input.value.trim(),confirmed:action==="publish",token:el._session.slots[index]?.spareToken});
    if (el.isConnected) {
      if (action === "join") feedback.dataset.joinedSlot = b.dataset.slot;
      else feedback.textContent = action==="accept"?txt("参加が確定しました。","Place confirmed."):
        action==="decline"?txt("空き枠を辞退しました。","Place declined."):
        action==="publish"?txt("1枠を公開しました。","One place listed publicly."):
        action==="revoke"?txt("公開を取り下げました。","Public listing withdrawn."):txt("更新しました","Updated");
      drawCourtSession(el, s);
      if (feedback.textContent) toast(feedback.textContent);
    }
  }catch(err){if(el.isConnected)feedback.textContent=sessionMessage(err);}
  finally{delete el.dataset.saving;b.disabled=false;if(el.isConnected)reloadCourtSession(el);}
});

// Public players get a self-contained booking card. Never build a private
// invitation route, calendar link or session-video action for these records.
function spareDetails(p) {
  return '<h3>'+esc(p.venue)+' · '+esc(p.court)+'</h3><strong>'+dayLabel(p.date)+' · '+
    timeRange(p.start,p.end)+' JST</strong>'+meta([sessionFormat(p.format),
      p.level?lvl(p.level):txt("全レベル","All levels"),"¥"+p.fee.toLocaleString(),
      p.booked?txt("コート確保済","Court booked"):txt("コート未定","Court pending")].join(" · "));
}
function spareScheduleCard(game,slot,now) {
  const status=game.cancelled?txt("中止","Cancelled"):slot.end<=now?txt("終了","Ended"):txt("参加確定","Confirmed");
  const action=slot.guestEntry?"claim":"leave";
  return `<article class="card pad stack spareCard">
    <strong class="slotBadge">${status} · ${txt("公開枠","Public place")}</strong>
    ${spareDetails(slot)}
    ${!game.cancelled && slot.end>now ? `<div class="actions">
      <a class="btn small" target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(slot.venue)}">${txt("経路を見る","Directions")}</a>
      <a class="link" target="_blank" rel="noopener noreferrer" href="${esc(calendarLink({...slot,starts:slot.start,spare:true}))}">${txt("カレンダーに追加","Add to calendar")}</a>
      ${slot.start>now ? `<button class="btn small" data-spare-action="${action}" data-token="${slot.token}">${slot.guestEntry?
        txt("アカウントに追加","Link my booking"):txt("自分の参加を取り消す","Cancel my place")}</button>`:""}
    </div>`:""}
  </article>`;
}
function spareJoinForm(p) {
  return `<form class="spareForm stack" data-token="${esc(p.token)}">
    ${sessionField(txt("主催者に表示する名前","Name for the host"),'<input name="player" required maxlength="40" autocomplete="nickname" value="'+esc(currentPlayer?.name||"")+'">')}
    <button class="btn primary">${txt(sessionFormat(p.format)+"に参加","Join "+sessionFormat(p.format).toLowerCase())}</button>
    <span role="status"></span>
  </form>`;
}
document.addEventListener("submit",async e=>{
  const form=e.target;
  if (!form.matches(".spareForm")) return;
  e.preventDefault();
  const button=form.querySelector("button");
  if (button.disabled) return;
  button.disabled=true;
  try {
    await liveFetch("session");
    await liveFetch("sessions/spares/"+form.dataset.token+"/join",{name:form.elements.player.value.trim()});
    if (form.isConnected) {
      if (route()==="home" || route()==="welcome") {
        form.closest("article")?.remove();
        loadMyGames();
        loadPublicGames();
      } else go("home");
      toast(txt("参加が確定しました","Place confirmed"));
    }
  } catch (err) {
    form.querySelector("[role=status]").textContent=sessionMessage(err);
    button.disabled=false;
  }
});
document.addEventListener("click",async e=>{
  const button=e.target.closest("[data-spare-action]");
  if (!button || button.disabled) return;
  const {spareAction,token}=button.dataset;
  if (spareAction==="leave" && !confirm(txt("自分の参加を取り消しますか？","Cancel my place?")+"\n"+
      button.closest("article").querySelector("h3").textContent)) return;
  button.disabled=true;
  try {
    await liveFetch("sessions/spares/"+token+"/"+spareAction,{});
    toast(txt("更新しました","Updated"));
  } catch (err) { toast(sessionMessage(err)); }
  finally { button.disabled=false; await loadMyGames(); loadPublicGames(); }
});

// Use only local notifications. No third-party push service, player names
// or invitation links on the lock screen. The preference belongs to this browser.
function placeAlertsOn() {
  try { return window.Notification?.permission==="granted" && localStorage.getItem("rally-place-alerts")==="on"; }
  catch { return false; }
}
function placeAlertControls() {
  const allowed=window.isSecureContext && window.Notification && Notification.permission!=="denied";
  return '<div class="placeAlerts">'+meta(txt("ゲストも利用できます。ブラウザ通知はこのサイトを開いている間だけ届きます。オフライン・タブ終了・端末の休止中は通知できません。",
    "Guests included. Browser alerts work while Rally Club is open and connected. Check Home after closing the tab or if your device sleeps."))+
    (allowed?'<button type="button" class="link" data-place-notify aria-pressed="'+placeAlertsOn()+'">'+
      (placeAlertsOn()?txt("このブラウザの通知をオフ","Turn off browser alerts"):txt("このブラウザの通知をオン","Enable browser alerts"))+'</button>':
      meta(txt("このブラウザではサイト内の通知のみ利用できます。","In-app alerts only in this browser.")))+'</div>';
}
document.addEventListener("click",async e=>{
  const button=e.target.closest("[data-place-notify]");
  if (!button) return;
  try {
    const enable=!placeAlertsOn();
    if (enable && await Notification.requestPermission()!=="granted") throw Error();
    localStorage.setItem("rally-place-alerts",enable?"on":"off");
  } catch {
    toast(txt("ブラウザ通知は利用できません。","Browser alerts unavailable."));
  }
  if (button.isConnected) button.parentElement.outerHTML=placeAlertControls();
});
let placePoll, placeUpdateVersion=0;
const seenPlaceUpdates=new Set();
function notifyPlaceOnce(key,text) {
  if (seenPlaceUpdates.has(key)) return;
  seenPlaceUpdates.add(key);
  if (!document.hidden) toast(text);
  if (placeAlertsOn()) {
    try {
      const notice=new Notification("Rally Club",{tag:"rally-"+key,
        body:txt("予約状況が変わりました。ホームでご確認ください。","Your booking status changed. Check Home for details.")});
      notice.onclick=()=>{window.focus();go("home");notice.close();};
    } catch {
      try { localStorage.removeItem("rally-place-alerts"); } catch {}
      document.querySelectorAll(".placeAlerts").forEach(el=>el.outerHTML=placeAlertControls());
    }
  }
}
function announceOffer(venue,slot) {
  const text=[txt("空き枠を確保中","A place is held for you"),venue,slot.court,offerDeadline(slot.offerUntil)].join(" · ");
  const key="offer-"+slot.entry;
  const remaining=slot.offerUntil-Date.now();
  if (!seenPlaceUpdates.has(key)) {
    if (remaining<=900000) seenPlaceUpdates.add("ending-"+slot.entry);
    notifyPlaceOnce(key,text);
  } else if (remaining<=900000)
    notifyPlaceOnce("ending-"+slot.entry,txt("まもなく期限です。","Offer ending soon.")+" "+text);
  return text;
}
let activePlaceBookings=new Set();
function placeUpdates(items,expired=[]) {
  const current=new Set();
  const notices=[];
  for (const g of items) {
    if (!g.session) continue;
    if (g.cancelled) {
      if (activePlaceBookings.has(g.id))
        notifyPlaceOnce("cancel-"+(g.slots[0].entry || g.starts),txt("練習会が中止になりました。","Session cancelled.")+" · "+g.venue);
      if (g.slots.some(slot=>slot.start>Date.now() && slot.start-Date.now()<=86400000))
        notices.push(meta(txt("練習会中止","Session cancelled")+" · "+esc(g.venue)+" · "+dayLabel(g.date)));
      continue;
    }
    current.add(g.id);
    for (const slot of g.slots) {
      if (slot.mine!=="offered" || !slot.offerUntil || slot.offerUntil<=Date.now()) continue;
      const text=announceOffer(g.venue,slot);
      if (route()!=="home" && route()!=="welcome" && route()!=="session/"+g.id)
        notices.push(link(esc(text),"home","link"));
    }
  }
  activePlaceBookings=current;
  for (const x of expired) {
    const text=txt("期限切れの空き枠","Offer expired")+" · "+x.venue+" · "+x.court;
    if (Date.now()-x.expired<60000) notifyPlaceOnce("expired-"+x.entry,text);
    if (["home","welcome"].includes(route())) notices.push(meta(esc(text)));
  }
  const el=document.querySelector("#place-updates");
  if (el) {
    const html=notices.join("");
    if (el._last!==html) { el.innerHTML=html; el._last=html; }
  }
}
function mountPlaceUpdates() {
  clearInterval(placePoll);
  const main=document.querySelector("#main");
  main.insertAdjacentHTML("afterbegin",'<aside id="place-updates" aria-live="polite"></aside>');
  const version=++placeUpdateVersion;
  async function poll() {
    if (document.hidden && !placeAlertsOn()) return;
    if (document.querySelector("#my-live-games") && !document.hidden && !document.querySelector("dialog[open]") && route()!=="play") return;
    try {
      const {items,expired}=await liveFetch("games/mine");
      if (version===placeUpdateVersion) placeUpdates(items,expired);
    } catch {} // An offline tab will retry when connected.
  }
  if (!["home","play","welcome"].includes(route())) poll();
  placePoll=setInterval(poll,20000);
}
