"use strict";
const sessionAction = (action, label, cls="", slot="") =>
  '<button type="button" class="btn '+cls+'" data-session-action="'+action+'" data-slot="'+slot+'">'+label+'</button>';
function sessionField(label, input) {return '<label class="field">'+label+input+'</label>';}
function sessionVenueFields() {
  const wards=[...new Map(tokyoCourts.map(([name,roman])=>[name,roman]))];
  return sessionField(txt("区で施設を絞る","Filter venues by ward"),
    '<select data-session-ward>'+options([["",txt("東京23区すべて","All 23 Tokyo wards")],...wards.map(([n,r])=>[n,txt(n,r+" · "+n)])],"")+'</select>')+
    sessionField(txt("会場","Venue"),'<input name="venue" list="session-directory" required maxlength="80" placeholder="'+
      txt("候補から選択、または入力","Choose or type a venue")+'"><datalist id="session-directory">'+courtOptions("")+'</datalist>');
}
document.addEventListener("change",e=>{
  if (e.target.matches("[data-session-ward]"))
    e.target.form.querySelector("#session-directory").innerHTML=courtOptions(e.target.value);
});
function sessionFormat(value) {
  return value==="practice" ? txt("練習","Practice") : fmt(value);
}
function offerDeadline(ms) {
  if (!ms) return "";
  const time=new Intl.DateTimeFormat(txt("ja-JP","en-GB"),{timeZone:"Asia/Tokyo",month:"short",day:"numeric",
    hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(ms);
  return txt("返答期限 "+time+"（日本時間）","Respond by "+time+" JST");
}
function sessionSlotForm() {
  return '<fieldset class="sessionSlot"><legend>'+txt("コート枠","Court slot")+'</legend><div class="grid2">' +
    sessionField(txt("コート名・番号","Court name or number"),'<input name="court" required maxlength="60">') +
    sessionField(txt("開始時刻（日本時間）","Start time (Tokyo)"),'<input type="time" name="hour" value="09:00" required>') +
    sessionField(txt("時間（分）","Duration (minutes)"),'<input type="number" name="duration" value="60" min="15" max="720" required>') +
    sessionField(txt("種目","Format"),'<select name="format">'+options(["doubles","singles","practice"].map(f=>[f,sessionFormat(f)]),"doubles")+'</select>')+
    sessionField(txt("定員（主催者を含む）","Total places (including you if playing)"),'<input type="number" name="capacity" value="4" min="1" max="100" required>') +
    sessionField(txt("参加費（円／人）","Fee per player (¥)"),'<input type="number" name="fee" value="0" min="0" max="100000" required>') +
    sessionField(txt("レベル","Level"),'<select name="level">'+options([["",txt("すべてのレベル","All levels")],...levelOptions()],"")+'</select>')+
    '</div><label class="checkLine"><input type="checkbox" name="reserveSelf">'+txt("この枠に自分も参加する","Reserve one place for me")+'</label>'+sessionAction("remove-slot",txt("この枠を削除","Remove slot"),"small")+'</fieldset>';
}
function sessionCreatePage(repeat = false) {
  return (repeat ? "" : heading(txt("合同練習を募集","Create a shared session"),meta(txt("複数のコートと時間帯を1つのリンクで募集できます。","Invite everyone with one link. Each player picks a court and time.")))+
    '<div class="actions">'+link(txt("キャンセル待ちのデモを見る","Try the waitlist demo"),"session/demo","link")+'</div>')+'<form id="session-create" class="card pad stack" data-key="'+crypto.randomUUID()+'"><div class="grid2">'+
    sessionField(txt("練習会名","Session name"),'<input name="title" required maxlength="80">')+
    sessionField(txt("開催日","Session date"),'<input type="date" name="date" min="'+tokyoToday()+'" value="'+defaultGameDate()+'" required>')+
    sessionVenueFields()+
    sessionField(txt("主催者名","Host display name"),'<input name="hostName" value="'+esc(currentPlayer?.name || "")+'" required maxlength="40">')+
    (repeat ? "" : sessionField(txt("コートの予約状況","Court reservation"),'<select name="courtStatus">'+options([
      ["pending",txt("未確保","Not booked yet")],["booked",txt("確保済み","Booked")]],"pending")+'</select>'))+
    '</div>'+meta(txt("施設の予約は別途必要です。招待はリンク限定です。","Book the facility separately. This invitation is link-only."))+
    sessionField(txt("集合場所・連絡事項","Meeting point or instructions"),'<input name="meeting" maxlength="160">')+
    '<h2>'+txt("コートと時間帯","Courts and times")+'</h2>'+meta(txt("参加する枠を選ぶと定員から1人分を確保します。","Choose the slots you’ll play in. Each uses one place."))+
    '<div id="session-fields" class="stack">'+sessionSlotForm()+'</div><div class="actions">'+sessionAction("add-slot",txt("コート枠を追加","Add another court or time"))+
    '</div>'+(repeat ? repeatChecks(true) : "")+'<div class="actions"><button class="btn primary">'+txt("招待リンクを作成","Create invitation link")+'</button></div><p role="status"></p></form>';
}
function repeatSession(s) {
  if (!s.host) return;
  block(txt("練習会を再募集","Repeat session"),sessionCreatePage(true));
  const form = $("#session-create");
  fillRepeat(form,s,["title","venue","hostName","meeting"]);
  const fields = form.querySelector("#session-fields");
  fields.innerHTML = s.slots.map(() => sessionSlotForm()).join("");
  [...fields.children].forEach((fieldset,i) => {
    const slot = s.slots[i];
    for (const input of fieldset.querySelectorAll("[name]")) {
      if (input.type==="checkbox") input.checked=false;
      else if (input.name==="format") input.value=slot.format || "practice";
      else input.value=input.name==="duration" ? (slot.end-slot.start)/60000 : slot[input.name];
    }
  });
}
const sessionLabels = () => ({
  confirmed:txt("参加確定","Confirmed"), waiting:txt("キャンセル待ち","Waitlisted"),
  offered:txt("空き枠を確保中","A place is held for you")
});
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
    else if (mine) controls=(mine==="offered"?sessionAction("accept",txt("参加を確定","Accept place"),"primary",slot.id):"")+
      sessionAction(mine==="offered" && slot.entry ? "decline" : "leave",
        mine==="confirmed" ? txt("自分の参加を取り消す","Cancel my place") :
          mine==="offered" ? txt("辞退する","Decline") : txt("順番を辞退","Leave waitlist"),"small",slot.id);
    else if (busy) controls=meta(txt("この時間帯は他の枠を選択済みです。変更するには先にその枠を取り消してください。","You have another slot at this time. Leave it first to switch."));
    else controls=sessionAction("join",slot.open?txt("この枠に参加","Reserve a place"):txt("キャンセル待ちに登録","Join waitlist"),"primary",slot.id);
  }
  let publish="";
  if (!closed && s.host && slot.format && typeof s.booked==="boolean") {
    if (slot.spareToken) publish=sessionAction("revoke",txt("公開募集を取り下げる","Withdraw public place"),"small",slot.id);
    else if (slot.open && !s.slots.some(x=>x.spareToken && !x.closed))
      publish=sessionAction("publish",txt("空き1枠を公開募集","List one place publicly"),"small",slot.id);
  }
  const roster=s.host && slot.roster.length ? '<details data-roster="'+slot.id+'"><summary>'+txt("参加者・順番を見る","View players and queue")+
    ' ('+slot.roster.length+')</summary><ol>'+slot.roster.map(e=>'<li>'+esc(e.name)+' · '+(e.status==="offered"?txt("返答待ち","Place offered"):labels[e.status])+
      (e.position?" #"+e.position:"")+(e.offerUntil?" · "+offerDeadline(e.offerUntil):"")+'</li>').join("")+'</ol></details>' : "";
  return '<article class="card pad stack sessionChoice" data-court-slot="'+slot.id+'"><div class="spread wrap"><h3>'+esc(slot.court)+'</h3><strong class="slotBadge">'+line+
    '</strong></div><strong>'+slot.hour+'–'+end+nextDay+'</strong>'+meta((slot.format?sessionFormat(slot.format)+" · ":"")+(slot.level?lvl(slot.level):txt("全レベル","All levels"))+" · ¥"+slot.fee.toLocaleString()+" · "+
    txt("定員 "+slot.capacity,slot.capacity+(slot.capacity===1?" place":" places"))+" · "+txt("待ち "+slot.waiting+"人",slot.waiting+" waiting"))+
    (!closed && slot.offerUntil?'<strong class="placeDeadline">'+offerDeadline(slot.offerUntil)+'</strong>':"")+
    '<div class="actions">'+controls+'</div>'+roster+(publish?'<div class="spareControls">'+publish+'</div>':"")+'</article>';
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
  const messages={court_conflict:["同じコートの時間が重なっています。","Two slots overlap on the same court."],
    overlap_or_closed:["選択した時間が重なっているか、受付が終了しました。","You already picked an overlapping slot, or booking has closed."],
    claim_conflict:["同じ時間帯のアカウント予約を確認してください。","Check your account for an overlapping booking before linking."],
    no_offer:["期限切れ、または現在返答できない枠です。","This offer has expired or is no longer available."],
    invalid_session:["開催日、枠の時間、人数、レベルを確認してください。","Check the session date, slot times, places and levels."]};
  return messages[e.message]?txt(...messages[e.message]):liveError(e.message);
}
let sessionPoll, sessionVersion=0;
function mountCourtSession() {
  clearInterval(sessionPoll);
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
  const url=location.origin+location.pathname+"?outing="+s.id;
  if (!el.querySelector(".sessionChoices")) {
    el.innerHTML=heading(esc(s.title),meta(dayLabel(s.date)+" · "+esc(s.venue)+" · "+txt("主催","Host")+" "+esc(s.hostName)))+
      (typeof s.booked === "boolean" ? meta(s.booked ? txt("コート確保済","Court booked") : txt("コート未定","Court pending")) : "")+
      (s.meeting?'<p>'+esc(s.meeting)+'</p>':"")+
      '<div class="actions"><a class="btn primary" target="_blank" rel="noopener noreferrer" href="https://social-plugins.line.me/lineit/share?url='+encodeURIComponent(url)+'">'+
      txt("LINEで共有","Share on LINE")+'</a>'+sessionAction("copy",txt("招待リンクをコピー","Copy invite link"))+
      '<span class="repeatSession"></span>'+'</div><section class="section stack"><h2>'+txt("コートと時間を選ぶ","Pick a court and time")+
      '</h2>'+meta(txt("満員の場合は先着順です。空き枠は30分間（開始時刻まで）確保され、辞退・期限切れで次の人に移ります。","Full slots have an ordered waitlist. Accept within 30 minutes or before play starts, whichever comes first. Declining or missing the deadline passes the place on."))+
      placeAlertControls()+
      sessionField(txt("主催者に表示する名前","Name for the host"),'<input id="session-player" maxlength="40" autocomplete="nickname" value="'+esc(currentPlayer?.name || "")+'">')+
      '<p role="status" class="sessionFeedback"></p><div class="sessionChoices"></div><div class="sessionManage actions"></div></section><section class="section stack"><h2>'+txt("練習会の動画","Session footage")+'</h2><div class="sessionVideos stack"></div></section>';
  }
  const repeat=el.querySelector(".repeatSession");
  if (s.host && !repeat.firstChild) repeat.innerHTML=sessionAction("repeat",txt("この練習会を再募集","Repeat session"));
  if (!s.host) repeat.replaceChildren();
  if(s.host && !s.guestHost && s.signedIn && !s.cancelled && s.slots.some(slot=>!slot.closed)) {
    if(!repeat.querySelector("[data-progress]")) repeat.insertAdjacentHTML("beforeend",inviteGroupButton("session",s.id));
  } else repeat.querySelector("[data-progress]")?.remove();
  updateSessionFeedback(el.querySelector(".sessionFeedback"), s);
  const choices=el.querySelector(".sessionChoices"), html=(s.cancelled?'<h3>'+txt("練習会は中止です","Session cancelled")+'</h3>':"")+s.slots.map(slot=>sessionSlotCard(s,slot)).join("");
  if (el._slotHtml!==html) {
    const opened=[...choices.querySelectorAll("details[open]")].map(d=>d.dataset.roster);
    choices.innerHTML=html;el._slotHtml=html;
    for (const d of choices.querySelectorAll("details")) d.open=opened.includes(d.dataset.roster);
  }
  const clips=(s.videos || []).map(v=>link(esc(v.title)+" · "+time(v.duration),"watch/"+v.id,"link")).join("");
  const videoHtml=(clips || meta(txt("共有された動画はここに表示されます。","Footage shared with this session will appear here.")))+
    (!s.cancelled && (s.host || s.slots.some(slot=>slot.mine==="confirmed" && !slot.guestEntry))
      ? sessionAction("review-video",txt("試合動画を追加","Add match footage")) : "");
  if (el._videoHtml!==videoHtml) {el.querySelector(".sessionVideos").innerHTML=videoHtml;el._videoHtml=videoHtml;}
  const manage=el.querySelector(".sessionManage");
  const buttons=(s.host && !s.cancelled ? sessionAction("cancel",txt("練習会全体を中止","Cancel for everyone"),"small"):"")+
    (s.guestHost ? sessionAction("claim-host",txt("主催権をアカウントに追加","Link session to my account")):"")+
    (!s.signedIn ? '<a class="link" target="_top" href="/signin-with-chatgpt?return_to='+encodeURIComponent("/#session/"+s.id)+'">'+txt("他の端末でも管理するにはログイン","Sign in to manage across devices")+'</a>':"");
  if(el._manageHtml!==buttons){manage.innerHTML=buttons;el._manageHtml=buttons;}
}
document.addEventListener("submit",async e=>{
  const f=e.target;if(f.id!=="session-create")return;e.preventDefault();
  const val=Object.fromEntries(new FormData(f));
  const slots=[...f.querySelectorAll(".sessionSlot")].map(field=>{
    const slot={};for(const input of field.querySelectorAll("[name]"))slot[input.name]=input.type==="checkbox"?input.checked:input.type==="number"?Number(input.value):input.value;
    return slot;
  });
  const button=f.querySelector("button:not([type])");if(button.disabled)return;button.disabled=true;
  try {
    await liveFetch("session");
    const result=await liveFetch("sessions",{title:val.title,date:val.date,venue:val.venue,meeting:val.meeting,hostName:val.hostName,requestKey:f.dataset.key,slots,
      repeatOf:f.dataset.repeat,confirmed:!!val.confirmed,visibility:"unlisted",
      booked:val.courtStatus==="booked"});
    if (f.isConnected && (!f.dataset.repeat || $("#dialog").open)) closeAndGo("session/"+result.id);
  } catch(err){f.querySelector("[role=status]").textContent=sessionMessage(err);}
  finally{button.disabled=false;}
});
document.addEventListener("click",async e=>{
  const b=e.target.closest("[data-session-action]");if(!b)return;
  if (b.closest("#session-demo")) {changeDemoBooking(b.dataset.sessionAction);return;}
  const action=b.dataset.sessionAction,fields=document.querySelector("#session-fields");
  if(action==="add-slot"){if(fields.children.length<40) {fields.insertAdjacentHTML("beforeend",sessionSlotForm());fields.lastElementChild.querySelector("input").focus();}return;}
  if(action==="remove-slot"){if(fields.children.length>1)b.closest("fieldset").remove();return;}
  const el=b.closest("#court-session");if(!el || el.dataset.saving)return;
  if(action==="repeat"){repeatSession(el._session);return;}
  if(action==="review-video"){studioUpload(false,el.dataset.id);return;}
  if(action==="refresh"){reloadCourtSession(el);return;}
  if(action==="copy"){
    const url=location.origin+location.pathname+"?outing="+el.dataset.id;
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
  if(action==="cancel" && !confirm(txt("この練習会を中止しますか？","Cancel this session for everyone?")))return;
  delete feedback.dataset.joinedSlot;
  el.dataset.saving="1";++sessionVersion;b.disabled=true;
  try{
    const index=Number(b.dataset.slot);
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
async function mountSparePlaces(rootElement) {
  if (!rootElement) return;
  const fallback=document.querySelector("#product-spares-fallback");
  if (fallback && fallback!==rootElement) fallback.remove();
  const filters=typeof gameFilters==="undefined"?{}:gameFilters;
  const params=new URLSearchParams(filters);
  if (filters.weekend) {
    params.delete("date");
    for (const d of weekendDates(tokyoToday())) params.append("date",d);
  }
  const version=rootElement._spareVersion=(rootElement._spareVersion||0)+1;
  try {
    const {items}=await liveFetch("sessions/spares?"+params);
    if (!rootElement.isConnected || version!==rootElement._spareVersion) return;
    rootElement.innerHTML=items.length ? `<section class="section stack spareResults">
      <h2>${txt("合同練習の空き枠","Spare places in shared sessions")}</h2>
      ${items.map(p=>`<article class="card pad stack spareCard">
        ${spareDetails(p)}
        <form class="spareForm stack" data-token="${p.token}">
          ${sessionField(txt("主催者に表示する名前","Name for the host"),'<input name="player" required maxlength="40" autocomplete="nickname" value="'+esc(currentPlayer?.name||"")+'">')}
          <button class="btn primary">${txt("残り1枠に参加","Reserve one place")}</button>
          <span role="status"></span>
        </form></article>`).join("")}</section>`:"";
  } catch {
    if (version===rootElement._spareVersion)
      rootElement.innerHTML=meta(txt("空き枠を読み込めませんでした。","Couldn’t load spare places."));
  }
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
      go("home");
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
  finally { button.disabled=false; await loadMyGames(); }
});

// Use only local notifications. No third-party push service, player names
// or invitation links on the lock screen. The preference belongs to this browser.
function placeAlertsOn() {
  try { return window.Notification?.permission==="granted" && localStorage.getItem("rally-place-alerts")==="on"; }
  catch { return false; }
}
function placeAlertControls() {
  const allowed=window.isSecureContext && window.Notification && Notification.permission!=="denied";
  return '<div class="placeAlerts">'+meta(txt("ゲストも利用できます。このサイトを開いている間だけ空き枠を確認します。オフライン・タブ終了・端末の休止中は通知できません。",
    "Guests included. Alerts work while Rally Club is open and connected. Check Home after closing the tab or if your device sleeps."))+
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
  if (route()==="play" && !main.querySelector("#spare-places,[data-spare-places]")) {
    const list=main.querySelector("#public-games");
    if (list) {
      list.insertAdjacentHTML("afterend",'<div id="product-spares-fallback"></div>');
      mountSparePlaces(list.nextElementSibling);
    }
  }
}
