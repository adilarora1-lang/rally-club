"use strict";
// Each account's private notes follow its recording library on this device.
function readPractice() {
  if (!recordings) return { logs: [] };
  try {
    const saved = JSON.parse(
      localStorage.getItem("rally-practice/" + recordings.scope),
    );
    if (Array.isArray(saved?.logs)) return saved;
  } catch {}
  // Earlier releases kept one cue without an owner. It cannot safely be
  // assigned to the next guest or account that opens this browser.
  return { logs: [], cue: "" };
}
function savePractice(patch) {
  try {
    if (!recordings) throw Error();
    localStorage.setItem(
      "rally-practice/" + recordings.scope,
      JSON.stringify({ ...readPractice(), ...patch }),
    );
    return true;
  } catch {
    toast(
      txt(
        "このブラウザには保存できませんでした。",
        "Couldn’t save in this browser.",
      ),
    );
    return false;
  }
}
function progressButton(cmd, label, id = "", cls = "btn small") {
  return (
    '<button type="button" class="' +
    cls +
    '" data-progress="' +
    cmd +
    '" data-id="' +
    esc(id) +
    '">' +
    label +
    "</button>"
  );
}
function journalMonth(logs, month) {
  const rows = logs.filter((x) => x.date.slice(0, 7) === month);
  const wins = rows.filter((x) => x.result === "win").length;
  const played = wins + rows.filter((x) => x.result === "loss").length;
  return {
    sessions: rows.length,
    minutes: rows.reduce((sum, x) => sum + x.minutes, 0),
    played,
    wins,
  };
}
function resultChoices() {
  return [
    ["practice", txt("練習", "Practice")],
    ["win", txt("勝ち", "Win")],
    ["loss", txt("負け", "Loss")],
    ["other", txt("その他・引き分け", "Other or draw")],
  ];
}
function progressPanel() {
  const { logs, cue } = readPractice(),
    month = tokyoToday().slice(0, 7);
  const { sessions, minutes, played, wins } = journalMonth(logs, month);
  const stats = [
    [sessions, txt("プレー回数", sessions === 1 ? "Session" : "Sessions")],
    [Math.round(minutes / 6) / 10, txt("時間", "Hours")],
    [
      played ? Math.round((100 * wins) / played) + "%" : "—",
      txt("勝率", "Win rate"),
    ],
  ];
  if (currentPlayer?.level)
    stats.push([
      tennisLevel(currentPlayer.level),
      txt("自己申告レベル", "Self-rated level"),
    ]);
  return `<section class="card pad stack personalMonth">
    <div class="spread wrap"><h2>${txt("今月のテニス", "This month on court")}</h2>
    ${progressButton("log", txt("＋ 記録する", "+ Log a session"))}</div>
    <div class="statStrip">${stats.map(([value, label]) => "<div><strong>" + value + "</strong><span>" + label + "</span></div>").join("")}</div>
    ${meta(txt("このブラウザに記録したプレーのみ。勝率は勝敗を入力した試合が対象です。", "Only sessions you log in this browser count. Win rate uses wins and losses only."))}
    ${cue ? '<div class="focusNote"><strong>' + txt("練習テーマ", "Practice focus") + "</strong><p>" + esc(cue) + "</p></div>" : ""}
    <div class="actions">${progressButton("focus", txt("テーマを設定", "Set practice focus"), "", "link")}${link(txt("練習相手を探す", "Find a practice partner"), "players", "link")}${link(txt("いつものグループ", "My groups"), "groups", "link")}</div>
    ${
      logs.length
        ? "<details><summary>" +
          txt("プレーの履歴", "Session history") +
          " (" +
          logs.length +
          ")</summary>" +
          logs
            .slice()
            .sort((a, b) => b.date.localeCompare(a.date))
            .map(
              (x) =>
                '<div class="listrow"><div>' +
                esc(x.date) +
                " · " +
                x.minutes +
                txt("分", " min") +
                " · " +
                esc(new Map(resultChoices()).get(x.result)) +
                " " +
                esc(x.score) +
                meta(esc(x.note)) +
                "</div>" +
                progressButton("edit-log", txt("編集", "Edit"), x.id) +
                "</div>",
            )
            .join("") +
          "</details>"
        : ""
    }
    </section><div id="my-live-games"></div>`;
}
function logSession(id, fromBooking) {
  const source = fromBooking?.closest("[data-log-date]");
  const entry = readPractice().logs.find((x) => x.id === id);
  const date = entry?.date || source?.dataset.logDate || tokyoToday();
  const minutes = entry?.minutes || source?.dataset.logMinutes || 60;
  block(
    txt("プレーを記録", "Log a session"),
    `<form class="stack" id="log-session" data-id="${esc(id || crypto.randomUUID())}">
    <label class="field">${txt("日付", "Date")}<input name="date" type="date" max="${tokyoToday()}" required value="${esc(date)}"></label>
    <label class="field">${txt("プレー時間（分）", "Minutes played")}<input name="minutes" type="number" min="1" max="1440" required value="${esc(minutes)}"></label>
    <label class="field">${txt("結果", "Result")}<select name="result">${options(resultChoices(), entry?.result || "practice")}</select></label>
    <label class="field">${txt("スコア（任意）", "Score (optional)")}<input name="score" maxlength="50" placeholder="6–4, 6–3" value="${esc(entry?.score)}"></label>
    <label class="field">${txt("次回に向けてのメモ", "Note for next time")}<input name="note" maxlength="180" value="${esc(entry?.note)}"></label>
    ${meta(txt("このブラウザだけに保存します。リーグ順位には影響しません。", "Private to this browser. League standings are unaffected."))}
    <div class="actions"><button class="btn primary">${txt("保存", "Save session")}</button>${entry ? progressButton("delete-log", txt("削除", "Delete"), entry.id) : ""}</div></form>`,
  );
}
function afterPlaying(g, slots) {
  const played = slots.filter((s) => s.mine === "confirmed" || !g.session);
  if (g.cancelled || !played.length) return "";
  const minutes = played.reduce((n, s) => n + (s.end - s.start) / 60000, 0);
  return `<div class="stack afterPlaying" data-log-date="${esc(g.date)}" data-log-minutes="${Math.min(minutes, 1440)}">
    <strong>${txt("プレーを振り返ろう", "How did it go?")}</strong><div class="actions">
    ${progressButton("log", txt("結果を記録", "Log result"), g.id)}
    ${progressButton("footage", txt("動画を追加", "Add footage"), g.session && !g.spare && !played.every((s) => s.guestEntry) ? g.id : "")}
    ${g.role === "host" ? progressButton("repeat", txt("もう一度募集", "Play again"), (g.session ? "session/" : "live/") + g.id) : btn(txt("次のゲームを企画", "Organise a rematch"), "postoptions", "small")}
    ${link(txt("友だちを追加", "Add a friend"), "players", "link")}
    </div></div>`;
}
function inviteGroupButton(kind, id) {
  return progressButton(
    "invite-group",
    txt("グループを招待", "Invite a group"),
    kind + "/" + id,
  );
}
async function groupInbox(el) {
  await libraryReady;
  if (!el?.isConnected || !currentPlayer) return;
  try {
    const { invitations } = await liveFetch("circles");
    if (!el.isConnected) return;
    el.innerHTML = invitations.length
      ? '<section class="card pad stack"><h2>' +
        txt("友だちからの招待", "Invitations from friends") +
        "</h2>" +
        invitations
          .map(
            (i) =>
              '<div class="spread wrap">' +
              link(
                esc(i.name) +
                  " · " +
                  (i.kind === "session"
                    ? txt("練習会を見る", "View session")
                    : txt("ゲームを見る", "View game")),
                i.kind + "/" + i.event,
                "link",
              ) +
              progressButton("dismiss", txt("非表示", "Dismiss"), i.event) +
              "</div>",
          )
          .join("") +
        "</section>"
      : "";
  } catch {
    el.innerHTML = progressButton(
      "retry-inbox",
      txt("招待を再読み込み", "Reload invitations"),
    );
  }
}
async function showGroups(box, invitation = "") {
  try {
    const network = await liveFetch("profiles/friends");
    if (!box.isConnected) return;
    if (!network.me) {
      box.innerHTML =
        meta(
          txt(
            "プロフィールを作成し、友だちをグループに保存できます。",
            "Sign in and create a profile to save groups of friends.",
          ),
        ) + link(txt("アカウント", "Account"), "account");
      return;
    }
    const friends = network.items.filter((p) => p.status === "friends");
    const { groups } = await liveFetch(
      invitation ? "circles" : "circles?history=1",
    );
    if (!box.isConnected) return;
    const names = new Map(friends.map((p) => [p.id, p.name]));
    box.groupData = { groups, friends, invitation };
    box.innerHTML =
      meta(
        invitation
          ? txt(
              "招待した人のホームにリンクが届きます。リンクの転送が可能です。参加枠は各自で予約してください。",
              "Selected friends receive a forwardable link on Home. Each player must reserve their place.",
            )
          : txt(
              "自分だけが見られる友だちリストです。募集を作成してからグループを招待できます。",
              "Only you can see these lists. Create a game or session, then invite your group.",
            ),
      ) +
      groups
        .map(
          (
            g,
          ) => `<article class="card pad stack"><h2>${esc(g.name)} · ${g.members.length}</h2>
        ${meta(g.members.map((id) => esc(names.get(id))).join(" · "))}
        ${
          g.history?.length
            ? "<details><summary>" +
              txt("募集・共有動画", "Games & shared footage") +
              "</summary>" +
              g.history
                .map(
                  (h) =>
                    '<div class="listrow">' +
                    link(
                      dayLabel(h.date) +
                        " · " +
                        esc(h.title) +
                        (h.clips
                          ? " · " + h.clips + txt("本の動画", " videos")
                          : ""),
                      h.kind + "/" + h.event,
                      "link",
                    ) +
                    progressButton(
                      "repeat",
                      txt("再募集", "Repeat"),
                      h.kind + "/" + h.event,
                    ) +
                    "</div>",
                )
                .join("") +
              "</details>"
            : ""
        }
        <div class="actions">${invitation && g.members.length ? progressButton("send-group", txt("このメンバーを招待", "Invite these friends"), g.id, "btn primary") : ""}
        ${progressButton("edit-group", txt("編集", "Edit"), g.id)}
        ${!invitation ? link(txt("練習会を企画", "Organise a session"), "session/new", "btn small") : ""}</div></article>`,
        )
        .join("") +
      '<div class="actions">' +
      (friends.length
        ? progressButton("edit-group", txt("＋ 新しいグループ", "+ New group"))
        : meta(
            txt(
              "まず友だちを追加してください。",
              "Add a friend to start your first group.",
            ),
          )) +
      link(txt("友だち・申請", "Friends & requests"), "friends", "link") +
      link(txt("選手を探す", "Find players"), "players", "link") +
      '</div><p role="status"></p>';
  } catch {
    box.innerHTML = progressButton(
      "retry-groups",
      txt("もう一度試す", "Retry"),
    );
    box.dataset.invitation = invitation;
  }
}
function groupEditor(box, g) {
  const { friends } = box.groupData;
  box.innerHTML = `<form id="circle-form" class="stack" data-id="${esc(g?.id)}">
    <label class="field">${txt("グループ名", "Group name")}<input required maxlength="60" name="group" value="${esc(g?.name)}"></label>
    <fieldset class="stack"><legend>${txt("友だちを選択（1〜50名）", "Choose 1–50 friends")}</legend>
    ${friends.map((f) => '<label><input type="checkbox" value="' + esc(f.id) + '" name="friend" ' + (g?.members.includes(f.id) ? "checked" : "") + "> " + esc(f.name) + "</label>").join("")}</fieldset>
    <div class="actions"><button class="btn primary">${txt("保存", "Save group")}</button>${progressButton("back", txt("戻る", "Back"))}
    ${g ? progressButton("delete-group", txt("グループを削除", "Delete group"), g.id) : ""}</div><p role="status"></p></form>`;
}
async function changeGroup(box, data) {
  if (box.dataset.saving) return;
  box.dataset.saving = "yes";
  try {
    const result = await liveFetch("circles", data);
    if (!box.isConnected) return;
    if (data.action === "invite") {
      box.querySelector("[role=status]").textContent = txt(
        result.sent + "人に新しく招待を送りました。",
        "New invitations sent · " + result.sent,
      );
    } else await showGroups(box, box.groupData.invitation);
  } catch (e) {
    const status = box.querySelector("[role=status]");
    if (status)
      status.textContent =
        e.message === "check_members"
          ? txt(
              "友だちを1〜50名選択してください。",
              "Check your list and choose 1–50 current friends.",
            )
          : txt(
              "保存できませんでした。内容を確認してください。",
              "Couldn’t save. Check the group and invitation.",
            );
  } finally {
    delete box.dataset.saving;
  }
}
document.addEventListener("submit", (event) => {
  const f = event.target;
  if (!["log-session", "circle-form"].includes(f.id)) return;
  event.preventDefault();
  const data = new FormData(f);
  if (f.id === "circle-form")
    return changeGroup(f.closest("[data-groups]"), {
      action: "save",
      id: f.dataset.id || undefined,
      name: data.get("group"),
      members: data.getAll("friend"),
    });
  const x = {
    ...Object.fromEntries(data),
    id: f.dataset.id,
    minutes: Number(data.get("minutes")),
  };
  if (
    savePractice({
      logs: [x, ...readPractice().logs.filter((row) => row.id !== x.id)],
    })
  )
    closeAndGo("profile");
});
document.addEventListener("click", async (event) => {
  const b = event.target.closest("[data-progress]");
  if (!b) return;
  const id = b.dataset.id,
    box = b.closest("[data-groups]");
  if (box?.dataset.saving) return;
  switch (b.dataset.progress) {
    case "focus":
      return $("#practice-cue input").focus();
    case "log":
      return logSession(id, b);
    case "edit-log":
      return logSession(id);
    case "delete-log":
      if (
        confirm(txt("この記録を削除しますか？", "Delete this session log?")) &&
        savePractice({ logs: readPractice().logs.filter((x) => x.id !== id) })
      )
        closeAndGo("profile");
      return;
    case "footage":
      return studioUpload(false, id);
    case "repeat":
      try {
        if (id.startsWith("live/")) {
          const game = await liveFetch("games/" + id.split("/")[1]);
          if (b.isConnected && game.isHost) postGame(game);
          return;
        }
        const s = await liveFetch("sessions/" + id.split("/")[1]);
        if (b.isConnected && s.host) repeatSession(s);
      } catch {
        toast(txt("再募集できません。", "Couldn’t repeat this game."));
      }
      return;
    case "invite-group":
      block(
        txt("グループを招待", "Invite a group"),
        '<div class="stack" data-groups></div>',
      );
      return showGroups($("#modal [data-groups]"), id);
    case "edit-group":
      return groupEditor(
        box,
        box.groupData.groups.find((g) => g.id === id),
      );
    case "back":
      return showGroups(box, box.groupData.invitation);
    case "retry-groups":
      return showGroups(box, box.dataset.invitation);
    case "delete-group":
      if (
        confirm(
          txt(
            "リストを削除しますか？送信済みの招待は残ります。",
            "Delete this list? Previously sent invitations remain valid.",
          ),
        )
      )
        return changeGroup(box, { action: "delete", id });
      return;
    case "send-group": {
      const [kind, eventId] = box.groupData.invitation.split("/");
      const group = box.groupData.groups.find((g) => g.id === id);
      if (
        confirm(
          txt(
            group.members.length + "人にこの招待リンクを共有しますか？",
            "Share this invitation link with " +
              group.members.length +
              " friends?",
          ),
        )
      )
        return changeGroup(box, {
          action: "invite",
          kind,
          event: eventId,
          id,
          members: group.members,
        });
      return;
    }
    case "retry-inbox":
      return groupInbox(b.parentElement);
    case "dismiss":
      try {
        await liveFetch("circles", { action: "dismiss", event: id });
        await groupInbox($("#group-inbox"));
      } catch {
        toast(txt("もう一度お試しください。", "Please try again."));
      }
  }
});

// Counts only include the tags a player confirmed, never scan candidates.
function taggedMoments(tags, key) {
  if (!key) return tags;
  const [kind, stroke] = key.split("/");
  return tags.filter(
    (t) => t.kind === kind && (!stroke || (t.stroke || "unknown") === stroke),
  );
}
function statControl(count, key, label = "", record = null) {
  const [kind, stroke] = key.split("/");
  const desc = (stroke ? strokeNames()[stroke] + " · " : "") + tagNames()[kind];
  const content = label
    ? "<strong>" + count + "</strong><span>" + label + "</span>"
    : count;
  if (!count) return label ? "<div>" + content + "</div>" : "0";
  const data =
    ' aria-label="' +
    esc(txt("再生", "Replay") + " · " + desc + " · " + count) +
    '" class="statJump"';
  if (record)
    return (
      "<a" +
      data +
      ' href="#recording/' +
      esc(record.id) +
      "?panel=stats&amp;filter=" +
      encodeURIComponent(key) +
      '">' +
      content +
      "</a>"
    );
  return (
    '<button type="button"' +
    data +
    ' data-progress="' +
    (route() === "profile" ? "aggregate" : "filter-stat") +
    '" data-id="' +
    esc(key) +
    '">' +
    content +
    "</button>"
  );
}
function reviewSummary(tags) {
  const endings = tags.filter((t) =>
    ["winner", "error", "forced", "fault"].includes(t.kind),
  );
  const errors = endings.filter((t) => t.kind === "error");
  const options = ["backhand", "forehand"].map((side) => ({
    key: "error/" + side,
    count: errors.filter((t) => t.stroke === side).length,
    cue:
      side === "backhand"
        ? txt(
            "バックハンドでクロスに10球続ける",
            "Sustain a 10-ball crosscourt backhand rally",
          )
        : txt(
            "フォアハンドでクロスに10球続ける",
            "Sustain a 10-ball crosscourt forehand rally",
          ),
  }));
  options.push({
    key: "fault",
    count: endings.filter((t) => t.kind === "fault").length,
    cue: txt(
      "セカンドサーブを10本打ち、入った本数を記録する",
      "Hit 10 second serves and count how many land in",
    ),
  });
  const top = options.sort((a, b) => b.count - a.count)[0];
  return {
    endings: endings.length,
    errors: errors.length,
    top: top.count >= 2 ? top : null,
  };
}
function practiceSuggestion(tags) {
  const { top } = reviewSummary(tags);
  if (!top) return "";
  const desc = tagLabel({
    kind: top.key.split("/")[0],
    stroke: top.key.split("/")[1],
  });
  return `<div class="focusNote stack"><strong>${txt("次回の練習案", "A drill to try")}</strong>
    ${meta(txt("自分で確認した記録", "From your confirmed tags") + " · " + esc(desc) + " × " + top.count)}
    <p>${top.cue}</p><div class="actions">${progressButton("filter-stat", txt("映像を見る", "Watch these clips"), top.key)}
    ${progressButton("save-drill", txt("次の練習テーマに", "Save as practice focus"), top.cue)}</div></div>`;
}
function reviewTrend(records) {
  const rows = records
    .map((r) => ({ r, ...reviewSummary(ownMatchTags(r)) }))
    .filter((x) => x.endings)
    .slice(0, 5);
  if (rows.length < 2) return "";
  return `<div class="stack"><h3>${txt("確認した結果に占めるアンフォーストエラー", "Unforced errors among your tagged outcomes")}</h3>
    ${meta(txt("追加した順。ウィナー、各エラー、ダブルフォルトのみ。確認範囲が異なるため試合全体のエラー率ではありません。", "Newest upload first. Includes winners, errors and double faults. Partial reviews can skew these proportions."))}
    ${rows
      .map(
        ({
          r,
          errors,
          endings,
        }) => `<div class="reviewBar">${link(esc(r.name), "recording/" + r.id + "?panel=stats" + (errors ? "&filter=error" : ""), "link")}
    <meter min="0" max="${endings}" value="${errors}" aria-label="${esc(r.name)}"></meter><span>${errors} / ${endings}</span></div>`,
      )
      .join("")}</div>`;
}
function statList(s, visible) {
  const filter = s.statFilter;
  const hits = visible
    .filter(({ tag }) => taggedMoments([tag], filter).length)
    .sort((a, b) => a.tag.at - b.tag.at);
  return `<div class="statList">${filter ? '<div class="spread wrap"><strong tabindex="-1" id="filter-title">' + esc(tagLabel({ kind: filter.split("/")[0], stroke: filter.split("/")[1] })) + " · " + hits.length + "</strong>" + progressButton("filter-stat", txt("すべて表示", "Show all")) + "</div>" : ""}
    <div class="tagList">${hits
      .map(
        ({ tag, index }) =>
          "<div>" +
          progressButton(
            "watch-tag",
            time(tag.at) + " · " + esc(tagLabel(tag)),
            tag.at,
            "link",
          ) +
          (s.record
            ? studioButton(txt("削除", "Remove"), "untag", index, "link minor")
            : "") +
          "</div>",
      )
      .join("")}</div></div>`;
}
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-progress]");
  if (!button) return;
  const key = button.dataset.id,
    s = reviewSession;
  switch (button.dataset.progress) {
    case "aggregate": {
      const links = [];
      for (const r of [...state.uploads].reverse()) {
        if (r.kind && r.kind !== "match") continue;
        for (const t of taggedMoments(ownMatchTags(r), key)) {
          links.push(
            link(
              esc(r.name) + " · " + time(t.at) + " · " + esc(tagLabel(t)),
              "recording/" +
                r.id +
                "?panel=stats&filter=" +
                encodeURIComponent(key) +
                "&t=" +
                t.at,
              "link",
            ),
          );
        }
      }
      return block(
        txt("確認した場面", "Confirmed moments"),
        '<div class="stack replayIndex">' + links.join("") + "</div>",
      );
    }
    case "save-drill":
      if (savePractice({ cue: key }))
        toast(txt("次の練習テーマを保存しました", "Saved for your next game"));
      return;
    case "filter-stat":
      s.statFilter = key;
      drawStats(s);
      ($("#filter-title") || $("#stats-box .statJump"))?.focus();
      return;
    case "watch-tag":
      s.player.currentTime = Math.max(0, Number(key) - 3);
      s.stopMatchClip = Number(key) + 2;
      s.player.scrollIntoView({ block: "nearest" });
      s.player.play().catch(() => {
        s.stopMatchClip = null;
      });
  }
});
