"use strict";
let sharedSeason = null;
let leagueRequest = 0;
function currentSharedId() {
  const parts = route().split("/");
  if (parts[0] === "season") return parts[1];
  if (["club", "home", "profile"].includes(route()) && season().online)
    return season().id;
  return null;
}
function rememberSeason(view) {
  const l = { ...view.league, online: true };
  (state.leagues ||= {})[l.id] = l;
  state.results ||= {};
  // A rejected submission may have disappeared on another player's device.
  for (const key of Object.keys(state.results))
    if (key.startsWith(l.id + "/")) delete state.results[key];
  for (const [fixture, entry] of Object.entries(view.results))
    state.results[l.id + "/" + fixture] = entry;
  state.clubs = [...new Set([...(state.clubs || []), l.club])];
  state.activeLeague = l.id;
  state.currentClub = l.club;
  if (view.player) state.person = view.player;
  sharedSeason = view;
  persist();
}
function leagueFailure(code) {
  if (code === "not_found")
    return txt("このリーグは見つかりません。", "This league is unavailable.");
  if (code === "seat_taken" || code === "invalid_invite")
    return txt(
      "この選手の招待は使用できません。主催者に確認してください。",
      "This player invitation is unavailable. Check with the organizer.",
    );
  if (["already_scored", "score_changed", "conflict"].includes(code))
    return txt(
      "スコアが変更されました。最新の内容をご確認ください。",
      "The score changed. Check the latest result.",
    );
  if (code === "invalid_score")
    return txt("セットスコアを確認してください。", "Check the set scores.");
  return txt(
    "リーグを更新できませんでした。再試行してください。",
    "Couldn’t update the league. Please retry.",
  );
}
function seasonLink(id) {
  return location.origin + location.pathname + "#season/" + id;
}
function showInvites() {
  const view = sharedSeason;
  if (!view) return;
  const url = seasonLink(view.league.id);
  const share = (u) =>
    '<a class="btn small" target="_blank" rel="noopener" href="https://social-plugins.line.me/lineit/share?url=' +
    encodeURIComponent(u) +
    '">LINE</a>';
  let fields =
    '<label class="field">' +
    txt("観戦・順位のリンク", "Standings link · view only") +
    '<input id="shareurl" readonly value="' +
    esc(url) +
    '"></label><div class="actions">' +
    btn(txt("リンクをコピー", "Copy link"), "copy") +
    share(url) +
    "</div>";
  if (view.organizer) {
    fields += meta(
      txt(
        "各選手に本人用のリンクを個別に送ってください。",
        "Send each player their own invitation privately. The first browser to accept it can report that player’s scores.",
      ),
    );
    view.league.people.forEach((name, i) => {
      const token = view.invites[i];
      if (!token) {
        fields += meta(esc(name) + " · " + txt("参加済み", "Joined"));
        return;
      }
      const personal = url + "?seat=" + i + "&invite=" + token;
      fields +=
        '<label class="field">' +
        esc(name) +
        '<input readonly onclick="this.select()" data-player-invite="' +
        esc(name) +
        '" value="' +
        esc(personal) +
        '"></label>' +
        share(personal);
    });
  }
  block(
    txt("リーグを共有", "Share league"),
    '<div class="stack">' + fields + "</div>",
  );
}
function reviewInvitation(form, raw) {
  let url;
  try {url = new URL(raw.trim());} catch {}
  const [path,query] = (url?.hash || "").split("?");
  const params = new URLSearchParams(query);
  const id = path.split("/")[1];
  if (url?.origin === location.origin && url.pathname === "/" && path === "#season/"+id &&
      liveGamePattern.test(id) && /^[0-7]$/.test(params.get("seat")) && liveGamePattern.test(params.get("invite"))) {
    go("season/"+id+"?seat="+params.get("seat")+"&invite="+params.get("invite"));
    return;
  }
  form.querySelector("[role=alert]").textContent = txt("主催者から届いた、このサイトの選手専用リンクを貼り付けてください。","Paste your personal player link for this site. Ask the organiser if you only have a standings link.");
  form.elements.invitation.focus();
}
function sharedSeasonPage() {
  const id = currentSharedId();
  if (!liveGamePattern.test(id || "")) return emptyPage();
  if (sharedSeason?.league.id !== id)
    return (
      '<div id="league-status" role="status">' +
      meta(txt("リーグを読み込み中…", "Loading league…")) +
      "</div>"
    );
  const view = sharedSeason,
    l = view.league;
  const match = route().split("/")[3];
  if (match) return matchPage(match);
  const seat = Number(qs().get("seat"));
  const invitation =
    !view.player && qs().has("seat") && liveGamePattern.test(qs().get("invite")) && l.people[seat] !== undefined
      ? '<section class="card pad stack"><h2>' +
        esc(l.people[seat]) +
        " · " +
        txt("選手への招待", "Player invitation") +
        "</h2>" +
        btn(
          txt("この選手として参加", "Join as this player"),
          "claimseat",
          "primary",
        ) +
        "</section>"
      : !view.player && !view.organizer ? meta(txt("観戦用のページです。参加には主催者からの選手専用リンクが必要です。","Viewing only. Ask the organiser for your personal player link to join.")) : "";
  const round = Number(state.round || 1);
  return (
    heading(
      esc(l.name),
      meta(
        esc(l.club) +
          " · " +
          (view.player ? esc(view.player) : txt("観戦", "Spectator")),
      ),
    ) +
    invitation +
    '<div class="twocol"><section class="card pad stack"><h2>' +
    txt("順位", "Standings") +
    "</h2>" +
    table(l) +
    '<div class="actions">' +
    btn(view.organizer ? txt("選手を招待", "Invite players") : txt("順位表を共有", "Share standings"), "invite") +
    '</div></section><section class="card pad stack"><h2>' +
    txt("試合日程", "Fixtures") +
    '</h2><label class="field">' +
    txt("ラウンド", "Round") +
    '<select id="round">' +
    options(
      [1, 2, 3, 4, 5].map((n) => [
        String(n),
        txt("第", "Week ") + n + txt("週", ""),
      ]),
      String(round),
    ) +
    "</select></label>" +
    fixtures(l)
      .filter((f) => f.r === round)
      .map(fixtureRow)
      .join("") +
    "<h3>" +
    txt("順位決定戦", "Finals day") +
    "</h3>" +
    meta(dayLabel(localDate(l.date, 35))) +
    (finals(l).map(fixtureRow).join("") ||
      meta(
        txt(
          "全20試合の結果が確定すると表示されます。",
          "Finals appear after all 20 regular results are confirmed.",
        ),
      )) +
    "</section></div>" +
    eventInfo(l) +
    (view.organizer
      ? '<details class="section"><summary>' +
        txt("リーグ管理", "Manage league") +
        "</summary>" +
        btn(txt("リーグを削除", "Delete league"), "removeleague") +
        "</details>"
      : "")
  );
}
function sharedScoreControls(f) {
  const v = sharedSeason;
  if (!v || v.league.id !== season().id) return "";
  const mine = [f.a, f.b].includes(v.player);
  if (f.entry?.confirmed) return meta(txt("結果確定", "Confirmed result"));
  if (!f.entry)
    return mine
      ? btn(txt("スコアを入力", "Enter score"), "score", "primary", f.id)
      : meta(txt("スコア未入力", "Awaiting score"));
  const pending = f.entry.by
    ? meta(
        esc(f.entry.by) +
          " · " +
          txt("相手の確認待ち", "Awaiting opponent confirmation"),
      )
    : meta(
        txt(
          "以前のスコア · 両選手の確認待ち",
          "Imported score · awaiting both players",
        ),
      );
  if (!mine || f.entry.by === v.player || f.entry.accepted?.includes(v.player))
    return pending;
  return (
    pending +
    '<div class="actions">' +
    btn(
      txt("スコアを確認", "Confirm score"),
      "leagueconfirm",
      "primary",
      f.id,
    ) +
    btn(txt("訂正を依頼", "Request correction"), "leaguedispute", "", f.id) +
    "</div>"
  );
}
async function syncSharedSeason() {
  const id = currentSharedId();
  if (
    !id ||
    !liveGamePattern.test(id) ||
    document.hidden ||
    document.querySelector("dialog[open]")
  )
    return;
  const serial = ++leagueRequest;
  try {
    const view = await liveFetch("leagues/" + id);
    if (serial !== leagueRequest || currentSharedId() !== id) return;
    if (
      sharedSeason?.league.id === id &&
      sharedSeason.revision === view.revision &&
      sharedSeason.player === view.player &&
      season().id === id
    )
      return;
    rememberSeason(view);
    render();
  } catch (e) {
    if (serial !== leagueRequest || currentSharedId() !== id) return;
    const box = document.querySelector("#league-status");
    if (box || e.message === "not_found") {
      const target = box || document.querySelector("#main");
      target.innerHTML =
        meta(leagueFailure(e.message)) +
        btn(txt("再試行", "Retry"), "retryleague");
    }
  }
}
async function publishSeason(button) {
  if (!pendingLeague || button?.disabled) return;
  if (button) button.disabled = true;
  try {
    await liveFetch("session");
    const view = await liveFetch("leagues", pendingLeague);
    rememberSeason(view);
    pendingLeague = null;
    state.round = 1;
    persist();
    go("season/" + view.league.id);
    afterNavigate = showInvites;
  } catch (e) {
    toast(leagueFailure(e.message));
  } finally {
    if (button) button.disabled = false;
  }
}
async function seasonAction(action, fields = {}) {
  const id = currentSharedId();
  if (!id) return;
  ++leagueRequest;
  try {
    await liveFetch("session");
    const view = await liveFetch("leagues/" + id + "/" + action, fields);
    if (currentSharedId() !== id) return;
    ++leagueRequest;
    if (action === "remove") {
      delete state.leagues[id];
      for (const k of Object.keys(state.results || {}))
        if (k.startsWith(id + "/")) delete state.results[k];
      sharedSeason = null;
      state.activeLeague = demoId;
      state.currentClub = "";
      persist();
      closeAndGo("clubs");
      return;
    }
    rememberSeason(view);
    closeModal();
    if (action === "join") go("season/" + id);
    else render();
  } catch (e) {
    toast(leagueFailure(e.message));
    syncSharedSeason();
  }
}
// app.js defines route() after this deferred script. A slow load or a tab
// gaining focus during startup must not trigger a half-initialized refresh.
document.addEventListener("DOMContentLoaded", () => {
  window.addEventListener("focus", syncSharedSeason);
  setInterval(syncSharedSeason, 5000);
}, { once: true });
