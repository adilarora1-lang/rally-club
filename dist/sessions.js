"use strict";
const sessionAction = (action, label, cls="", slot="") =>
  '<button type="button" class="btn '+cls+'" data-session-action="'+action+'" data-slot="'+slot+'">'+label+'</button>';
function sessionField(label, input) {return '<label class="field">'+label+input+'</label>';}
function sessionSlotForm() {
  return '<fieldset class="sessionSlot"><legend>'+txt("コート枠","Court slot")+'</legend><div class="grid2">' +
    sessionField(txt("コート名・番号","Court name or number"),'<input name="court" required maxlength="60">') +
    sessionField(txt("開始時刻（日本時間）","Start time (Tokyo)"),'<input type="time" name="hour" value="09:00" required>') +
    sessionField(txt("時間（分）","Duration (minutes)"),'<input type="number" name="duration" value="60" min="15" max="720" required>') +
    sessionField(txt("募集人数","Places to offer"),'<input type="number" name="capacity" value="4" min="1" max="100" required>') +
    sessionField(txt("参加費（円／人）","Fee per player (¥)"),'<input type="number" name="fee" value="0" min="0" max="100000" required>') +
    sessionField(txt("レベル","Level"),'<select name="level">'+options([["",txt("すべてのレベル","All levels")],...levelOptions()],"")+'</select>')+
    '</div>'+sessionAction("remove-slot",txt("この枠を削除","Remove slot"),"small")+'</fieldset>';
}
function sessionCreatePage(repeat = false) {
  return (repeat ? "" : heading(txt("合同練習を募集","Create a shared session"),meta(txt("複数のコートと時間帯を1つのリンクで募集できます。","Invite everyone with one link. Each player picks a court and time.")))+
    '<div class="actions">'+link(txt("キャンセル待ちのデモを見る","Try the waitlist demo"),"session/demo","link")+'</div>')+'<form id="session-create" class="card pad stack" data-key="'+crypto.randomUUID()+'"><div class="grid2">'+
    sessionField(txt("練習会名","Session name"),'<input name="title" required maxlength="80">')+
    sessionField(txt("開催日","Session date"),'<input type="date" name="date" min="'+tokyoToday()+'" value="'+defaultGameDate()+'" required>')+
    sessionField(txt("会場","Venue"),'<input name="venue" required maxlength="80">')+
    sessionField(txt("主催者名","Host display name"),'<input name="hostName" value="'+esc(currentPlayer?.name || "")+'" required maxlength="40">')+
    '</div>'+sessionField(txt("集合場所・連絡事項","Meeting point or instructions"),'<input name="meeting" maxlength="160">')+
    '<h2>'+txt("コートと時間帯","Courts and times")+'</h2>'+meta(txt("主催者の分も予約する場合は、公開後に自分で参加してください。","Places are available to book. If you’re playing, reserve your own place after publishing."))+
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
    for (const input of fieldset.querySelectorAll("[name]"))
      input.value = input.name === "duration" ? (slot.end-slot.start)/60000 : slot[input.name];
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
  const roster=s.host && slot.roster.length ? '<details data-roster="'+slot.id+'"><summary>'+txt("参加者・順番を見る","View players and queue")+
    ' ('+slot.roster.length+')</summary><ol>'+slot.roster.map(e=>'<li>'+esc(e.name)+' · '+(e.status==="offered"?txt("返答待ち","Place offered"):labels[e.status])+
      (e.position?" #"+e.position:"")+'</li>').join("")+'</ol></details>' : "";
  return '<article class="card pad stack sessionChoice" data-court-slot="'+slot.id+'"><div class="spread wrap"><h3>'+esc(slot.court)+'</h3><strong class="slotBadge">'+line+
    '</strong></div><strong>'+slot.hour+'–'+end+nextDay+'</strong>'+meta((slot.level?lvl(slot.level):txt("全レベル","All levels"))+" · ¥"+slot.fee.toLocaleString()+" · "+
    txt("定員 "+slot.capacity,slot.capacity+(slot.capacity===1?" place":" places"))+" · "+txt("待ち "+slot.waiting+"人",slot.waiting+" waiting"))+
    '<div class="actions">'+controls+'</div>'+roster+'</article>';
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
    no_offer:["まだ順番が来ていません。","This place is not available to accept yet."],
    invalid_session:["開催日、枠の時間、人数、レベルを確認してください。","Check the session date, slot times, places and levels."]};
  return messages[e.message]?txt(...messages[e.message]):liveError(e.message);
}
let sessionPoll, sessionVersion=0;
function mountCourtSession() {
  clearInterval(sessionPoll);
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
  el._session=s;
  const url=location.origin+location.pathname+"?outing="+s.id;
  if (!el.querySelector(".sessionChoices")) {
    el.innerHTML=heading(esc(s.title),meta(dayLabel(s.date)+" · "+esc(s.venue)+" · "+txt("主催","Host")+" "+esc(s.hostName)))+
      (typeof s.booked === "boolean" ? meta(s.booked ? txt("コート確保済","Court booked") : txt("コート未定","Court pending")) : "")+
      (s.meeting?'<p>'+esc(s.meeting)+'</p>':"")+
      '<div class="actions"><a class="btn primary" target="_blank" rel="noopener noreferrer" href="https://social-plugins.line.me/lineit/share?url='+encodeURIComponent(url)+'">'+
      txt("LINEで共有","Share on LINE")+'</a>'+sessionAction("copy",txt("招待リンクをコピー","Copy invite link"))+
      '<span class="repeatSession"></span>'+'</div><section class="section stack"><h2>'+txt("コートと時間を選ぶ","Pick a court and time")+
      '</h2>'+meta(txt("満員の場合は先着順でキャンセル待ちになります。空きが出たら、このページで参加を確定してください。","If a slot fills up, you join its waitlist in order. Reopen this link to check your position and accept an offered place."))+
      sessionField(txt("主催者に表示する名前","Name for the host"),'<input id="session-player" maxlength="40" autocomplete="nickname" value="'+esc(currentPlayer?.name || "")+'">')+
      '<p role="status" class="sessionFeedback"></p><div class="sessionChoices"></div><div class="sessionManage actions"></div></section><section class="section stack"><h2>'+txt("練習会の動画","Session footage")+'</h2><div class="sessionVideos stack"></div></section>';
  }
  const repeat=el.querySelector(".repeatSession");
  if (s.host && !repeat.firstChild) repeat.innerHTML=sessionAction("repeat",txt("この練習会を再募集","Repeat session"));
  if (!s.host) repeat.replaceChildren();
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
    const slot={};for(const input of field.querySelectorAll("[name]"))slot[input.name]=input.type==="number"?Number(input.value):input.value;
    return slot;
  });
  const button=f.querySelector("button:not([type])");if(button.disabled)return;button.disabled=true;
  try {
    await liveFetch("session");
    const result=await liveFetch("sessions",{title:val.title,date:val.date,venue:val.venue,meeting:val.meeting,hostName:val.hostName,requestKey:f.dataset.key,slots,
      repeatOf:f.dataset.repeat,confirmed:!!val.confirmed,visibility:"unlisted",
      booked:f.dataset.repeat ? val.courtStatus==="booked" : undefined});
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
  if(action==="cancel" && !confirm(txt("この練習会を中止しますか？","Cancel this session for everyone?")))return;
  delete feedback.dataset.joinedSlot;
  el.dataset.saving="1";++sessionVersion;b.disabled=true;
  try{
    const index=Number(b.dataset.slot);
    const s=await liveFetch("sessions/"+el.dataset.id+"/"+action,{slot:index,entry:el._session.slots[index]?.entry,name:input.value.trim()});
    if (el.isConnected) {
      if (action === "join") feedback.dataset.joinedSlot = b.dataset.slot;
      else feedback.textContent = txt("更新しました","Updated");
      drawCourtSession(el, s);
    }
  }catch(err){if(el.isConnected)feedback.textContent=sessionMessage(err);}
  finally{delete el.dataset.saving;b.disabled=false;if(el.isConnected)reloadCourtSession(el);}
});
