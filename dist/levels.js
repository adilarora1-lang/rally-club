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
