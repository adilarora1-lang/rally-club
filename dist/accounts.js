"use strict";
let playerSignedIn = false;
let currentPlayer = null;
function setCurrentPlayer(data) {
  const scope = data.signedIn ? data.library : "guest";
  if (recordings && scope !== recordings.scope) {
    // The account can change in another tab before this tab navigates.
    state.uploads = [];
    recordings = null;
    loadRecordingLibrary(data);
  }
  playerSignedIn = data.signedIn;
  currentPlayer = data.profile || null;
  const form = document.querySelector("#gameform");
  if (currentPlayer && form) {
    for (const [key, value] of [["hostName", currentPlayer.name], ["level", tennisLevel(currentPlayer.level)]]) {
      if (value && !form.elements[key].dataset.edited) form.elements[key].value = value;
    }
  }
  const guest = document.querySelector("#livejoin [name=name]");
  if (guest && currentPlayer && !guest.value && !guest.dataset.edited) guest.value = currentPlayer.name;
}

document.addEventListener("input", ({target}) => {
  if (["gameform", "livejoin"].includes(target.form?.id)) target.dataset.edited = "1";
});
const accountLabel = () =>
  playerSignedIn ? txt("アカウント", "Account") : txt("ログイン", "Log in");
// Guest favourites stay in this browser. An authenticated player's preset is
// separate from both recent filters and the opt-in availability profile.
const guestPlacesKey = "rally-finder-places";
let pendingPlaceSave;
async function finderPreset(preset) {
  if (!finderOwner) throw Error("unknown_account");
  if (finderOwner==="guest") {
    if (!preset) {
      const value=JSON.parse(localStorage.getItem(guestPlacesKey) || "[]");
      return Array.isArray(value) ? {places:value} : value;
    }
    if (preset.places.length || preset.preferences) localStorage.setItem(guestPlacesKey,JSON.stringify(preset));
    else localStorage.removeItem(guestPlacesKey);
    return preset;
  }
  const result=await liveFetch("profiles/places",preset ? {scope:finderOwner,...preset} : undefined);
  if (result.scope!==finderOwner) throw Error("account_changed");
  return result;
}
function presetSummary({places,preferences}) {
  const {level,flex,windows=[]}=preferences || {};
  return [finderPlaceLabels(places).join(" · "),level && lvl(level)+(Number(flex)?" ±"+flex:""),
    finderWindowLabels(windows)].filter(Boolean).join(" · ");
}
async function bindSavedPlaces(form,display) {
  const panel=form.querySelector("#finder-saved");
  const guest=finderOwner==="guest";
  const current=()=>finderValues(new FormData(form));
  let saved;
  function show() {
    if (!panel.isConnected) return;
    const summary=presetSummary(saved);
    // Returning players can search immediately without scrolling past the form.
    if (summary) form.prepend(panel);
    else form.querySelector(".finder-tools").before(panel);
    const hint=txt("場所・レベル・曜日と時間帯を保存","Saves places, level, days and times")+" · "+
      (guest ? txt("このブラウザのみ","This browser only") : txt("自分だけに表示","Private to you"));
    panel.innerHTML=summary ? `<div class="placeActions">
      <button type="button" class="btn small" data-use-places title="${esc(summary)}">${txt("保存した条件で検索","Use my preferences")}</button>
      <a class="link" data-game-alerts href="#alerts">${txt("新着ゲーム通知","Game alerts")}</a>
      <button type="button" class="link" data-manage-places aria-expanded="false" aria-controls="place-options">${txt("管理","Manage")}</button>
      </div>
      <div id="place-options" hidden>
        <small>${hint}</small>
        <div>${esc(summary)}</div>
        <div class="placeActions">
          <button type="button" class="link" data-save-places>${txt("今の条件で更新","Save current preferences")}</button>
          <button type="button" class="link" data-forget-places>${txt("保存を解除","Delete preferences")}</button>
        </div>
      </div>` : `<div class="placeActions">
        <button type="button" class="link" data-save-places>${txt("検索条件を保存","Save preferences")}</button>
        <small>${hint}</small>
      </div>`;
    const manage=panel.querySelector("[data-manage-places]");
    if (manage) manage.onclick=()=>{
      const options=panel.querySelector("#place-options");
      options.hidden=!options.hidden;
      manage.setAttribute("aria-expanded",String(!options.hidden));
    };
    const use=panel.querySelector("[data-use-places]"), forget=panel.querySelector("[data-forget-places]");
    if (use) use.onclick=()=>{
      const values={...current(),areas:finderPlaceLabels(saved.places)};
      // A pre-upgrade list only replaces places. Keep date and format in both cases.
      if (saved.preferences) Object.assign(values,saved.preferences,scheduleFilters(saved.preferences.windows));
      else if (!form.reportValidity()) return;
      applyFilters(values);
    };
    if (forget) forget.onclick=()=>save({places:[]});
    panel.querySelector("[data-save-places]").onclick=()=>{
      if (!form.reportValidity()) return;
      const values=current(), {areas:places,level,flex}=values;
      const windows=finderWindows(values);
      if (!places.length && !level && !windows.length) {
        toast(txt("場所、レベル、曜日、時間帯のいずれかを選んでください。","Choose a place, level, day or time first."));
        return;
      }
      form.elements.area.value="";
      display(places);
      save({places,preferences:{level,flex:level?flex:"0",windows}});
    };
  }
  async function save(preset) {
    const before=presetSummary(saved), after=presetSummary(preset);
    if (before) {
      const question=after ? txt("保存した条件を更新しますか？新着通知もこの条件に切り替わります。","Replace your preferences? Any game alerts will use these new choices.") :
        txt("保存した条件と新着通知を削除しますか？","Delete these preferences and stop their alerts?");
      if (!confirm(question+"\n"+(after || before))) return;
    }
    for (const button of panel.querySelectorAll("button")) button.disabled=true;
    try {
      pendingPlaceSave=finderPreset(preset);
      saved=await pendingPlaceSave;
      if (panel.isConnected) mountGameAlerts();
      toast(after ? (guest ? txt("このブラウザに保存しました。","Preferences saved in this browser.") : txt("アカウントに保存しました。","Preferences saved to your account.")) :
        txt("保存を解除しました。","Preferences deleted."));
    } catch {
      toast(txt("保存できませんでした。再読み込みしてお試しください。","Couldn’t save preferences. Refresh and try again."));
    } finally {
      pendingPlaceSave=null;
      show();
    }
  }
  try {
    await libraryReady;
    saved=await (pendingPlaceSave || finderPreset());
    show();
    if (panel.isConnected && qs().get("editSaved")==="1" && presetSummary(saved)) {
      history.replaceState(null,"","#play");
      display(finderPlaceLabels(saved.places));
      if (saved.preferences) {
        form.elements.level.value=saved.preferences.level;
        form.elements.flex.value=saved.preferences.flex;
        form.restoreSchedule(saved.preferences.windows.map(parseFinderWindow).filter(Boolean));
      }
      panel.querySelector("[data-manage-places]").click();
    }
  } catch {
    if (!panel.isConnected) return;
    panel.innerHTML=`<small>${txt("保存した条件を読み込めません。","Saved preferences unavailable.")}</small> <button type="button" class="link">${txt("再試行","Retry")}</button>`;
    panel.querySelector("button").onclick=()=>finderOwner ? bindSavedPlaces(form,display) : location.reload();
  }
}

function profileSummary(p) {
  return (
    '<div class="card pad stack"><h2>' +
    esc(p.name) +
    "</h2>" +
    meta(txt("自己申告レベル", "Self-assessed level") + " · " + lvl(p.level)) +
    "<p>" +
    txt("テニス歴", "Years playing tennis") +
    " · " +
    p.years +
    "</p></div>"
  );
}
function profileLinks(p) {
  return p?.listed
    ? '<div class="stack">' +
        link(
          txt("公開プロフィールを見る", "View public profile"),
          "player/" + p.id,
        ) +
        '<label class="field">' +
        txt("共有リンク", "Share profile link") +
        '<input readonly onclick="this.select()" value="' +
        esc(location.origin + location.pathname + "#player/" + p.id) +
        '"></label></div>'
    : "";
}
function accountScreen(data) {
  if (!data.signedIn)
    return (
      heading(txt("ログイン", "Log in")) +
      '<div class="card pad stack">' +
      meta(
        txt(
          "ログインすると、テニス歴とレベルを登録できます。",
          "Sign in to create your tennis profile and choose who can see it.",
        ),
      ) +
      '<a class="btn primary" target="_top" href="/signin-with-chatgpt?return_to=' +
      encodeURIComponent("/#account"+(qs().get("availability")==="1"?"?availability=1":"")) + '">' +
      txt("ChatGPTでログイン", "Continue with ChatGPT") +
      "</a></div>"
    );
  const p = data.profile;
  return (
    heading(
      p
        ? txt("プロフィールを編集", "Edit player profile")
        : txt("プロフィールを作成", "Create your player profile"),
    ) +
    '<form id="player-settings" class="card pad stack"><label class="field">' +
    txt("表示名", "Display name") +
    '<input name="name" required maxlength="40" autocomplete="nickname" value="' +
    esc(p?.name || "") +
    '"></label><div class="grid2"><label class="field">' +
    txt(
      "テニス歴（年・1年未満は0）",
      "Years playing tennis (0 for under a year)",
    ) +
    '<input name="years" type="number" min="0" max="100" step="1" required value="' +
    esc(p?.years ?? "") +
    '"></label><label class="field">' +
    txt("自己申告レベル", "Self-assessed level") +
    '<select name="level" required><option value=""></option>' +
    options(
      levelOptions(),
      tennisLevel(p?.level),
    ) +
    '</select></label></div>' + levelGuide() + '<a class="link" href="https://www.tennisbear.net/level" target="_blank" rel="noopener noreferrer">' +
    txt("テニスベアのレベル一覧", "TennisBear level guide") + '</a><label><input type="checkbox" name="listed" ' +
    (p?.listed ? "checked" : "") +
    ">" +
    txt("プロフィールを公開する", "Make my profile public") +
    (p?.listed ? meta(txt("非公開にすると全体公開の投稿も削除されます。友だち・チーム限定の投稿は残ります。掲載動画はプロフィールから外れますが、動画自体は公開されたままです。空き時間とその通知が削除され、誘いも無効になります。保存した検索条件の通知は継続します。","Going private deletes public posts. Friends and team posts remain. Featured videos come off your profile but stay public. It also removes availability alerts and invitations. Saved search alerts stay separate.")) : "") +
    "</label>" +
    meta(
      txt(
        "公開すると、表示名・テニス歴・レベルが選手一覧と共有リンクに表示されます。友だち申請をすると、相手には表示名が伝わります。",
        "Anyone can see your display name, years played and level in the player directory and via your profile link. When you send a friend request, the recipient can see your display name even if your profile is private.",
      ),
    ) +
    '<button class="btn primary">' +
    txt("保存", "Save profile") +
    '</button><p role="status"></p></form>' +
    profileLinks(p) +
    (p ? link(txt("自分の投稿","My posts"),"share?view=mine") : "") +
    '<div data-discovery-root></div>' +
    link(txt("友だち・申請", "Friends & requests"), "friends") +
    '<a class="btn small" target="_top" href="/signout-with-chatgpt?return_to=%2F%23account">' +
    txt("ログアウト", "Sign out") +
    "</a>"
  );
}
async function mountAccounts() {
  const box = document.querySelector("#player-content");
  if (!box) return;
  const page = route();
  try {
    let html;
    if (page === "account") {
      const data = await liveFetch("profiles/me");
      setCurrentPlayer(data);
      if (data.profile?.listed && qs().get("availability")==="1") {
        location.replace("#play?availability=1");
        return;
      }
      html = accountScreen(data);
    } else if (page === "players") {
      const query = (qs().get("q") || "").slice(0, 40);
      const [data, network] = await Promise.all([liveFetch("profiles?" + qs()), liveFetch("profiles/friends")]);
      html = directoryScreen(data, network, query);
    } else if (page === "friends") {
      html = friendsScreen(await liveFetch("profiles/friends"));
    } else {
      const [p, network] = await Promise.all([liveFetch("profiles/" + page.split("/")[1]), liveFetch("profiles/friends")]);
      html = heading(txt("選手プロフィール", "Player profile")) + profileSummary(p) +
        '<div class="actions">' + friendControl(p, network) +
        (network.me===p.id ? link(txt("自分の投稿","My posts"),"share?view=mine","btn small") :
          link(txt("投稿を見る","View posts"),"share?view=author&author="+p.id,"btn small")) + '</div>';
    }
    if (box.isConnected) {
      box.innerHTML = html;
      if(page.startsWith("player/")){
        const featured=document.createElement("section");
        featured.className="featured-clips stack";
        box.append(featured);
        loadFeaturedClips(featured,page.split("/")[1]);
      }
      await mountPlayerDiscovery(box.querySelector("[data-discovery-root]"));
    }
  } catch (e) {
    if (box.isConnected)
      box.innerHTML = meta(
        e.message === "not_found"
          ? txt(
              "公開されていないプロフィールです。",
              "This profile is unavailable.",
            )
          : txt(
              "読み込めませんでした。再試行してください。",
              "Couldn’t load profiles. Please refresh to retry.",
            ),
      );
  }
}
document.addEventListener("submit", async (e) => {
  const form = e.target;
  if (form.id !== "player-settings") return;
  e.preventDefault();
  const fd = new FormData(form),
    button = form.querySelector("button");
  if (currentPlayer?.listed && !fd.has("listed") && !confirm(txt(
    "非公開にすると全体公開の投稿と空き時間が削除されます。動画はプロフィールから外れますが公開のままです。続けますか？",
    "Going private deletes your public posts and availability. Unpinned videos stay public. Continue?"
  ))) return;
  button.disabled = true;
  try {
    const data = await liveFetch("profiles/me", {
      name: fd.get("name").trim(),
      years: Number(fd.get("years")),
      level: fd.get("level"),
      listed: fd.has("listed"),
    });
    setCurrentPlayer(data);
    if (form.isConnected) {
      if (qs().get("availability")==="1" && data.profile.listed) {
        location.replace("#play?availability=1");
        return;
      }
      const target = qs().get("player") || "";
      if (liveGamePattern.test(target)) {
        toast(txt("保存しました", "Profile saved"));
        go("player/" + target);
        return;
      }
      const box = document.querySelector("#player-content");
      box.innerHTML = accountScreen(data);
      mountPlayerDiscovery(box.querySelector("[data-discovery-root]"));
      toast(txt("保存しました", "Profile saved"));
    }
  } catch {
    form.querySelector("[role=status]").textContent = txt(
      "保存できませんでした。入力内容とログイン状態を確認してください。",
      "Couldn’t save. Check your details and sign-in status.",
    );
  } finally {
    button.disabled = false;
  }
});

function friendControl(person, network) {
  if (person.id === network.me) return link(txt("自分のプロフィールを編集", "Edit my profile"), "account", "link");
  if (!network.signedIn)
    return '<a class="btn small" target="_top" href="/signin-with-chatgpt?return_to=' +
      encodeURIComponent("/#player/" + person.id) + '">' + txt("ログインして友だちに追加", "Sign in to add friend") + "</a>";
  if (!network.me) return link(txt("プロフィールを作成して友だちに追加", "Create a profile to add friends"), "account?player=" + person.id, "btn small");
  const status = person.status || network.items.find((p) => p.id === person.id)?.status;
  const control = (action, label) => '<button type="button" class="btn small" data-friend-action="' + action +
    '" data-player="' + esc(person.id) + '" aria-label="' + esc(label + " · " + person.name) + '">' + label + "</button>";
  if (status === "received") return '<span>' + txt("友だち申請が届いています", "Incoming request") + '</span>' +
    control("accept", txt("承認", "Accept")) + control("decline", txt("辞退", "Decline"));
  if (status === "sent") return '<span>' + txt("申請済み", "Request sent") + '</span>' + control("cancel", txt("申請を取り消す", "Cancel request"));
  if (status === "friends") return '<span>' + txt("友だち", "Friends") + '</span>' + control("remove", txt("友だちから削除", "Remove friend"));
  return control("request", txt("友だちに追加", "Add friend"));
}
function friendsScreen(network) {
  let html = heading(txt("友だち", "Friends")) + link(txt("選手を探す", "Find players"), "players", "btn primary");
  if (!network.me) return html + '<p>' + link(network.signedIn ? txt("プロフィールを作成", "Create your profile") :
    txt("ログインして友だちを追加", "Sign in to add friends"), "account") + "</p>";
  const groups = [
    ["received", txt("届いた申請", "Incoming requests")],
    ["friends", txt("友だち一覧", "My friends")],
    ["sent", txt("送った申請", "Sent requests")]
  ];
  for (const [status, title] of groups) {
    const people = network.items.filter((p) => p.status === status);
    if (!people.length && status !== "friends") continue;
    html += '<section class="section card pad stack"><h2>' + title + ' (' + people.length + ')</h2>' +
      (people.length ? people.map((p) => '<div class="spread listrow">' +
        (p.listed ? link(esc(p.name), "player/" + p.id, "link") : esc(p.name)) +
        '<div class="actions">' + friendControl(p, network) + "</div></div>").join("") :
        meta(txt("選手一覧から友だちを探して申請できます。", "Find someone you play with and send them a request."))) + "</section>";
  }
  return html;
}
function directoryScreen(data, network, query) {
  return heading(txt("選手一覧", "Player directory")) +
    '<div class="actions">' + link(txt("友だち・申請", "Friends & requests") +
      (network.items.some(p => p.status === "received") ? ' (' + network.items.filter(p => p.status === "received").length + ')' : ''), "friends", "btn") + '</div>' +
    '<div data-discovery-root></div>' +
    '<form id="player-search" class="control"><label class="field">' + txt("表示名で探す", "Find by display name") +
    '<input name="q" type="search" maxlength="40" value="' + esc(query) + '"></label><button class="btn">' +
    txt("検索", "Search") + "</button></form>" +
    (data.items.length ? '<ul class="card pad">' + data.items.map(p =>
      '<li class="listrow spread"><div class="stack">' + link(esc(p.name), "player/" + p.id, "link") +
      '<span>' + lvl(p.level) + ' · ' + p.years + txt("年", " years") + '</span></div><div class="actions">' +
      friendControl(p, network) + "</div></li>").join("") + "</ul>" :
      meta(query ? txt("一致する選手がいません。", "No matching players.") : txt("公開プロフィールはまだありません。", "No public profiles on this page."))) +
    (data.next ? link(txt("次へ", "Next players"), "players?" + new URLSearchParams({q: query, after: data.next})) : "");
}
document.addEventListener("submit", e => {
  if (e.target.id !== "player-search") return;
  e.preventDefault();
  const q = e.target.elements.q.value.trim();
  location.hash = q ? "players?" + new URLSearchParams({q}) : "players";
});
document.addEventListener("click", async e => {
  const button = e.target.closest("[data-friend-action]");
  if (!button || button.disabled) return;
  if (button.closest("#social")) return;
  const box = button.closest("#player-content");
  button.disabled = true;
  try {
    await liveFetch("profiles/friends", { id: button.dataset.player, action: button.dataset.friendAction });
    if (box?.isConnected) await mountAccounts();
  } catch {
    toast(txt("変更できませんでした。再読み込みしてお試しください。", "Couldn’t update. Refresh and try again."));
  } finally { button.disabled = false; }
});

// Website can mount this same panel in #play. Keep settings and searches out of URLs and local storage.
function hitPreference(value) {
  return value === "any" ? txt("どちらでも", "Either format") : fmt(value);
}
function hitButton(action, label, id="", primary=false, extra="") {
  return `<button type="button" class="btn small${primary ? " primary" : ""}" data-hit="${action}"
    data-id="${esc(id)}" ${extra}>${label}</button>`;
}
function hitDayOptions() {
  return [txt("毎週日曜","Every Sunday"),txt("毎週月曜","Every Monday"),txt("毎週火曜","Every Tuesday"),
    txt("毎週水曜","Every Wednesday"),txt("毎週木曜","Every Thursday"),txt("毎週金曜","Every Friday"),
    txt("毎週土曜","Every Saturday")].map((day,i) => [String(i),day]);
}
function hitWindow(today, slot={day:"date", from:"09:00", until:"11:00"}) {
  const dated = slot.day.length > 1;
  return `<div class="hit-window tone">
    <label class="field">${txt("繰り返し","Repeat")}
      <select name="repeat">${options([["date",txt("指定日のみ","One date")],...hitDayOptions()],dated?"date":slot.day)}</select>
    </label>
    <label class="field" ${dated?"":"hidden"}>${txt("日付","Date")}
      <input type="date" name="date" required min="${today}" max="${localDate(today,27)}" value="${slot.day==="date"||!dated?"":esc(slot.day)}" ${dated?"":"disabled"}>
    </label>
    <div class="hit-clock">
      <label class="field">${txt("開始","From")}<input type="time" name="from" required value="${esc(slot.from)}"></label>
      <label class="field">${txt("終了","Until")}<input type="time" name="until" required value="${esc(slot.until)}"></label>
    </div>
    ${hitButton("remove",txt("削除","Remove"))}
  </div>`;
}
function hitEditor(data) {
  const {plan:p, today, level} = data;
  const filters = !p && route()==="play" ? currentFinderFilters() : {};
  const areas = finderAreas(filters);
  const date = filters.date>today && filters.date<=localDate(today,27) ? filters.date : "date";
  const from = {evening:"18:00",afternoon:"13:00",pm:"13:00"}[filters.when] || "09:00";
  const until = from==="18:00"?"20:00":from==="13:00"?"15:00":"11:00";
  const audiences = [["",txt("選択してください","Choose who can find you")],
    ["friends",txt("友だちのみ","Mutual friends only")],
    ["all",txt("条件の合う選手","All compatible players")],
    ["off",txt("誰にも見せない","Nobody · game alerts only")]];
  return `<details class="hit-editor"><summary>${p ? txt("空き時間と公開範囲を編集","Edit availability and privacy") : txt("空き時間を登録する","Set my availability")}</summary>
    <form class="stack" data-hit-form="save">
      <div class="grid2">
        <label class="field">${txt("エリアまたは駅名（1か所）","One area or station")}
          <input name="area" list="hit-areas" maxlength="40" required autocomplete="off" value="${esc(p?.area || (areas.length===1 ? areas[0] : ""))}" placeholder="${txt("例　用賀","e.g. Yoga")}">
          <datalist id="hit-areas">${areaOptions()}</datalist>
        </label>
        <label class="field">${txt("希望の形式","Play preference")}
          <select name="preference">${options(["any","singles","doubles"].map(v=>[v,hitPreference(v)]),p?.preference || filters.format)}</select>
        </label>
        <label class="field">${lvl(level)} · ${txt("レベル差","Level range")}
          <select name="tolerance">${options([["0",txt("同じレベル","Same level")],["1","±1"],["2","±2"]],String(p?.tolerance??filters.flex??1))}</select>
        </label>
        <label class="field">${txt("誘いを受ける相手","Who can find and invite me")}
          <select name="audience" required>${options(audiences,p?.audience||"")}</select>
        </label>
      </div>
      ${meta(txt("候補の地名は日本語でも英語でも一致します。住所や連絡先は入力しないでください。",
        "Suggested areas match in Japanese and English. Leave out addresses and contact details."))}
      <h3>${txt("空き時間（日本時間）","Availability in Tokyo time")}</h3>
      ${meta(txt("30分以上、同日内。指定日は今日から4週間以内で、最大7件です。","At least 30 minutes on the same day. Add up to seven weekly or one-off windows in the next four weeks."))}
      <div class="hit-windows stack">${(p?.windows||[{day:date,from,until}]).map(w=>hitWindow(today,w)).join("")}</div>
      ${hitButton("add",txt("時間を追加","Add another time"))}
      <label class="hit-check"><input type="checkbox" name="alerts" ${p?.alerts?"checked":""}> ${txt("条件に合う公開ゲームをアプリ内でお知らせ","Show matching public game alerts in the app")}</label>
      ${meta(txt("条件の合う相手には、表示名・レベル・共通のエリア・重なる時間・形式が表示されます。毎週の設定は停止するまで続きます。",
        "Compatible players see your name, level, shared area, overlapping times and format. Weekly availability stays on until you turn it off."))}
      ${p?meta(txt("通知以外の条件を変えると、承諾済みを含む現在の誘いが無効になります。","Changing matching settings clears existing invitations, including accepted ones.")):""}
      <button class="btn primary">${txt("空き時間を保存","Save availability")}</button>
    </form>
  </details>`;
}
function hitPerson(item, inbox, linked) {
  const player = inbox ? item.player : item.id;
  const name = link(esc(item.name),"player/"+player,"link");
  const badge = item.friend ? txt(" · 友だち"," · Friend") : "";
  const status = {
    pending:item.sent?txt("返事待ち","Awaiting reply"):txt("届いた誘い","Invited you"),
    accepted:txt("承諾済み","Accepted"),declined:txt("辞退されました","Declined"),
  };
  let controls = "";
  if (!inbox) {
    controls = linked ? txt("招待欄をご確認ください","See invitations") :
      hitButton("invite",txt("練習に誘う","Invite to hit"),player,true,`data-starts="${esc(item.starts)}" data-until="${esc(item.until)}"`);
  } else if (item.status==="pending" && !item.sent) {
    controls = hitButton("accept",txt("承諾","Accept"),item.id,true)+hitButton("decline",txt("辞退","Decline"),item.id);
  } else if (item.status!=="declined") controls = hitButton("cancel",txt("取り消す","Cancel"),item.id);
  return `<div class="spread wrap hit-person"><div>
    ${name} · ${inbox?status[item.status]:lvl(item.level)+badge}
    ${meta(dayLabel(item.starts.slice(0,10))+" · "+esc(item.starts.slice(11))+"–"+esc(item.until)+" · "+hitPreference(item.preference))}
    ${item.status==="accepted"?meta(txt("コートは未予約です。場所の相談は別途お願いします。","Arrange the court separately. No reservation has been made.")):""}
    </div><div class="actions">${controls}${hitButton("mute",txt("ミュート","Mute"),player)}</div></div>`;
}
function hitAlerts(games, expanded=games.length===1) {
  return `<details class="games" ${expanded?"open":""}><summary>${txt("公開ゲームのお知らせ","Public game alerts")} (${games.length})</summary>
    ${meta(txt("この画面を表示中は毎分更新します。時間内に参加できる募集を最大10件表示します。","Checks each minute while this page is visible. Shows up to 10 open games that fit your availability."))}
    ${games.length?games.map(publicGameRow).join(""):meta(txt("現在、条件の合うゲームはありません。","No matching games right now."))}</details>`;
}
function hitPanel(data, filters) {
  const title = `<h2>${txt("練習相手を探す","Find a hitting partner")}</h2>`;
  const intro = meta(txt("コートは未定でも大丈夫です。登録した時間は、条件の合う相手に重なる時間だけ表示されます。友だち限定や非公開も選べます。",
    "You can find a partner before booking a court. Other players only see times when you’re both free. You can share with friends only or keep your times private."));
  if (!data.eligible) return title + intro + meta(txt("登録にはログインと公開プロフィールが必要です。表示名・レベル・テニス歴は誰でも見られます。",
    "To share your availability, sign in and make your profile public. Anyone can see your display name, level and years played.")) +
    (route()==="account" ? "" : link(txt("空き時間を登録する","Set my availability"), "account?availability=1","btn primary"));
  const {plan:p, inbox, people, games, muted, today} = data;
  const muteList = muted.length ? `<details><summary>${txt("ミュート中","Muted players")} (${muted.length})</summary>
    ${muted.map(m=>`<div class="spread wrap hit-person">${esc(m.name)}${hitButton("unmute",txt("解除","Unmute"),m.id)}</div>`).join("")}</details>`:"";
  if (!p) return title+intro+hitEditor(data)+muteList;
  const audience = p.audience==="off" ? txt("非公開","Hidden") : p.audience==="friends" ? txt("友だちのみ","Friends only") : txt("条件の合う選手","Compatible players");
  const summary = p.windows.map(w=>(w.day.length===1?hitDayOptions()[Number(w.day)][1]:dayLabel(w.day))+" "+esc(w.from)+"–"+esc(w.until)).join(" · ");
  let html = `<div class="spread wrap">${title}${hitButton("refresh",txt("更新","Refresh"))}</div>
    <div class="tone"><strong>${esc(p.area)} · ${hitPreference(p.preference)} · Lv.${esc(data.level)} ±${p.tolerance} · ${audience}</strong>${meta(summary+" JST")}</div>
    ${hitEditor(data)}
    <div class="actions">${hitButton("alerts",p.alerts?txt("ゲーム通知を停止","Turn off game alerts"):txt("ゲーム通知をオン","Turn on game alerts"))}
    ${hitButton("off",txt("空き時間を削除","Remove availability"))}</div>`;
  if (p.windows.some(w=>w.day.length>1 && w.day+"T"+w.from<=new Date(Date.now()+32400000).toISOString().slice(0,16)))
    html += meta(txt("過去の日時があります。編集して更新してください。","A one-off time has passed. Edit or remove it when updating your availability."));
  if (inbox.length) html += `<div><h3>${txt("練習の誘い","Hit invitations")} (${inbox.length})</h3>
    ${inbox.map(i=>hitPerson(i,true)).join("")}</div>`;
  if (p.alerts) html += `<div class="hit-alerts" aria-live="polite">${hitAlerts(games)}</div>`;
  if (p.audience!=="off") html += `<h3>${txt("条件の合う選手","Compatible players")}</h3>
    ${meta(txt("今後4週間で最初に重なる時間を最大30人分表示します。誘いは24時間に5件まで。コートの予約は行いません。",
      "First shared time over the next four weeks for up to 30 players. Five invites per 24 hours. Invites don’t reserve courts."))}
    <details class="hit-filters" ${Object.values(filters).some(Boolean)?"open":""}>
    <summary>${txt("日時・レベル・友だちで絞り込む","Filter by time, level or friends")}</summary>
    <form class="hit-search" data-hit-form="search">
      <label class="field">${txt("表示名","Name")}<input name="q" maxlength="40" type="search" value="${esc(filters.q)}"></label>
      <label class="field">${txt("日付","Date")}<input name="date" type="date" min="${today}" max="${localDate(today,27)}" value="${esc(filters.date)}"></label>
      <label class="field">${txt("開始時刻以降","Starting at or after")}<input name="after" type="time" value="${esc(filters.after)}"></label>
      <label class="field">${txt("レベル","Level")}<select name="level">${options([["",txt("すべて","All levels")],...levelOptions()],filters.level)}</select></label>
      <label class="hit-check"><input type="checkbox" name="friends" ${filters.friends?"checked":""}> ${txt("友だちのみ","Friends only")}</label>
      <button class="btn">${txt("検索","Search")}</button>
      ${hitButton("refresh",txt("リセット","Reset filters"))}
    </form></details>
    <div>${people.length?people.map(i=>hitPerson(i,false,inbox.some(v=>v.player===i.id && v.status!=="declined"))).join("") :
      meta(txt("一致する選手がいません。別の日時やエリアをお試しください。","No shared times found. Try a different time or area."))}</div>`;
  return html + muteList;
}

async function mountPlayerDiscovery(rootElement) {
  if (!rootElement) return;
  const panel = document.createElement("section");
  panel.className = "hit-panel card pad stack";
  const status = document.createElement("p");
  status.setAttribute("role","status");
  const body = document.createElement("div");
  body.className = "stack";
  panel.append(body,status);
  rootElement.replaceChildren(panel);
  let data, filters = {}, busy = false, timer;
  // Do not reset the search, editor or keyboard focus when a public game opens.
  async function checkGames() {
    const container = body.querySelector(".hit-alerts");
    if (!container?.isConnected) return;
    try {
      if (document.hidden || busy) return;
      const { games } = await liveFetch("profiles/discovery?alerts=1");
      if (!container.isConnected || busy || container.contains(document.activeElement)) return;
      if (!games) return request();
      if (JSON.stringify(games)===JSON.stringify(data.games)) return;
      const added = games.some(g=>!data.games.some(old=>g.id===old.id));
      data.games = games;
      container.innerHTML = hitAlerts(games, added || container.querySelector("details").open);
      if (added) toast(txt("条件に合う公開ゲームがあります","A matching public game is open"));
    } catch {
      // Leave the last results in place and retry on the next visible check.
    } finally {
      if (container.isConnected && !busy) timer = setTimeout(checkGames,60000);
    }
  }
  async function request(change) {
    if (busy) return;
    busy = true;
    clearTimeout(timer);
    panel.setAttribute("aria-busy","true");
    body.inert = true;
    status.textContent = txt("更新中…","Updating…");
    let saved = false;
    try {
      if (change) {
        await liveFetch("profiles/discovery",change);
        saved = true;
        if (["off","save"].includes(change.action)) filters = {};
      }
      data = await liveFetch("profiles/discovery",Object.keys(filters).length ? {action:"search",...filters} : undefined);
      if (!panel.isConnected) return;
      body.innerHTML = hitPanel(data, filters);
      status.textContent = change ? txt("更新しました","Updated") : "";
      if (change && ["invite","accept","decline","save"].includes(change.action))
        panel.scrollIntoView({block:"start",behavior:"instant"});
    } catch (e) {
      const errors = {
        invalid_window:txt("今後4週間のうち、同日内で30分以上の時間を選択してください。","Choose a future time in the next four weeks, at least 30 minutes on the same day."),
        invalid_plan:txt("エリア名と設定をご確認ください。","Check your area name and availability settings."),
        invite_unavailable:txt("条件が変わったか、招待制限に達しました。更新してご確認ください。","This invitation is unavailable or rate-limited. Refresh to check the current times."),
      };
      if (!data || saved || e.message==="sign_in" || e.message==="public_profile")
        body.innerHTML = hitButton("refresh",txt("再読み込み","Reload"));
      status.textContent = errors[e.message] || txt("設定を確認して再度お試しください。","Check your settings and try again.");
      status.scrollIntoView({block:"nearest"});
    } finally {
      panel.removeAttribute("aria-busy");
      body.inert = false;
      busy = false;
      if (panel.isConnected && body.querySelector(".hit-alerts")) timer = setTimeout(checkGames,60000);
    }
  }
  // Populate a fresh form synchronously before its first expansion. A delayed
  // toggle can overwrite the first input, especially with autofill.
  body.addEventListener("input",e=>{
    const editor=e.target.closest(".hit-editor");
    if (editor) editor.dataset.started="1";
  });
  body.addEventListener("click", e=>{
    const editor=e.target.closest(".hit-editor > summary")?.parentElement;
    if (!editor || editor.open || editor.dataset.started || data?.plan || route()!=="play") return;
    editor.dataset.started="1";
    const fresh=document.createElement("template");
    fresh.innerHTML=hitEditor(data);
    editor.querySelector("form").replaceWith(fresh.content.querySelector("form"));
  });
  body.addEventListener("change", e => {
    if (e.target.name!=="repeat") return;
    const input = e.target.closest(".hit-window").querySelector('[name="date"]');
    input.disabled = input.parentElement.hidden = e.target.value!=="date";
  });
  body.addEventListener("submit", e => {
    e.preventDefault();
    const form = e.target, fd = new FormData(form);
    if (form.dataset.hitForm==="search") {
      filters = {q:fd.get("q"), date:fd.get("date"), after:fd.get("after"), level:fd.get("level"), friends:fd.has("friends")};
      return request();
    }
    const windows = [...form.querySelectorAll(".hit-window")].map(row => {
      const value = name => row.querySelector('[name="'+name+'"]').value;
      return {day:value("repeat")==="date"?value("date"):value("repeat"),from:value("from"),until:value("until")};
    });
    request({action:"save",area:fd.get("area"),preference:fd.get("preference"),tolerance:Number(fd.get("tolerance")),
      audience:fd.get("audience"),alerts:fd.has("alerts"),windows});
  });
  body.addEventListener("click", e => {
    const button = e.target.closest("[data-hit]");
    if (!button || busy) return;
    const {hit:action,id,starts,until} = button.dataset;
    if (action==="refresh") { filters={}; return request(); }
    if (action==="add") {
      const rows = body.querySelector(".hit-windows");
      if (rows.children.length<7) {
        rows.insertAdjacentHTML("beforeend",hitWindow(data.today));
        rows.lastElementChild.querySelector("select").focus();
      }
      return;
    }
    if (action==="remove") return button.closest(".hit-window").remove();
    if (action==="off" && !confirm(txt("空き時間、通知、承諾済みを含む誘いをすべて停止しますか？","Remove availability and alerts and clear all invitations, including accepted ones?"))) return;
    if (action==="mute" && !confirm(txt("この選手との誘いを取り消し、お互いを検索結果から隠しますか？","Cancel invitations and hide both of you from each other’s partner search?"))) return;
    request({action,id,starts,until,alerts:action==="alerts"?!data.plan.alerts:undefined});
  });
  await request();
}
