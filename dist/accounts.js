"use strict";
let playerSignedIn = false;
let currentPlayer = null;
function setCurrentPlayer(data) {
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
      '<a class="btn primary" target="_top" href="/signin-with-chatgpt?return_to=%2F%23account">' +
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
    '</select></label></div><a class="link" href="https://www.tennisbear.net/level" target="_blank" rel="noopener noreferrer">' +
    txt("テニスベアのレベル一覧", "TennisBear level guide") + '</a><label><input type="checkbox" name="listed" ' +
    (p?.listed ? "checked" : "") +
    ">" +
    txt("プロフィールを公開する", "Make my profile public") +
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
        '<div class="actions">' + friendControl(p, network) + '</div>';
    }
    if (box.isConnected) box.innerHTML = html;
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
      const target = qs().get("player") || "";
      if (liveGamePattern.test(target)) {
        toast(txt("保存しました", "Profile saved"));
        go("player/" + target);
        return;
      }
      document.querySelector("#player-content").innerHTML = accountScreen(data);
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
  const box = button.closest("#player-content");
  button.disabled = true;
  try {
    await liveFetch("profiles/friends", { id: button.dataset.player, action: button.dataset.friendAction });
    if (box?.isConnected) await mountAccounts();
  } catch {
    toast(txt("変更できませんでした。再読み込みしてお試しください。", "Couldn’t update. Refresh and try again."));
  } finally { button.disabled = false; }
});
