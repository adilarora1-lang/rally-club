"use strict";
function ownMatchTags(record) {
  return (record.tags || []).filter((t) => (t.side || "player") === "player");
}
function myGameReview() {
  const records = (state.uploads || []).slice().reverse();
  const matches = records.filter((r) => !r.kind || r.kind === "match");
  const reviewed = matches.filter((r) => ownMatchTags(r).length);
  const latest = matches[0];
  const tags = reviewed.flatMap(ownMatchTags);
  const { cue = "", pin } = readPractice();
  const { moments, best, selected } = progressClip(reviewed, pin);
  queueMicrotask(watchProgressSchedule);
  let body = heading(
    txt("上達の記録", "My progress"),
    meta(
      txt(
        "アカウントに紐づけた予約は他の端末でも確認できます。ゲスト予約、プレーの記録、練習テーマ、未共有の動画はこのブラウザのみです。元の動画は保管してください。",
        "Bookings linked to your account sync across devices. Guest bookings, logs, goals and private videos stay in this browser. Keep your original files.",
      ),
    ) +
      '<div class="actions progressLinks">' +
      link(txt("ホームで予定を見る", "My schedule on Home"), "home", "link") +
      link(txt("上達サポート","Improve"),"improve","link") +
      link(txt("共有動画を管理","Manage shared clips"),"share?view=videos","link") +
      (currentPlayer?.listed?link(txt("公開プロフィール","My public profile"),"player/"+currentPlayer.id,"link"):link(txt("プロフィール設定","Profile settings"),"account","link")) +
      "</div>",
  );
  body += '<div id="my-live-games"></div>';
  if (!latest) body += progressPanel();
  body += progressReview(latest, best, selected);
  body += progressPractice(tags, cue);
  if (latest) body += progressPanel();
  if (reviewed.length) {
    const kinds = ["winner", "error", "forced", "fault"];
    body +=
      '<section class="section card pad stack"><h2>' +
      txt("自分で確認した記録", "My confirmed stats") +
      "</h2>" +
      meta(
        txt(
          "自分用に記録した場面のみ。数値は合計です。",
          "Counts cover moments you tagged for yourself. Partially reviewed matches contribute partial counts.",
        ),
      ) +
      '<div class="statStrip">' +
      kinds
        .map((k) =>
          statControl(
            tags.filter((t) => t.kind === k).length,
            k,
            tagNames()[k],
          ),
        )
        .join("") +
      "</div><details><summary>" +
      txt("フォアハンドとバックハンドの内訳", "Compare forehand and backhand") +
      "</summary>" +
      '<div class="strokeWrap">' +
      strokeTable(tags.map((tag) => ({ tag }))) +
      "</div></details>" +
      reviewTrend(reviewed) +
      (reviewed.length > 1
        ? "<h3>" +
          txt("試合別の比較", "Compare match reviews") +
          '</h3><div style="overflow:auto"><table class="table compareGames"><thead><tr><th>' +
          txt("試合", "Match") +
          "</th>" +
          kinds.map((k) => "<th>" + tagNames()[k] + "</th>").join("") +
          "</tr></thead><tbody>" +
          reviewed
            .map(
              (r) =>
                "<tr><th>" +
                link(
                  esc(r.name),
                  "recording/" + r.id + "?panel=stats",
                  "link",
                ) +
                "</th>" +
                kinds
                  .map(
                    (k) =>
                      '<td data-label="' +
                      esc(tagNames()[k]) +
                      '">' +
                      statControl(
                        ownMatchTags(r).filter((t) => t.kind === k).length,
                        k,
                        "",
                        r,
                      ) +
                      "</td>",
                  )
                  .join("") +
                "</tr>",
            )
            .join("") +
          "</tbody></table></div>"
        : "") +
      "</section>";
    const recent = moments.filter((m) => m !== best).slice(0, 5);
    if (recent.length)
      body +=
        '<section class="card pad stack replayIndex"><h2>' +
        txt("その他の場面", "More clips") +
        "</h2>" +
        recent
          .map(
            (m) =>
              '<div class="spread wrap">' +
              link(
                esc(tagLabel(m.t)) +
                  " · " +
                  time(m.t.at) +
                  " · " +
                  esc(m.r.name),
                replayPath(m),
                "link",
              ) +
              pinButton(m) +
              "</div>",
          )
          .join("") +
        "</section>";
  }
  body +=
    '<div class="actions progressLinks">' +
    link(txt("選手プロフィール", "My player profile"), "account", "link") +
    link(txt("友だち・申請", "Friends & requests"), "friends", "link") +
    link(txt("いつものグループ", "My groups"), "groups", "link") +
    "</div>";
  const league = season();
  const history =
    league.id !== demoId
      ? [...fixtures(league), ...finals(league)].filter(
          (f) => f.entry?.confirmed && [f.a, f.b].includes(state.person),
        )
      : [];
  if (history.length)
    body +=
      '<section class="section"><h2>' +
      txt("リーグ戦績", "League results") +
      "</h2>" +
      history.map(fixtureRow).join("") +
      "</section>";
  const reels = records.filter((r) => r.kind === "reel");
  if (reels.length)
    body +=
      '<section class="section card pad stack"><h2>' +
      txt("ハイライト", "My highlights") +
      "</h2>" +
      reels
        .map((r) => link(esc(r.name), "recording/" + r.id, "link"))
        .join("") +
      "</section>";
  const saved = (state.points || [])
    .map((i) => action(time(start(i)) + " · " + pointName(i), "savedpoint", i))
    .concat(
      (state.shares || []).map((x) => action(esc(x.title), "savedreel", x.id)),
    );
  if (saved.length)
    body +=
      '<section class="section card pad stack"><h2>' +
      txt("デモで保存したクリップ", "Saved demo clips") +
      "</h2>" +
      saved.join(" ") +
      "</section>";
  return '<div class="playerDashboard">' + body + "</div>";
}
document.addEventListener("submit", (e) => {
  if (e.target.id !== "practice-cue") return;
  e.preventDefault();
  if (!savePractice({ cue: e.target.elements.cue.value.trim() })) return;
  refresh();
  toast(txt("練習テーマを保存しました", "Practice focus saved"));
  $("#practice-cue input").focus();
  $("#practice-cue [role=status]").textContent = txt(
    "保存しました",
    "Focus saved",
  );
});
function organizeReview(s) {
  if (!s.record) return;
  const area = s.room.querySelector(".studioGrid"),
    screen = area.querySelector(".studioScreen");
  const sections = [
    ["rallies", "my-rallies", txt("自分のラリー", "My rallies")],
    ["forehand", "forehand-box", txt("フォア・バック分析", "Stroke coach")],
    ["review", "match-queue", txt("場面", "Moments")],
    ["stats", "stats-box", txt("スタッツ", "Stats")],
    ["technique", "pose-box", txt("フォーム", "Technique")],
    ["highlight", "reel-editor", txt("編集", "Highlight")],
    ["share", "share-box", txt("共有", "Share")],
  ].filter(([, id]) => area.querySelector("#" + id));
  const controls = document.createElement("div");
  controls.className = "reviewModes";
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", txt("レビューの目的", "Review tools"));
  const tools = document.createElement("div");
  tools.className = "stack reviewTools";
  const extra = area.querySelector("#scan-box");
  function choose(key) {
    if (!sections.some(([k]) => k === key)) key = sections[0][0];
    for (const [k, id] of sections) {
      tools.querySelector("#" + id).hidden = k !== key;
      controls
        .querySelector('[data-mode="' + k + '"]')
        .setAttribute("aria-pressed", String(k === key));
    }
    if (extra) extra.hidden = key !== "technique";
    if (key !== "rallies" && s.rallyPlaylist) {
      s.rallyPlaylist = null;
      s.showRallyMarker();
      s.refreshRallies();
      s.stopMatchClip = null;
      s.player.pause();
    }
    s.modeKey = key;
    if(key==="forehand")s.openForehands?.();
    else s.stopForehands?.();
  }
  for (const [key, id, label] of sections) {
    tools.append(area.querySelector("#" + id));
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chip";
    button.dataset.mode = key;
    button.textContent = label;
    button.setAttribute("aria-controls", id);
    button.onclick = () => choose(key);
    controls.append(button);
  }
  if (extra) tools.append(extra);
  const viewer = document.createElement("div");
  viewer.className = "stack";
  viewer.append(screen);
  const entry =
    readPractice().logs.find(
      (x) => x.id === (s.record.practiceId || s.record.sessionId),
    ) || s.record.practiceDetails;
  if (entry)
    viewer.insertAdjacentHTML(
      "beforeend",
      meta(
        [entry.date, entry.hour, entry.venue, entry.partner]
          .filter(Boolean)
          .map(esc)
          .join(" · "),
      ),
    );
  viewer.insertAdjacentHTML(
    "beforeend",
    link(txt("上達の記録に戻る", "Back to My progress"), "profile", "link"),
  );
  const panel = document.createElement("div");
  panel.className = "stack";
  panel.append(controls, tools);
  area.replaceChildren(viewer, panel);
  s.chooseMode = choose;
  choose(
    qs().get("panel") ||
      (s.record.kind === "practice"
        ? "technique"
        : s.record.kind === "reel"
          ? "share"
          : s.record.courtView
            ? "review"
            : "rallies"),
  );
}

function pinButton({ r, t }) {
  return progressButton(
    "pin",
    txt("お気に入りに設定", "Pin as best clip"),
    JSON.stringify({ record: r.id, at: t.at, kind: t.kind }),
    "link",
  );
}
function progressClip(records, pin) {
  const moments = records.flatMap((r) =>
    ownMatchTags(r)
      .slice()
      .reverse()
      .filter((t) => Number.isFinite(t.at) && t.at >= 0)
      .map((t) => ({ r, t })),
  );
  const selected = moments.find(
    ({ r, t }) =>
      r.id === pin?.record &&
      t.at === pin.at &&
      (!pin.kind || pin.kind === t.kind),
  );
  return {
    moments,
    best:
      selected || moments.find(({ t }) => t.kind === "winner") || moments[0],
    selected,
  };
}
function replayPath({ r, t }) {
  return "recording/" + r.id + "?panel=stats&t=" + t.at;
}
function progressPractice(tags, cue) {
  const suggestion = reviewSummary(tags).top;
  const drill =
    cue ||
    suggestion?.cue ||
    txt(
      "クロスのラリーを10球続けてみよう",
      "Try to keep a crosscourt rally going for 10 shots",
    );
  const fromTags = !cue && suggestion;
  return `<section class="card pad stack practiceGoal">
    <h2>${txt("次の練習テーマ", "Next time on court")}</h2>
    <div class="${cue ? "focusNote" : "progressDrill"}">
      ${
        fromTags
          ? meta(
              txt("自分で確認した記録", "From your confirmed tags") +
                " · " +
                esc(
                  tagLabel({
                    kind: suggestion.key.split("/")[0],
                    stroke: suggestion.key.split("/")[1],
                  }),
                ) +
                " × " +
                suggestion.count,
            )
          : ""
      }
      <strong>${esc(drill)}</strong>
      <div class="actions">
      ${fromTags ? progressButton("aggregate", txt("この場面を見る", "Watch these clips"), suggestion.key, "link") : ""}
      ${!cue ? progressButton("choose-drill", txt("目標にする", "Use this drill"), drill, "link") : ""}
      ${link(txt("練習相手を探す", "Find a hitting partner"), "players", "link")}
      </div>
    </div>
    <form class="stack" id="practice-cue"><label class="field">${txt("練習したいことを1つ", "One thing to practise")}
    <input name="cue" maxlength="120" value="${esc(cue)}" placeholder="${txt("例：セカンドサーブのトスを安定させる", "e.g. Keep my toss steady on second serves")}"></label>
    <div class="actions"><button class="btn small">${txt("保存", "Save focus")}</button>
    ${btn(txt("練習動画を追加", "Review a practice clip"), "practice", "small")}</div>
    <span role="status"></span></form>
    </section>`;
}
function progressReview(latest, best, selected) {
  const label = selected
    ? txt("お気に入りの場面", "Your best clip")
    : best?.t.kind === "winner"
      ? txt("直近のウィナー", "Latest winner")
      : txt("最近確認した場面", "Latest confirmed clip");
  return `<section class="gameOverview card pad stack">
    <h2>${best ? label : latest ? txt("動画を振り返る", "Continue your review") : txt("動画で振り返る", "Review a video")}</h2>
    ${
      best
        ? `<div class="progressReplay">${link("▶ " + time(best.t.at) + " · " + esc(tagLabel(best.t)), replayPath(best), "btn primary")}
      <span>${esc(best.r.name)}</span></div>
      <div class="actions">${link(txt("クリップを作成", "Make a clip"), "recording/" + best.r.id + "?panel=highlight", "link")}
      ${selected ? progressButton("unpin", txt("お気に入りを解除", "Unpin clip"), "", "link") : pinButton(best)}</div>`
        : ""
    }
    ${
      latest
        ? `<div class="progressContinue">${best?.r === latest ? "" : meta(txt("最近追加した試合", "Most recently added match") + " · " + esc(latest.name))}
      ${link(txt("レビューを続ける", "Continue review"), "recording/" + latest.id, best ? "link" : "btn primary")}</div>`
        : `${meta(txt("見どころを提案します。自分で確認したショットだけが記録に残ります。", "Find highlights, then confirm the shots you want to count."))}
      ${btn(txt("試合動画を選ぶ", "Choose a match video"), "upload", "small")}`
    }
    ${link(txt("動画一覧", "All recordings"), "video", "link")}
    </section>`;
}
