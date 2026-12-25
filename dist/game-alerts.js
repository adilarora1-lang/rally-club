"use strict";
// Saved searches are independent of player discovery and public profiles.
let gameAlertTimer,alertGeneration=0;
function alertButton(action,label,style="") {
  return `<button type="button" class="btn small ${style}" data-alert-action="${action}">${label}</button>`;
}
async function gameAlertRequest(action,extra={}) {
  const data=await liveFetch("profiles/game-alerts",action?{action,scope:finderOwner,...extra}:undefined);
  if (data.scope!==finderOwner) throw Error("account_changed");
  return data;
}
function pushSupported() {
  return !!(window.isSecureContext && navigator.serviceWorker && window.PushManager && window.Notification);
}
async function localPush() {
  if (!pushSupported()) return null;
  const reg=await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}
async function deviceId(subscription) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(subscription.endpoint));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
}
async function enableDevice() {
  // Request permission directly from the player's tap, including on iOS.
  if (await Notification.requestPermission()!=="granted") throw Error("permission");
  const {publicKey}=await gameAlertRequest("key");
  const applicationServerKey=Uint8Array.from(atob(publicKey.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
  await navigator.serviceWorker.register("/push-worker.js",{scope:"/"});
  const reg=await Promise.race([navigator.serviceWorker.ready,
    new Promise((_,reject)=>setTimeout(()=>reject(Error("timeout")),12000))]);
  const previous=await reg.pushManager.getSubscription();
  const sub=previous || await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
  try {
    return await gameAlertRequest("subscribe",{subscription:sub.toJSON(),lang,test:true});
  } catch(e) {
    if (!previous) await sub.unsubscribe().catch(()=>{});
    throw e;
  }
}
async function deviceControls(data) {
  const ios=/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1);
  if (ios && !navigator.standalone && !matchMedia("(display-mode: standalone)").matches)
    return meta(txt("iPhone・iPadではSafariの共有メニューから「ホーム画面に追加」を選択。追加したアプリを開き、同じアカウントでログインして通知をオンにしてください。",
      "On iPhone or iPad, open Safari, tap Share → Add to Home Screen, then open Rally Club from there. Sign in with the same account and enable notifications here."));
  if (!pushSupported()) return meta(txt("このブラウザではアプリ内通知のみ利用できます。","This browser supports in-app alerts only."));
  if (Notification.permission==="denied") return meta(txt("端末やブラウザの設定でRally Clubの通知を許可してください。","Allow notifications for Rally Club in browser or device settings."));
  const sub=await localPush().catch(()=>null);
  const active=sub && data.devices.includes(await deviceId(sub));
  return meta(txt("サイトを閉じていても通知します。ロック画面には場所や時刻を表示しません。","Get notified even when Rally Club is closed. Your location and playing times stay off the lock screen."))+
    (active ? alertButton("device-off",txt("この端末の通知を停止","Turn off this device")) :
      alertButton("device-on",txt("通知をオンにしてテスト送信","Enable on this device & send a test"),"primary"));
}
function renderAlertList(root,data) {
  const list=root.querySelector("[data-alert-list]");
  if (!list || list.contains(document.activeElement) || list.querySelector(".spareForm button:disabled")) return;
  const html=`<div class="sectionhead wrap"><h2>${txt("条件に合う新着募集","Matching games")}</h2>
    ${data.unread ? alertButton("read",txt("すべて既読にする","Mark all as read")) : ""}</div>`+
    (data.items.length ? data.items.map(item=>
      `<div>${item.unread?`<strong class="alertNew">${txt("新着","New")}</strong>`:""}${publicGameRow(item)}</div>`).join("") :
      meta(txt("通知をオンにしてから、条件に合う空きのある新着募集はまだありません。","No new games with open places yet. Only matches posted after you turn alerts on appear here.")));
  if(list._html===html) return;
  const drafts=new Map([...list.querySelectorAll(".spareForm")].map(form=>[form.dataset.token,form.elements.player.value]));
  list.innerHTML=html;
  list._html=html;
  list.dataset.seq=String(data.items[0]?.seq||0);
  for(const form of list.querySelectorAll(".spareForm"))
    if(drafts.has(form.dataset.token)) form.elements.player.value=drafts.get(form.dataset.token);
}
async function showGameAlerts(root,data) {
  if (!data.saved) {
    root.innerHTML=meta(txt("まず募集検索で条件を保存してください。","Save your preferences in Find a game first."))+link(txt("条件を選ぶ","Choose preferences"),"play");
    return;
  }
  const preset=await finderPreset();
  const devices=data.enabled?await deviceControls(data):"";
  if(!root.isConnected) return;
  root.innerHTML=`<section class="card pad stack">
    <h2>${txt("保存した条件","Your saved search")}</h2>
    <strong>${esc(presetSummary(preset))}</strong>
    ${meta(txt("条件に合う空きのある新着募集をお知らせします。自分の募集や参加済みの枠は除きます。プロフィールは非公開のままで利用できます。",
      "Get alerts for new public listings with open places. We skip your own games and spots you’ve joined. Your profile can stay private."))}
    <div class="actions">${data.enabled?alertButton("off",txt("全端末で通知を停止","Turn off all saved search alerts")):
      alertButton("on",txt("アプリ内通知をオン","Turn on game alerts"),"primary")}
    ${link(txt("条件を編集","Edit preferences"),"play?editSaved=1","link")}</div>
    ${data.enabled?`<div class="alertDevice stack"><h3>${txt("端末への通知","Device notifications")}</h3>${devices}</div>`:""}
    <div role="status"></div></section>
    ${data.enabled?'<section data-alert-list class="games"></section>':""}`;
  renderAlertList(root,data);
  root.onclick=async event=>{
    const button=event.target.closest("[data-alert-action]");
    if (!button || button.disabled || root.dataset.busy) return;
    const action=button.dataset.alertAction;
    if(action==="off" && !confirm(txt("全端末で保存した条件の通知を停止しますか？検索条件は残ります。","Stop saved search alerts on all devices? Your preferences will stay saved."))) return;
    button.disabled=true;
    root.dataset.busy="1";
    const status=root.querySelector("[role=status]");
    status.textContent=txt("更新中…","Updating…");
    try {
      let next;
      if(action==="device-on") next=await enableDevice();
      else if(action==="device-off") {
        const sub=await localPush();
        next=sub?await gameAlertRequest("device-off",{endpoint:sub.endpoint}):await gameAlertRequest();
        if(sub) await sub.unsubscribe().catch(()=>{});
      } else next=await gameAlertRequest(action,action==="read"?{seq:Number(root.querySelector("[data-alert-list]").dataset.seq)}:{});
      if (!root.isConnected) return;
      await showGameAlerts(root,next);
      toast(action==="device-on"?txt("テスト通知を送信しました。","Test sent. Check your notifications."):
        action==="on"?txt("アプリ内通知をオンにしました。","In-app game alerts enabled."):txt("更新しました。","Updated."));
    } catch(e) {
      status.textContent=e.message==="push_unavailable"?txt("テスト送信に失敗しました。アプリ内通知は有効です。","The test couldn’t be sent. In-app alerts are still on."):
        e.message==="device_limit"?txt("登録できる端末は5台までです。","You can register up to five devices."):
        action==="device-on"?txt("端末とブラウザで通知を許可して再試行してください。アプリ内通知は有効です。","Check device and browser permissions and try again. In-app alerts are still on."):
        txt("更新できませんでした。ページを再読み込みしてください。","Couldn’t update alerts. Reload and try again.");
    } finally {
      delete root.dataset.busy;
      button.disabled=false;
    }
  };
}
function mountGameAlerts() {
  clearTimeout(gameAlertTimer);
  const generation=++alertGeneration,root=$("#game-alerts");
  document.querySelector("#game-alert-banner")?.remove();
  if (!root && !["home","play","welcome"].includes(route())) return;
  if (!finderOwner || finderOwner==="guest") {
    if(root) root.innerHTML=`<section class="card pad stack">
      ${meta(txt("ログインして検索条件をアカウントに保存すると新着通知を受け取れます。公開プロフィールは不要です。","Sign in and save your preferences to your account for game alerts. No public profile needed."))}
      <a href="/signin-with-chatgpt?return_to=%2F%23alerts" target="_top" class="btn primary">${txt("ChatGPTでログイン","Continue with ChatGPT")}</a></section>`;
    return;
  }
  if(!root) $("#main").insertAdjacentHTML("afterbegin",'<div id="game-alert-banner" role="status"></div>');
  let enabled;
  async function poll() {
    if (generation!==alertGeneration) return;
    try {
      if ((document.hidden && enabled!==undefined) || root?.dataset.busy) return;
      const data=await gameAlertRequest();
      if(generation!==alertGeneration || root?.dataset.busy) return;
      if(root) {
        if (enabled!==data.enabled || !root.querySelector("[data-alert-list]")) await showGameAlerts(root,data);
        else renderAlertList(root,data);
      } else {
        const banner=$("#game-alert-banner");
        if (banner) banner.innerHTML=data.unread?link(txt("条件に合う新着募集 "+data.unread+"件",data.unread+(data.unread===1?" new matching game":" new matching games")),"alerts","btn small primary"):"";
      }
      enabled=data.enabled;
    } catch {
      if(root && generation===alertGeneration) root.innerHTML=meta(txt("通知を読み込めませんでした。","Couldn’t load game alerts."))+alertButton("retry",txt("再試行","Retry"));
      if (root && generation===alertGeneration) root.onclick=mountGameAlerts;
      if (!root && generation===alertGeneration) $("#game-alert-banner")?.replaceChildren();
    } finally {
      if (generation===alertGeneration && (root || enabled!==false)) gameAlertTimer=setTimeout(poll,60000);
    }
  }
  poll();
}
