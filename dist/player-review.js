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
  let body = heading(
    txt("マイゲーム", "My game"),
    meta(
      txt(
        "このブラウザに保存した試合と練習テーマ",
        "Your match reviews and practice focus on this device",
      ),
    ),
  );
  body += progressPanel();
  body +=
    '<div class="gameOverview card pad stack"><h2>' +
    (latest
      ? esc(latest.name)
      : txt("最初の試合を振り返ろう", "Review your first match")) +
    "</h2>" +
    meta(
      latest
        ? txt("最近追加した試合", "Most recently added match")
        : txt(
            "試合動画を選び、自分のショットを1つ確認すると、ここに記録されます。",
            "Add a match and confirm one shot for yourself to start your record.",
          ),
    ) +
    '<div class="actions">' +
    (latest
      ? link(
          txt("レビューを続ける", "Continue review"),
          "recording/" + latest.id,
          "btn primary",
        )
      : btn(txt("試合動画を追加", "Add a match"), "upload", "primary")) +
    link(txt("選手プロフィール", "My player profile"), "account", "btn") +
    link(txt("友だち・申請", "Friends & requests"), "friends", "btn") +
    "</div></div>";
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
    const moments = reviewed
      .flatMap((r) =>
        ownMatchTags(r)
          .slice()
          .reverse()
          .map((t) => ({ r, t })),
      )
      .slice(0, 5);
    body +=
      '<section class="section card pad stack replayIndex"><h2>' +
      txt("もう一度見る", "Watch it back") +
      "</h2>" +
      moments
        .map(({ r, t }) =>
          link(
            esc(tagLabel(t)) + " · " + time(t.at) + " · " + esc(r.name),
            "recording/" + r.id + "?panel=stats&t=" + t.at,
            "link",
          ),
        )
        .join("") +
      "</section>";
  }
  body +=
    '<section class="section card pad stack"><h2>' +
    txt("次の練習テーマ", "Next time on court") +
    '</h2><form class="stack" id="practice-cue"><label class="field">' +
    txt("練習したいことを1つ", "One thing to practise") +
    '<input name="cue" maxlength="120" value="' +
    esc(readPractice().cue || "") +
    '" placeholder="' +
    txt(
      "例：セカンドサーブのトスを安定させる",
      "e.g. Keep my toss steady on second serves",
    ) +
    '"></label><div class="actions"><button class="btn small">' +
    txt("保存", "Save focus") +
    "</button>" +
    btn(txt("練習動画を追加", "Review a practice clip"), "practice") +
    '</div><span role="status"></span></form></section>';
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
  viewer.insertAdjacentHTML(
    "beforeend",
    link(txt("マイゲームを見る", "Open My game"), "profile", "link"),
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
