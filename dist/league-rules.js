"use strict";
function leaguePairs(people) {
  let rotation = people.slice();
  const pairs = [];
  for (let r = 1; r <= 5; r++) {
    for (let i = 0; i < 4; i++)
      pairs.push({
        id: "r" + r + "p" + (i + 1),
        r,
        a: rotation[i],
        b: rotation[7 - i],
      });
    rotation = [rotation[0], rotation[7], ...rotation.slice(1, 7)];
  }
  return pairs;
}
function leagueRanks(people, regular) {
  return people
    .map((n, i) => {
      const played = regular.filter(
        (f) => f.entry?.confirmed && (f.a === n || f.b === n),
      );
      const w = played.filter((f) => f.entry.winner === n).length;
      return { n, i, w, l: played.length - w };
    })
    .sort((a, b) => b.w - a.w || a.l - b.l || a.i - b.i);
}
function leagueFinals(people, regular) {
  if (!regular.every((f) => f.entry?.confirmed)) return [];
  const ranked = leagueRanks(people, regular);
  return Array.from({ length: 4 }, (_, i) => ({
    id: "final" + i,
    a: ranked[i * 2].n,
    b: ranked[i * 2 + 1].n,
    r: 6,
  }));
}
function totalSets(s) {
  const parts = s.trim().split(/\s+/);
  let a = 0,
    b = 0;
  if (parts.length < 2 || parts.length > 3) return 0;
  for (const part of parts) {
    if (a === 2 || b === 2 || !/^\d-\d$/.test(part)) return 0;
    const [x, y] = part.split("-").map(Number),
      hi = Math.max(x, y),
      lo = Math.min(x, y);
    if (!((hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6))))
      return 0;
    if (x > y) a++;
    else b++;
  }
  return a === 2 ? 1 : b === 2 ? 2 : 0;
}
