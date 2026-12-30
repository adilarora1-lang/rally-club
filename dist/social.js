"use strict";
async function mountSocial() {
  const root = document.querySelector("#social");
  if (!root) return;
  const params = qs(),
    path = "profiles/social";
  const tabs = [
    ["public", txt("みんな", "Public")],
    ["friends", txt("友だち", "Friends")],
    ["players", txt("仲間を探す", "Find players")],
    ["teams", txt("チーム", "Teams")],
    ["mine", txt("自分の投稿", "My posts")],
  ];
  const requested = params.get("view");
  const view = [...tabs.map((t) => t[0]), "author", "team"].includes(requested) ? requested : "public";
  const fields = [
    ["sessions", txt("プレー回数", "Sessions")],
    ["minutes", txt("合計時間（分）", "Minutes")],
    ["wins", txt("勝ち", "Wins")],
    ["losses", txt("負け", "Losses")],
  ];
  const audiences = {
    public: txt("全体公開", "Public"),
    friends: txt("友だち限定", "Friends only"),
    team: txt("チーム限定", "Team only"),
  };
  const cheers = [
    ["clap", "👏 " + txt("ナイス！", "Nice!")],
    ["fire", "🔥 " + txt("熱い！", "On fire!")],
  ];
  const action = (key, label, id = "", player = "") =>
    `<button type="button" class="btn small" data-social="${key}" data-id="${esc(id)}" data-player="${esc(player)}">${label}</button>`;
  let me, network, teams, account, preview;
  const active = () => root.isConnected;
  const errorMessage = (e) =>
    e.message === "contact_name"
      ? txt(
          "プロフィールの表示名から連絡先やリンク、# を除いてください。",
          "Remove contact details, links and # from your profile name first.",
        )
      : e.message === "contact_details"
        ? txt("連絡先やリンク、# を除いてください。", "Remove contact details, links and #.")
        : txt(
            "変更できませんでした。アカウントや公開範囲を確認して再読み込みしてください。",
            "Couldn’t save. Check your account and audience, then refresh.",
          );
  const nameFor = (p) => (p.profile ? link(esc(p.name), "player/" + p.profile, "link") : esc(p.name));
  function story(p) {
    const content = p.content;
    return `<div class="spread"><strong>${nameFor(p)}</strong><span class="social-scope">${audiences[p.audience]}${p.team ? " · " + esc(p.team) : ""}</span></div>
      ${content.text ? `<p class="social-text">${esc(content.text)}</p>` : ""}
      ${
        content.month
          ? meta(esc(content.month) + " · " + txt("自己申告の記録", "Self-reported")) +
            '<div class="social-stats">' +
            fields
              .filter(([key]) => Object.hasOwn(content, key))
              .map(([key, label]) => `<div><strong>${esc(content[key])}</strong>${label}</div>`)
              .join("") +
            "</div>"
          : ""
      }`;
  }
  function card(p) {
    const time = new Date(p.created).toLocaleString(lang === "ja" ? "ja-JP" : "en-GB", {
      timeZone: "Asia/Tokyo",
      dateStyle: "medium",
      timeStyle: "short",
    });
    return `<article class="card pad stack" data-post="${p.id}">${story(p)}
      <div class="actions">${cheers
        .map(([kind, label]) =>
          me && !p.mine
            ? `<button class="btn small" data-social="react" data-id="${p.id}" data-kind="${kind}" aria-pressed="${p.reaction === kind}">${label} ${p[kind]}</button>`
            : `<span>${label} ${p[kind]}</span>`,
        )
        .join("")}
      ${p.mine ? action("revoke", txt("投稿を削除", "Delete post"), p.id) : ""}</div>${meta(time + " JST")}</article>`;
  }
  function compose() {
    const choices = [
      ["", txt("非公開（下書き）", "Private draft")],
      ["friends", audiences.friends],
      ...teams.filter((t) => t.accepted).map((t) => [t.id, audiences.team + " · " + t.name]),
    ];
    if (me.listed) choices.push(["public", txt("全体公開（誰でも閲覧可）", "Public · anyone can read")]);
    const logs = recordings?.scope === account.library ? readPractice().logs : [];
    const months = [...new Set(logs.map((l) => l.date.slice(0, 7)))].sort().reverse();
    return `<details class="card pad social-compose"><summary>${txt("＋ 試合結果や近況を投稿", "＋ Share a score or update")}</summary>
      <form class="stack" id="social-draft" autocomplete="off">
      <label class="field">${txt("ひとこと（任意）", "Message (optional)")}
        <textarea name="text" maxlength="280" rows="3" placeholder="${txt("今日はサーブが好調！", "My serve finally clicked today!")}"></textarea></label>
      ${meta(txt("連絡先、他の人の名前、非公開の試合情報は書かないでください。", "Leave out contacts, other players’ names and private game details."))}
      ${
        months.length
          ? `<label class="field">${txt("この端末の月別記録", "Monthly log on this device")}<select name="month">${options(
              months.map((m) => [m, m]),
              months[0],
            )}</select></label>
        <fieldset><legend>${txt("共有する項目だけを選択", "Choose totals to include")}</legend><div class="social-fields">${fields.map(([k, l]) => `<label><input type="checkbox" name="${k}"> ${l} <b data-total="${k}"></b></label>`).join("")}</div></fieldset>`
          : link(
              txt("上達の記録に勝敗や練習を記録する", "Log wins, losses and practice in My progress"),
              "profile",
              "link",
            )
      }
      <label class="field">${txt("公開範囲", "Audience")}<select name="audience">${options(choices, "")}</select></label>
      ${!me.listed ? link(txt("全体公開には公開プロフィールが必要です", "Public posts require a public profile"), "account", "link") : ""}
      ${meta(txt("下書きはページを離れると消えます。確認後に投稿するまで共有されません。", "Drafts disappear when you leave. Nothing is shared until you confirm."))}
      <button class="btn primary">${txt("投稿内容を確認", "Preview post")}</button>
      </form><div id="social-preview" tabindex="-1"></div></details>`;
  }
  function bindDraft() {
    const form = root.querySelector("#social-draft");
    if (!form) return;
    const display = root.querySelector("#social-preview");
    const totals = () => {
      if (!form.elements.month || recordings?.scope !== account.library) return {};
      const month = form.elements.month.value;
      const result = journalMonth(readPractice().logs, month);
      return { ...result, month, losses: result.played - result.wins };
    };
    const update = () => {
      const data = totals();
      form.querySelectorAll("[data-total]").forEach((el) => (el.textContent = data[el.dataset.total] ?? ""));
    };
    update();
    form.onchange = update;
    form.onsubmit = (e) => {
      e.preventDefault();
      const data = new FormData(form),
        content = {},
        stats = totals();
      if (data.get("text").trim()) content.text = data.get("text").trim();
      for (const [key] of fields)
        if (data.has(key) && stats.month) {
          content.month = stats.month;
          content[key] = stats[key];
        }
      if (!Object.keys(content).length)
        return toast(txt("文章か記録を選んでください。", "Write a message or choose a stat."));
      const choice = data.get("audience");
      if (!choice) return toast(txt("公開範囲を選んでください。", "Choose an audience to share."));
      const team = teams.find((t) => t.accepted && t.id === choice);
      const audience = team ? "team" : choice;
      preview = {
        action: "publish",
        name: me.name,
        content,
        audience,
        team: team?.id || null,
        confirm: true,
      };
      form.hidden = true;
      display.innerHTML = `<section class="stack"><h2>${txt("投稿プレビュー", "Post preview")}</h2>
        ${story({ name: me.name, profile: me.listed && !team ? me.id : null, content, audience, team: team?.name })}
        ${meta(
          team
            ? txt(
                "今後参加するメンバーを含むチーム全員が閲覧できます。",
                "All current and future members of this team can read this.",
              )
            : audience === "friends"
              ? txt(
                  "今後友だちになる人も閲覧できます。",
                  "All current and future mutual friends can read this.",
                )
              : txt(
                  "ログインしていない人も閲覧できます。",
                  "Anyone can read this, including signed-out visitors.",
                ),
        )}
        ${meta(txt("表示名と投稿時刻も表示されます。", "Your display name and posting time are included."))}
        <div class="actions">${action("edit", txt("編集に戻る", "Back to edit"))}
        <button class="btn primary" data-social="publish">${txt("この内容で投稿", "Publish post")}</button></div></section>`;
      display.focus();
    };
  }
  function roster(t) {
    if (!t.accepted)
      return `<article class="card pad stack"><h3>${esc(t.name)}</h3>
      ${meta(esc(t.host) + txt("さんからの招待。参加するとメンバーに表示名が共有されます。", " invited you. Joining shares your display name with members."))}
      <div class="actions">${action("accept", txt("参加する", "Join team"), t.id)}${action("leave", txt("辞退", "Decline"), t.id)}</div></article>`;
    const eligible = network.items.filter(
      (f) => f.status === "friends" && !t.members.some((m) => m.player === f.id),
    );
    return `<article class="card pad stack"><h3>${esc(t.name)}</h3>
      ${teamGamePanel(t)}
      ${link(txt("チームの投稿", "Team posts"), "share?view=team&team=" + t.id, "btn")}
      ${t.members
        .map(
          (
            m,
          ) => `<div class="spread"><span>${esc(m.name)} ${m.captain ? txt("（代表）", "(Captain)") : m.joined ? "" : txt("（招待中）", "(Invited)")}</span>
        ${t.admin && !m.captain ? action("remove", m.joined ? txt("外す", "Remove") : txt("招待取消", "Cancel invite"), t.id, m.player) : ""}</div>`,
        )
        .join("")}
      ${
        t.admin && eligible.length
          ? `<form class="stack" data-invite="${t.id}"><label class="field">${txt("友だちを招待", "Invite a friend")}
        <select name="player" required>${options([["", txt("選択", "Choose a friend")], ...eligible.map((f) => [f.id, f.name])], "")}</select></label>
        <button class="btn">${txt("アプリ内で招待", "Invite in Rally Club")}</button></form>`
          : ""
      }
      ${t.admin && !eligible.length ? link(txt("仲間を探す", "Find friends to invite"), "share?view=players", "link") : ""}
      ${t.admin ? action("disband", txt("チームを解散", "Disband team"), t.id) : action("leave", txt("チームを退会", "Leave team"), t.id)}</article>`;
  }
  function teamPanel() {
    return `<h2>${txt("招待制チーム", "Invite-only teams")}</h2>
      ${meta(txt("チームを作って友だちを招待しましょう。メンバー同士で表示名とチームの投稿を共有し、誰でも次の試合を企画できます。友だちを解除してもチームには残ります。", "Team captains invite friends. All members can see each other’s display names, read team posts and organise games. If you unfriend someone, they stay on the team."))}
      ${teams.map(roster).join("")}
      <form id="new-team" class="card pad stack"><label class="field">${txt("新しいチーム名", "New team name")}
        <input name="name" maxlength="40" required placeholder="${txt("日曜テニス", "Sunday tennis")}"></label>
        <button class="btn primary">${txt("チームを作成", "Create team")}</button></form>`;
  }
  function person(p) {
    const listed = p.listed !== 0;
    return `<div class="listrow spread"><span>${listed ? link(esc(p.name), "player/" + p.id, "link") : esc(p.name)}
      ${p.level ? meta(lvl(p.level)) : ""}</span><div class="actions">${friendControl(p, network)}</div></div>`;
  }
  async function directory() {
    const level = params.has("level") ? tennisLevel(params.get("level")) : tennisLevel(me?.level);
    const query = new URLSearchParams({ level, after: params.get("after") || "" });
    const data = await liveFetch("profiles?" + query);
    const people = data.items.filter((p) => p.id !== me?.id);
    return `<form id="social-search" class="card pad stack"><label class="field">${txt("同じレベルの仲間を探す", "Find players at your level")}
      <select name="level">${options([["", txt("すべてのレベル", "Any level")], ...levelOptions()], level)}</select></label>
      <button class="btn primary">${txt("選手を探す", "Find players")}</button>
      ${link(txt("エリアと空き時間で探す", "Match by area and availability"), "players", "link")}</form>
      ${meta(txt("申請すると相手に表示名が伝わります。", "Friend requests share your display name with the recipient."))}
      ${people.map(person).join("") || meta(txt("このページに該当する人はいません。", "No other players on this page."))}
      ${data.next ? link(txt("次へ", "Next players"), "share?view=players&level=" + level + "&after=" + data.next) : ""}`;
  }
  function friends() {
    const requests = network.items.filter((p) => p.status !== "friends");
    return `<h2>${txt("友だちの近況", "Friends’ activity")}</h2>
      ${requests.map(person).join("")}
      <div class="actions">${link(txt("仲間を探す", "Find players"), "share?view=players", "btn small")}
        ${link(txt("友だち一覧", "Manage friends"), "friends", "link")}</div>`;
  }

  async function feed() {
    const query = new URLSearchParams({ view });
    for (const key of ["author", "team", "before"]) if (params.has(key)) query.set(key, params.get(key));
    const team = view === "team" && teams.find((t) => t.accepted && t.id === query.get("team"));
    if (view === "team" && !team) return meta(txt("チームを表示できません。", "This team is unavailable."));
    const data = await liveFetch(path + "?" + query);
    if (data.me !== (me?.id || null)) throw Error();
    const title = team
      ? esc(team.name)
      : view === "author"
        ? txt("この選手の投稿", "Player posts")
        : view === "mine"
          ? txt("自分の投稿", "My posts")
          : txt("みんなの投稿", "Public posts");
    if (data.next) query.set("before", data.next);
    return `${view === "friends" ? friends() : `<h2>${title}</h2>`}${team ? teamGamePanel(team) : ""}
      ${
        data.items.map(card).join("") ||
        `<div class="card pad stack">${meta(txt("表示できる投稿はまだありません。", "No posts to show yet."))}
        ${link(txt("一緒にプレーする仲間を探す", "Find someone to play with"), "share?view=players", "link")}</div>`
      }
      ${data.next ? link(txt("以前の投稿", "Older posts"), "share?" + query) : ""}`;
  }
  async function load(keepDraft = false) {
    const draft = keepDraft && root.querySelector(".social-compose[open]");
    const author = me;
    const [data, friendsData, teamData] = await Promise.all([
      liveFetch("profiles/me"),
      liveFetch("profiles/friends"),
      liveFetch(path + "?view=teams"),
      libraryReady,
    ]);
    account = data;
    me = data.profile;
    network = friendsData;
    teams = teamData.teams.map((team) => ({
      ...team,
      games: teamData.games.filter((g) => g.team === team.id),
    }));
    if ((me?.id || null) !== network.me || teamData.me !== network.me) throw Error();
    const badge = {
      friends: network.items.filter((p) => p.status === "received").length,
      teams: teams.filter((t) => !t.accepted).length,
    };
    const nav = tabs
      .map(([key, label]) =>
        link(
          label + (badge[key] ? " (" + badge[key] + ")" : ""),
          "share?view=" + key,
          "btn small" + ((view === "team" ? "teams" : view) === key ? " primary" : ""),
        ),
      )
      .join("");
    const prompt = me
      ? ""
      : data.signedIn
        ? link(txt("プロフィールを作成して投稿", "Create a profile to post"), "account", "btn primary")
        : `<a class="btn primary" target="_top" href="/signin-with-chatgpt?return_to=%2F%23share">${txt("ログインして交流する", "Sign in to add friends and post")}</a>`;
    const body =
      view === "players"
        ? await directory()
        : !me && !["public", "author"].includes(view)
          ? ""
          : view === "teams"
            ? teamPanel()
            : await feed();
    if (!active()) return;
    root.innerHTML = `<nav class="actions" aria-label="${txt("テニス仲間", "Share")}">${nav}</nav>
      ${prompt}${me && !["teams", "players", "author"].includes(view) ? compose() : ""}${body}`;
    if (draft && me && me.id === author.id && me.name === author.name && me.listed === author.listed)
      root.querySelector(".social-compose")?.replaceWith(draft);
    else {
      preview = null;
      bindDraft();
    }
  }
  let busy = false;
  async function change(button, body, friend = false) {
    if (busy || !active()) return;
    busy = true;
    button.disabled = true;
    try {
      await liveFetch(friend ? "profiles/friends" : path, { ...body, actor: me.id });
      if (!active()) return;
      if (body.action === "publish") {
        preview = null;
        toast(txt("投稿しました。", "Post shared."));
        if (view !== "mine" || params.has("before")) return go("share?view=mine");
      }
      try {
        await load(body.action !== "publish");
      } catch {
        unavailable();
      }
    } catch (e) {
      if (e.message === "account_changed") unavailable();
      toast(errorMessage(e));
    } finally {
      busy = false;
      button.disabled = false;
    }
  }
  root.onclick = (e) => {
    const button = e.target.closest("[data-social],[data-friend-action]");
    if (!button || button.disabled || !me) return;
    const { social: action, id, kind, player, friendAction } = button.dataset;
    if (friendAction) return change(button, { action: friendAction, id: player }, true);
    if (busy) return;
    if (action === "edit") {
      preview = null;
      root.querySelector("#social-preview").replaceChildren();
      root.querySelector("#social-draft").hidden = false;
      return;
    }
    if (action === "publish") return preview && change(button, preview);
    const warnings = {
      revoke: txt("この投稿とリアクションを削除しますか？", "Delete this post and its reactions?"),
      leave:
        teams.some((t) => t.id === id && t.accepted) &&
        txt(
          "チームを離れると自分のチーム投稿も削除されます。続けますか？",
          "Leaving deletes your posts in this team. Continue?",
        ),
      remove:
        teams.some((t) => t.id === id && t.members.some((m) => m.player === player && m.joined)) &&
        txt(
          "メンバーを外すとその人のチーム投稿も削除されます。続けますか？",
          "Removing a member deletes their posts in this team. Continue?",
        ),
      disband: txt("チームとすべてのチーム投稿を削除しますか？", "Delete the team and all its posts?"),
    };
    if (warnings[action] && !confirm(warnings[action])) return;
    change(button, { action, id, player, kind: button.getAttribute("aria-pressed") === "true" ? "" : kind });
  };
  root.onsubmit = (e) => {
    e.preventDefault();
    const form = e.target,
      data = new FormData(form);
    if (form.id === "social-search") go("share?view=players&level=" + data.get("level"));
    if (form.id === "new-team")
      change(form.querySelector("button"), { action: "create", name: data.get("name") });
    if (form.dataset.invite)
      change(form.querySelector("button"), {
        action: "invite",
        id: form.dataset.invite,
        player: data.get("player"),
      });
  };
  function unavailable() {
    if (active())
      root.innerHTML = meta(
        txt("読み込めませんでした。再読み込みしてください。", "Couldn’t load posts. Please refresh."),
      );
  }
  root.innerHTML = meta(txt("読み込み中…", "Loading…"));
  try {
    await load();
  } catch {
    unavailable();
  }
}

function teamGameLink(game) {
  const time = new Date(game.starts + 9 * 3600000).toISOString().slice(11, 16);
  return link(
    esc(game.date + " · " + time + " JST · " + game.venue) +
      " · " +
      (game.hosting ? txt("管理", "Manage") : txt("詳細・参加", "View & join")),
    "session/" + game.id,
    "link",
  );
}
function teamGamePanel(team) {
  const games = team.games.map(teamGameLink).join("");
  const action =
    team.members.filter((m) => m.joined).length > 1
      ? link(txt("チームでテニスを企画", "Organise a game"), "session/new?team=" + team.id, "btn primary")
      : meta(
          txt(
            "メンバーが参加すると、チーム全員を一度にゲームに招待できます。",
            "Once another member joins, you can invite the whole team to a game.",
          ),
        );
  return `<div class="stack team-games">${action}${games}</div>`;
}

async function mountTeamInvites(root) {
  await libraryReady;
  if (!root?.isConnected || !currentPlayer) return;
  try {
    const { me, items } = await liveFetch("profiles/social?view=inbox");
    if (!root.isConnected || me !== currentPlayer?.id) return;
    root.innerHTML = items.length
      ? `<section class="card pad stack"><h2>${txt("チームからの招待", "Team game invitations")}</h2>
      ${items
        .map(
          (g) => `<div class="spread wrap"><div><strong>${esc(g.name)}</strong><br>${teamGameLink(g)}</div>
        <button type="button" class="btn small" data-dismiss-game="${g.id}">${txt("非表示", "Dismiss")}</button></div>`,
        )
        .join("")}
      ${link(txt("チームを見る", "My teams"), "share?view=teams", "link")}</section>`
      : "";
    root.onclick = async (e) => {
      const button = e.target.closest("[data-dismiss-game]");
      if (!button || button.disabled) return;
      button.disabled = true;
      try {
        await liveFetch("profiles/social", {
          action: "dismissGame",
          actor: me,
          id: button.dataset.dismissGame,
        });
        await mountTeamInvites(root);
      } catch {
        toast(txt("もう一度お試しください。", "Please try again."));
      } finally {
        button.disabled = false;
      }
    };
  } catch {
    if (root.isConnected)
      root.innerHTML = link(txt("チームの招待を確認", "Check team invitations"), "share?view=teams", "link");
  }
}

function setTeamAudience(form, team) {
  form._team = team;
  form.elements.visibility.value = "unlisted";
  form.elements.visibility.disabled = true;
  form.insertAdjacentHTML(
    "afterbegin",
    `<section class="card pad stack"><h2>${esc(team.name)}</h2>
    ${meta(txt("参加済みのメンバー全員にアプリ内で招待を送ります。参加枠は各自で申し込みます。", "All other members will get an invitation in Rally Club. Each person chooses whether to join."))}
    ${meta(txt("リンクを知っている人はチーム外でも閲覧・参加できます。", "Anyone with the link can view and join, including people outside the team."))}
  </section>`,
  );
  form.querySelector(".hostSummary").insertAdjacentHTML(
    "afterend",
    `<div data-team-recipients>
    <strong>${esc(team.name)} · ${txt("招待するメンバー", "Inviting")} (${team.recipients.length})</strong>
    <p>${team.recipients.map(esc).join(txt("、", ", "))}</p>
  </div>`,
  );
}
