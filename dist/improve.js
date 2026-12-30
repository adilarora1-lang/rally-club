"use strict";
// Insights are recomputed from this library on every visit. Never save a
// derived count, a frame, the wording of a question or a list of opponents.
const improveKinds = ["winner", "error", "forced", "fault"];
const improveQuestions = () => [
  ["overview", txt("次の練習で何を試す？", "What should I practise next?")],
  ["strength", txt("何がうまくいった？", "What worked well?")],
  ["forehand", txt("フォアハンドを見直す", "How was my forehand?")],
  ["backhand", txt("バックハンドを見直す", "How was my backhand?")],
  ["serve", txt("ダブルフォルトを見直す", "Where did I double fault?")],
];
function improveOriginal(r) {
  return !r.kind || r.kind === "match" || r.kind === "practice";
}
function improvePracticeMode(record) {
  return ["rally", "serve"].includes(record.coach?.mode);
}
function improveOutcomes(record) {
  if (!improveOriginal(record) || improvePracticeMode(record)) return [];
  // Older Stats tags use whole seconds. If Coach and Stats labelled the
  // same outcome, keep the more precise frame. Exclude conflicting endings
  // from comparisons until the player resolves them in the original video.
  const endings = new Map();
  for (const tag of ownMatchTags(record)) {
    if (
      !Number.isFinite(tag.at) ||
      tag.at < 0 ||
      !improveKinds.includes(tag.kind)
    )
      continue;
    const second = Math.floor(tag.at);
    const previous = endings.get(second);
    if (previous === null) continue;
    if (!previous) {
      endings.set(second, tag);
      continue;
    }
    const known = (t) => t.stroke && t.stroke !== "unknown";
    if (
      previous.kind !== tag.kind ||
      (known(previous) && known(tag) && previous.stroke !== tag.stroke)
    ) {
      endings.set(second, null);
    } else if (
      previous.at !== tag.at &&
      !Number.isInteger(previous.at) &&
      !Number.isInteger(tag.at)
    ) {
      endings.set(second, null);
    } else {
      const precise = Number.isInteger(tag.at) ? previous : tag;
      endings.set(second, precise);
    }
  }
  return [...endings.values()].filter(Boolean);
}
function improveFiltered(tags, focus) {
  if (focus === "strength") return tags.filter((t) => t.kind === "winner");
  if (focus === "serve") return tags.filter((t) => t.kind === "fault");
  if (["forehand", "backhand"].includes(focus))
    return tags.filter((t) => t.kind !== "fault" && t.stroke === focus);
  return tags;
}
// One thing to work on and one repeatable strength at most. Require two
// distinct, unambiguous timestamps. Forced errors never count as unforced.
function improveInsights(tags, focus) {
  const evidence = improveFiltered(tags, focus)
    .slice()
    .sort((a, b) => a.at - b.at);
  const problem = reviewSummary(evidence).top;
  const rows = [];
  if (problem) rows.push({ key: problem.key, cue: problem.cue });
  const wins = ["forehand", "backhand"]
    .map((side) => ({
      key: "winner/" + side,
      count: taggedMoments(evidence, "winner/" + side).length,
    }))
    .sort((a, b) => b.count - a.count);
  if (wins[0].count >= 2) {
    const fore = wins[0].key === "winner/forehand";
    rows.push({
      key: wins[0].key,
      cue: fore
        ? txt(
            "フォアのウィナーと同じコースを狙って5球打つ",
            "Aim five forehands at the same target as your winner",
          )
        : txt(
            "バックのウィナーと同じコースを狙って5球打つ",
            "Aim five backhands at the same target as your winner",
          ),
    });
  }
  return rows.map((row) => {
    const matches = taggedMoments(evidence, row.key);
    const [kind, stroke] = row.key.split("/");
    // Contrast a miss with a winner only for the same stroke. For a
    // strength question compare the two winning shots themselves.
    const contrast =
      kind === "error" && taggedMoments(evidence, "winner/" + stroke)[0];
    return {
      ...row,
      kind,
      stroke,
      count: matches.length,
      pair: [matches[0], contrast || matches.at(-1)],
    };
  });
}
function improveCohort(r) {
  const practice = r.kind === "practice";
  const mode = r.coach?.mode;
  const format = practice ? "practice" : r.rallyFormat;
  if (!["practice", "singles", "doubles"].includes(format)) return null;
  return [
    format,
    mode === "rally" || mode === "serve"
      ? mode
      : mode === "match" || !practice
        ? "match"
        : "unspecified",
  ].join("/");
}
function improveComparable(records, record, focus) {
  const group = improveCohort(record);
  if (!group) return [];
  const seen = new Set([record.fingerprint || record.id]);
  const rows = [];
  // The library is newest first. Earlier uploads only, with no re-imports.
  for (const r of records.slice(records.indexOf(record))) {
    const key = r.fingerprint || r.id;
    if (
      !improveOriginal(r) ||
      improveCohort(r) !== group ||
      (r !== record && seen.has(key))
    )
      continue;
    const tags = improveFiltered(improveOutcomes(r), focus);
    if (!tags.length) continue;
    seen.add(key);
    rows.push({ r, tags });
    if (rows.length === 4) break;
  }
  return rows[0]?.r === record ? rows : [];
}
function improveTime(at) {
  // Match the studio clock without exposing floating-point noise in narrow cards.
  return Number.isInteger(at) ? time(at) : pointClock(at);
}
function improveClipLink(record, t) {
  return link(
    "▶ " + improveTime(t.at) + " · " + esc(tagLabel(t)),
    replayPath({ r: record, t }),
    "link",
  );
}
function improveSummary(record, tags) {
  if (improvePracticeMode(record))
    return `<section class="im-score"><h2>${record.coach.mode === "serve" ? txt("サーブ練習", "Serve practice") : txt("ラリー練習", "Rally practice")}</h2>
  <p>${txt("練習と試合の結果は分けて表示します。練習の記録は動画で確認してください。", "Review practice in the recording. Match outcomes are kept separate.")}</p>
  ${link(txt("練習動画を開く", "Review practice"), "recording/" + record.id + (typeof mountVideoCoach === "function" ? "?panel=forehand" : ""), "link")}</section>`;
  const merged =
    ownMatchTags(record).filter((t) => improveKinds.includes(t.kind)).length >
    tags.length;
  return `<section class="im-score">
 <div class="spread wrap"><h2>${txt("自分で確認した結果", "My tagged outcomes")}</h2>${link(txt("確認・修正", "Review tags"), "recording/" + record.id + "?panel=stats", "link")}</div>
 <div class="im-stats">${improveKinds
   .map((kind) => {
     const n = tags.filter((t) => t.kind === kind).length;
     return n
       ? statControl(n, kind, tagNames()[kind], record)
       : `<div><strong>—</strong><span>${tagNames()[kind]}</span></div>`;
   })
   .join("")}</div>
 <p>${tags.length ? txt("この動画で自分につけたタグの件数です。未確認の場面は含みません。", "Counts from your own tags in this video. Untagged points are unknown.") : txt("スタッツで自分のショットの結果と球種を記録しましょう。", "Open Stats and tag your own outcomes and strokes to start.")}</p>
 ${merged ? "<p>" + txt("同じ秒の重複は1件として集計し、結果が異なる場合は除外します。スタッツで確認してください。", "Same-second duplicates count once. Conflicting tags are excluded. Check the originals in Stats.") + "</p>" : ""}
 </section>`;
}
function improveObservation(record, row, i) {
  const label = tagLabel({ kind: row.kind, stroke: row.stroke });
  const question =
    row.kind === "winner"
      ? txt(
          "2本とも、打つ前にどんな準備をしていましたか？",
          "What did you do before contact on both winners?",
        )
      : row.kind === "fault"
        ? txt(
            "打つ直前のトスの位置を見比べましょう。",
            "Compare the position of your toss just before contact.",
          )
        : txt(
            "打つ前の足の位置とボールとの距離を見比べましょう。",
            "Compare your foot position and space to the ball before contact.",
          );
  return `<article class="im-insight">
 <span class="im-kicker">${row.kind === "winner" ? txt("強みを伸ばす", "Build on this") : txt("練習のヒント", "Try next")}</span>
 <h3>${esc(label)} × ${row.count}</h3>
 <p>${question}</p>
 <details class="im-pair" data-pair="${i}"><summary>${txt("2つの場面を比較", "Compare two moments")} · ${row.pair.map((t) => improveTime(t.at)).join(" / ")}</summary>
 <div class="im-frames">${row.pair.map((t, j) => `<div class="im-frame" data-frame="${j}">${improveClipLink(record, t)}<div class="im-media"></div></div>`).join("")}</div>
 </details>
 <p>${row.cue}</p>
 <button type="button" class="btn small" data-drill="${i}">${txt("練習目標にする", "Use as my goal")}</button>
 </article>`;
}
function improveHistory(records, record, focus, checks) {
  const rows = improveComparable(records, record, focus);
  return `<section class="card pad stack im-history"><h2>${txt("前の動画と比べる", "Compare earlier recordings")}</h2>
 ${
   rows.length < 2
     ? meta(
         txt(
           "同じ種目・練習内容で、同じテーマの結果を記録した別の動画が必要です。",
           "Tag this focus in two different recordings of the same format and session type to compare.",
         ),
       )
     : `${meta(txt("追加した順に最大4本。確認した範囲が違うので、件数だけで上達は判断できません。", "Up to four uploads, newest first. Counts depend on what you reviewed and can’t show improvement on their own."))}
 ${rows
   .map(
     ({ r, tags }) => `<div class="im-prior"><strong>${esc(r.name)}</strong>
 ${checks.includes(r.id) ? `<span class="im-done">✓ ${txt("目標を練習済み", "Goal practised")}</span>` : ""}
 <div class="actions">${improveKinds
   .map((k) => {
     const n = tags.filter((t) => t.kind === k).length;
     const stroke = ["forehand", "backhand"].includes(focus) ? "/" + focus : "";
     return n
       ? link(
           tagNames()[k] + " × " + n,
           "recording/" +
             r.id +
             "?panel=stats&filter=" +
             encodeURIComponent(k + stroke),
           "link",
         )
       : "";
   })
   .join("")}</div>
 ${improveClipLink(r, tags[0])}</div>`,
   )
   .join("")}`
 }
 </section>`;
}
function improvePage() {
  return `<div class="improve stack">
 <div class="im-title"><div><h1>${txt("上達サポート", "Improve")}</h1>
 ${meta(txt("メモと記録はこのブラウザに保存されます。動画は共有するまで非公開です。元の動画は保管してください。", "Your notes and stats stay in this browser. Videos are private until you share them. Keep the original files."))}</div>
 ${link(txt("プレーの記録", "My progress"), "profile", "link")}</div>
 <div class="stack" id="im-workspace" aria-busy="true">${meta(txt("動画を確認中…", "Checking your library…"))}</div></div>`;
}
function improveLibrary(records, record) {
  const originals = records.filter(improveOriginal);
  const reels = records.filter((r) => r.kind === "reel");
  const label = (r) =>
    r.kind === "practice"
      ? txt("練習", "Practice")
      : r.rallyFormat
        ? fmt(r.rallyFormat)
        : txt("試合", "Match");
  return `<section class="im-library ${record ? "" : "im-new"}">
 ${
   record
     ? `<label class="field">${txt("自分の動画", "My videos")} (${originals.length})
 <select id="im-video">${options(
   originals.map((r, i) => [
     r.id,
     originals.length - i + " · " + label(r) + " · " + r.name,
   ]),
   record.id,
 )}</select></label>`
     : `<div><h2>${txt("どのプレーを見直したい？", "What would you like to work on?")}</h2>
 <p>${txt("例えば、バックハンドのミスを「スタッツ」に記録すると、ここで映像を見比べられます。フォームを確認するなら練習動画を選びましょう。", "Choose a match video and mark shots in Stats. Compare clips here to spot patterns in your misses. For a closer look at your technique, choose a practice video.")}</p></div>`
 }
 <div class="actions">${btn(txt("試合動画を選ぶ", "Choose match video"), "upload", "primary")}${btn(txt("練習動画を選ぶ", "Choose practice video"), "practice")}</div>
 ${reels.length ? `<details><summary>${txt("ハイライト", "Highlights")} (${reels.length})</summary><div class="stack">${reels.map((r) => link(esc(r.name), "recording/" + r.id, "link")).join("")}</div></details>` : ""}
 </section>`;
}
function improveGoal(record, cue, checks) {
  return `<section class="im-goal card pad stack">
 <h2>${txt("次の練習目標", "My next practice goal")}</h2>
 ${cue ? `<p class="focusNote">${esc(cue)}</p>` : ""}
 <form id="im-goal" class="stack" autocomplete="off">
 <label class="field">${cue ? txt("目標を変更", "Change goal") : txt("次回は何を練習しますか？", "What will you practise next?")}
 <input name="cue" maxlength="120" required value="${esc(cue)}" placeholder="${txt("例：クロスに10球続ける", "e.g. Rally crosscourt for 10 shots")}"></label>
 <div class="actions"><button class="btn small">${txt("目標を保存", "Save goal")}</button>
 ${cue ? `<button type="button" class="link" data-clear>${txt("解除", "Clear goal")}</button>` : ""}</div>
 </form>
 ${
   cue && record
     ? `<label class="im-check"><input type="checkbox" id="im-tried" ${checks.includes(record.id) ? "checked" : ""}>${txt("この動画で目標に取り組んだ", "I worked on this goal in this video")}</label>
 ${meta(txt("目標を変更するとチェックはリセットされます。", "Changing the goal resets the check marks."))}`
     : ""
 }
 <span role="status"></span>
 </section>`;
}
function improveFocus(record, focus, rows, tags) {
  const coach =
    typeof coachIntent === "function" && typeof mountVideoCoach === "function";
  const question = coach
    ? `<form id="im-question" class="actions" autocomplete="off">
 <label class="field">${txt("質問から選ぶ（文章は保存しません）", "Find a focus from a question. Your words aren’t saved.")}
 <input name="question" maxlength="240" placeholder="${txt("バックはどう？", "How was my backhand?")}"></label>
 <button class="btn small">${txt("テーマを選ぶ", "Find focus")}</button></form>`
    : "";
  const hits = improveFiltered(tags, focus);
  const prompt =
    focus === "serve"
      ? txt(
          "自分のダブルフォルトを2回以上記録すると、サーブを見比べられます。",
          "Tag two of your double faults in Stats to compare serves.",
        )
      : focus === "strength"
        ? txt(
            "同じ球種のウィナーを2本記録すると、うまくいった場面を見比べられます。",
            "Tag two winners on the same stroke to see what worked.",
          )
        : ["backhand", "forehand"].includes(focus)
          ? strokeNames()[focus] +
            txt(
              "のウィナーかアンフォーストエラーを2本以上記録してください。",
              " · Tag two winners or two unforced errors on this stroke.",
            )
          : txt(
              "同じ球種のウィナー2本、同じ球種のアンフォーストエラー2本、またはダブルフォルト2回で比較できます。",
              "Tag two winners or two unforced errors on the same stroke, or two double faults to compare.",
            );
  return `<section class="im-review stack">
 <div class="im-toolbar"><label class="field">${txt("振り返るテーマ", "Review focus")}
 <select id="im-focus">${options(improveQuestions(), focus)}</select></label>
 ${coach ? link(txt("ショット分析", "Stroke coach"), "recording/" + record.id + "?panel=forehand&from=improve", "btn small") : ""}
 ${link(txt("動画を開く", "Open video"), "recording/" + record.id, "btn small")}</div>
 ${question}
 ${
   rows.length
     ? `<div class="im-insights">${rows.map((row, i) => improveObservation(record, row, i)).join("")}</div>`
     : `<div class="im-needed">${meta(prompt)}
 ${hits.length ? improveClipLink(record, hits[0]) : ""}</div>`
 }
 </section>`;
}

// Decode only the two local frames the player asked to compare. Use the
// original video at its native time, without uploading the file.
async function improvePair(panel, record, row, signal) {
  if (!panel.open || panel.dataset.loaded) return;
  panel.dataset.loaded = "true";
  const frames = [...panel.querySelectorAll(".im-media")];
  const unavailable = (target) =>
    (target.textContent = txt(
      "上のリンクから元動画を選び直してください。",
      "Open the clip above to reselect the original.",
    ));
  let file = attachedMatchFiles.get(record.id);
  if (!file && !record.linked) {
    try {
      file = await mediaDB("readonly", record.id);
    } catch {}
  }
  if (signal.aborted || !panel.isConnected) return;
  if (!(file instanceof Blob)) return frames.forEach(unavailable);
  const url = URL.createObjectURL(file);
  signal.addEventListener("abort", () => URL.revokeObjectURL(url), {
    once: true,
  });
  frames.forEach((target, index) => {
    const at = row.pair[index].at;
    const video = document.createElement("video");
    video.playsInline = true;
    video.muted = true;
    video.preload = "auto";
    video.setAttribute(
      "aria-label",
      tagLabel(row.pair[index]) + " · " + improveTime(at),
    );
    target.append(video);
    const frame = () => {
      video.pause();
      video.currentTime = at;
    };
    video.onloadedmetadata = () => {
      if (!Number.isFinite(video.duration) || at >= video.duration)
        return unavailable(target);
      frame();
      const replay = document.createElement("button");
      replay.type = "button";
      replay.className = "btn small";
      replay.textContent = txt("前後を再生", "Replay clip");
      replay.onclick = () => {
        for (const other of panel.querySelectorAll("video")) other.pause();
        video.currentTime = Math.max(0, at - 2);
        video.play().catch(frame);
      };
      const still = document.createElement("button");
      still.type = "button";
      still.className = "link";
      still.textContent = txt("記録した瞬間", "Tagged frame");
      still.onclick = frame;
      video.ontimeupdate = () => {
        if (!video.paused && video.currentTime >= at + 1) frame();
      };
      video.onended = frame;
      target.append(replay, still);
    };
    video.onerror = () => unavailable(target);
    video.src = url;
    signal.addEventListener(
      "abort",
      () => {
        video.onerror = video.onloadedmetadata = null;
        video.pause();
        video.removeAttribute("src");
        video.load();
      },
      { once: true },
    );
  });
}
// A session may change while the tab is open. Resolve identity before
// showing anything private and discard pending media work on navigation.
let improveLife;
async function mountImprove() {
  improveLife?.abort();
  const back = $("#main > .im-return");
  if (back) {
    const id = route().split("/")[1];
    back.onclick = () => {
      const originals = state.uploads.filter(improveOriginal);
      if (originals.some((r) => r.id === id))
        savePractice({ lastAdded: originals.at(-1).id, improveRecord: id });
    };
  }
  const root = $("#im-workspace");
  if (!root) return;
  const life = (improveLife = new AbortController());
  const current = () => root.isConnected && !life.signal.aborted;
  try {
    await libraryReady;
    if (!current()) return;
    const data = await liveFetch("profiles/me");
    if (!current()) return;
    const scope = data.signedIn ? data.library : "guest";
    if (!scope || !recordings) throw Error();
    if (recordings.scope !== scope) setCurrentPlayer(data);
    if (recordings?.scope !== scope) throw Error();
  } catch {
    if (current()) {
      root.setAttribute("aria-busy", "false");
      root.innerHTML = meta(
        txt(
          "利用者を確認できません。再読み込みしてください。",
          "Couldn’t verify the current player. Reload to try again.",
        ),
      );
    }
    return;
  }
  renderImprove(root);
}
function renderImprove(root) {
  improveLife?.abort();
  const life = (improveLife = new AbortController());
  const current = () => root.isConnected && !life.signal.aborted;
  const library = recordings;
  const records = state.uploads.slice().reverse();
  const saved = readPractice();
  const newest = records.find(improveOriginal);
  const record =
    (saved.lastAdded === newest?.id &&
      records.find(
        (r) => r.id === saved.improveRecord && improveOriginal(r),
      )) ||
    newest;
  const preferences = saved.improveFocus || {};
  const choice = record && (preferences[record.id] || record.coach?.focus);
  const focus = improveQuestions().some(([value]) => value === choice)
    ? choice
    : "overview";
  const tags = record ? improveOutcomes(record) : [];
  const rows = improveInsights(tags, focus);
  const checks = Array.isArray(saved.goalChecks) ? saved.goalChecks : [];
  root.innerHTML =
    improveLibrary(records, record) +
    (record
      ? improveSummary(record, tags) +
        (improvePracticeMode(record)
          ? ""
          : improveFocus(record, focus, rows, tags))
      : "") +
    `<div class="im-lower">${improveGoal(record, saved.cue || "", checks)}
 ${record && !improvePracticeMode(record) ? improveHistory(records, record, focus, checks) : ""}</div>`;
  root.setAttribute("aria-busy", "false");
  const valid = () => current() && library === recordings;
  const update = (patch, selector, message = "") => {
    if (!valid() || !savePractice(patch)) return;
    renderImprove(root);
    root.querySelector(selector)?.focus({ preventScroll: true });
    if (message) toast(message);
    root.querySelector("[role=status]").textContent = message;
  };
  const goal = (cue) => {
    if (
      saved.cue &&
      cue !== saved.cue &&
      !confirm(
        txt(
          "今の目標とチェックをリセットしますか？",
          "Replace your goal and clear its check marks?",
        ),
      )
    )
      return;
    update(
      { cue },
      "#im-goal input",
      txt("目標を更新しました", "Goal updated"),
    );
  };
  root.querySelector("#im-goal").onsubmit = (e) => {
    e.preventDefault();
    const value = e.target.elements.cue.value.trim();
    if (value) goal(value);
  };
  const clear = root.querySelector("[data-clear]");
  if (clear) clear.onclick = () => goal("");
  if (!record) return;
  const tried = root.querySelector("#im-tried");
  if (tried)
    tried.onchange = () => {
      const latest = readPractice();
      if (!valid() || latest.cue !== saved.cue) return refresh();
      const next = new Set(latest.goalChecks || []);
      if (tried.checked) next.add(record.id);
      else next.delete(record.id);
      update(
        { goalChecks: [...next] },
        "#im-tried",
        txt("記録しました", "Progress saved"),
      );
    };
  const select = (value) =>
    update(
      { improveFocus: { ...readPractice().improveFocus, [record.id]: value } },
      "#im-focus",
    );
  root.querySelector("#im-video").onchange = (e) =>
    update(
      { lastAdded: newest.id, improveRecord: e.target.value },
      "#im-video",
    );
  if (improvePracticeMode(record)) return;
  root.querySelector("#im-focus").onchange = (e) => select(e.target.value);
  const question = root.querySelector("#im-question");
  if (question)
    question.onsubmit = (e) => {
      e.preventDefault();
      const intent = coachIntent(
        question.elements.question.value,
        record.coach?.mode,
      );
      const allowed = improveQuestions().some(
        ([name]) => name === intent.focus,
      );
      select(allowed ? intent.focus : "overview");
    };
  for (const button of root.querySelectorAll("[data-drill]")) {
    button.onclick = () => goal(rows[Number(button.dataset.drill)].cue);
  }
  for (const panel of root.querySelectorAll("[data-pair]")) {
    panel.ontoggle = () => {
      if (!panel.open)
        panel.querySelectorAll("video").forEach((video) => video.pause());
      else if (valid())
        improvePair(
          panel,
          record,
          rows[Number(panel.dataset.pair)],
          life.signal,
        );
    };
  }
}
