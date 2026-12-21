"use strict";
const tennisLevels = [
  ["はじめて", "First time"],
  ["初心者", "Beginner"],
  ["初級", "Elementary"],
  ["初中級", "Lower intermediate"],
  ["中級", "Intermediate"],
  ["中上級", "Upper intermediate"],
  ["上級", "Advanced"],
  ["超上級", "Highly advanced"],
  ["プロ", "Professional"],
];
// Preserve the Japanese labels used by earlier versions of Rally Club.
const legacyLevels = { beginner: "3", intermediate: "5", advanced: "7" };
function tennisLevel(value) {
  if (typeof value !== "string") return "";
  return /^[1-9]$/.test(value) ? value : Object.hasOwn(legacyLevels, value) ? legacyLevels[value] : "";
}
function lvl(value) {
  const n = tennisLevel(value);
  return n ? "Lv." + n + " " + txt(...tennisLevels[Number(n) - 1]) : txt("未設定", "Unspecified");
}
function levelOptions() {
  return tennisLevels.map((_, i) => [String(i + 1), lvl(String(i + 1))]);
}

function levelGuide() {
  const examples = [
    ["初めてラケットを握る。","I’m picking up a racket for the first time."],
    ["ゆっくりした球を打ち返す練習中。","I’m learning to return a gentle feed."],
    ["短い距離で何球かラリーが続く。","I can rally a few shots from the service line."],
    ["ゆっくりならベースラインからラリーが続く。","I can sustain a slow rally from the baseline."],
    ["サーブから試合を始め、クロスに狙って打てる。","I can serve to start a point and aim crosscourt."],
    ["深い球で相手を下げ、短い球を攻められる。","I can push an opponent back and attack a short ball."],
    ["走らされてもコースを変えて反撃できる。","I can change direction on the run and counterattack."],
    ["強い相手にも回転と緩急を使い分け、ポイントを組み立てられる。","I can build points against strong opponents with changes of spin and pace."],
    ["プロの試合で相手のリターンに応じてサーブの配球を変える。","In professional matches, I vary serve placement to exploit return patterns."],
  ];
  return `<details class="finder-levels"><summary>${txt("レベルの目安を見る","Check your level")}</summary>
    <ol>${examples.map((example,i)=>`<li><strong>${lvl(String(i+1))}</strong> ${txt(...example)}</li>`).join("")}</ol></details>`;
}
