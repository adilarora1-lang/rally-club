"use strict";

// Explicit Tokyo names only. Each row is one place, never a proximity rule.
// The first two entries supply the bilingual suggestions. Include common alternate
// readings here so ambiguous short names don't get expanded by fuzzy matching.
const tokyoNeighborhoods = [
  ["用賀", "Yoga", "Yōga", "Youga", "ようが", "ヨウガ", "ヨーガ"],
  ["上用賀", "Kamiyoga", "Kami-Yoga", "Kamiyōga", "かみようが"],
  ["二子玉川", "Futako-Tamagawa", "ふたこたまがわ"],
  ["三軒茶屋", "Sangenjaya", "さんげんぢゃや", "さんげんじゃや"],
  ["駒沢", "Komazawa", "駒澤", "こまざわ"],
  ["駒沢大学", "Komazawa-daigaku", "駒澤大学", "Komazawa University"],
  ["桜新町", "Sakura-shimmachi", "Sakura-shinmachi", "さくらしんまち"],
  ["池尻大橋", "Ikejiri-Ohashi", "Ikejiri-Ōhashi"],
  ["自由が丘", "Jiyugaoka", "Jiyūgaoka", "Jiyu-ga-oka", "じゆうがおか"],
  ["下北沢", "Shimokitazawa", "Shimo-kitazawa", "しもきたざわ"],
  ["経堂", "Kyodo", "Kyōdō"], ["成城学園前", "Seijogakuen-mae", "Seijōgakuen-mae"],
  ["明大前", "Meidaimae"], ["学芸大学", "Gakugei-daigaku"],
  ["中目黒", "Naka-meguro"], ["代官山", "Daikanyama"], ["恵比寿", "Ebisu"],
  ["代々木", "Yoyogi"], ["代々木公園", "Yoyogi Park", "Yoyogi-koen"],
  ["原宿", "Harajuku"], ["表参道", "Omotesando", "Omotesandō"],
  ["六本木", "Roppongi"], ["広尾", "Hiroo"], ["麻布十番", "Azabu-juban", "Azabu-jūban"],
  ["青山", "Aoyama"], ["外苑前", "Gaienmae"], ["千駄ヶ谷", "Sendagaya", "千駄ケ谷"],
  ["吉祥寺", "Kichijoji", "Kichijōji"], ["三鷹", "Mitaka"], ["調布", "Chofu", "Chōfu"],
  ["荻窪", "Ogikubo"], ["高円寺", "Koenji", "Kōenji"], ["池袋", "Ikebukuro"],
  ["赤羽", "Akabane"], ["上野", "Ueno"], ["浅草", "Asakusa"], ["秋葉原", "Akihabara"],
  ["東京", "Tokyo", "Tōkyō"], ["銀座", "Ginza"], ["新橋", "Shimbashi", "Shinbashi"],
  ["田町", "Tamachi"], ["五反田", "Gotanda"], ["大井町", "Oimachi", "Ōimachi"],
  ["蒲田", "Kamata"], ["豊洲", "Toyosu"], ["有明", "Ariake"], ["お台場", "Odaiba"],
  ["東雲", "Shinonome"], ["葛西", "Kasai"], ["西葛西", "Nishi-kasai"],
  ["北千住", "Kita-senju"], ["錦糸町", "Kinshicho", "Kinshichō"],
];
const tokyoAreas = [...tokyoNeighborhoods, ["有明テニスの森", "Ariake Tennis no Mori", "Ariake-tennis-no-mori"]];
const tokyoWards = [
  ["世田谷", "Setagaya"], ["練馬", "Nerima"], ["杉並", "Suginami"],
  ["大田", "Ota", "Ōta"], ["江東", "Koto", "Kōtō"], ["足立", "Adachi"],
  ["葛飾", "Katsushika"], ["品川", "Shinagawa"], ["江戸川", "Edogawa"],
  ["北区", "Kita"], ["中央区", "Chuo", "Chūō"],
  ["墨田", "Sumida"], ["新宿", "Shinjuku"], ["板橋", "Itabashi"], ["中野", "Nakano"],
  ["港区", "Minato"], ["目黒", "Meguro"], ["荒川", "Arakawa"],
  ["豊島", "Toshima"], ["文京", "Bunkyo", "Bunkyō"], ["千代田", "Chiyoda"],
  ["台東", "Taito", "Taitō"], ["渋谷", "Shibuya", "しぶや"],
];

for (const [ja,en,...other] of tokyoWards) {
  tokyoAreas.push([ja,en,...other,ja.endsWith("区") ? ja : ja+"区",en+"-ku",en+" Ward"]);
}

// Link both station spellings without changing a player's saved areas.
for (const [,,,,ja,en] of tokyoCourts) {
  if (!ja) continue;
  const existing=tokyoAreas.find(names=>names[0]===ja);
  if (!existing) tokyoAreas.push([ja,en]);
  else if (!existing.includes(en)) existing.push(en);
}
// Keep the v21 key format for unknown areas and for reading existing plans.
function areaKey(name) {
  return name.normalize("NFKC").toLowerCase().replace(/\s+/g, "").replace(/(駅|station)$/u, "");
}
const areaIndex = new Map();
for (const names of tokyoAreas) {
  const keys = [...new Set(names.flatMap(name => {
    const key = areaKey(name);
    return [key, key.replaceAll("-", "")];
  }))];
  for (const key of keys) areaIndex.set(key, keys);
}
function areaKeys(name) {
  const key = areaKey(name);
  return areaIndex.get(key) || [key];
}
function areaOptions() {
  return tokyoAreas.map(([ja,en]) =>
    '<option value="' + esc(txt(ja,en)) + '" label="' + esc(txt(en,ja)) + '"></option>').join("");
}

// Public venues are free text. Keep partial search for unlisted names while
// avoiding suffix matches between distinct stations such as Yoga and Kamiyoga.
function publicPlaceFilter(query) {
  const key = areaKey(query);
  const aliases = areaIndex.get(key);
  if (!aliases) {
    const literal = key || query.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, "");
    return value => value.normalize("NFKC").toLowerCase().replace(/\s+/g, "").includes(literal);
  }
  // Aliases come only from the dictionary. Treat the start of a venue name or
  // a separator as a boundary, allowing a Japanese facility suffix.
  const patterns = aliases.map(alias => {
    const token = [...alias].join("\\s*");
    return new RegExp("(?:^|[^\\p{L}\\p{M}])" + token + (/[a-z]$/.test(alias) ? "(?=$|[^a-z]|station\\b)" : ""), "u");
  });
  return value => {
    const name = value.normalize("NFKC").toLowerCase();
    const exact = areaIndex.get(areaKey(name));
    return exact ? exact === aliases : patterns.some(pattern => pattern.test(name));
  };
}

// The venue picker saves the Japanese name. Search exact directory entries
// by either label or their ward, without expanding private player preferences.
const directoryByName = new Map();
for (const row of tokyoCourts) {
  for (const name of row.slice(2,4)) {
    const key=areaKey(name);
    // Ambiguous names must never fill another facility's details.
    directoryByName.set(key,directoryByName.has(key) && directoryByName.get(key)!==row ? null : row);
  }
}
function directoryCourt(name) {
  return directoryByName.get(areaKey(name || ""));
}
function publicAreaFilter(query) {
  const matches = publicPlaceFilter(query);
  return value => {
    if (!value) return false;
    if (matches(value)) return true;
    const row=directoryCourt(value);
    return !!row && [row[0],row[2],row[3]].some(matches);
  };
}

// Only use fields that are public on this listing. In particular, a released
// spare has no host station. Its public venue can still supply a directory stop.
function publicStation(item) {
  if (item.station && item.station !== item.venue) return item.station;
  const stop = directoryCourt(item.venue)?.[4];
  return stop ? stop+"駅" : "";
}
function publicLocationFilter(query) {
  const location = query.normalize("NFKC").trim().replace(/ō/gi,"o").replace(/ū/gi,"u");
  const stationOnly = /(?:駅|station)$/i.test(location);
  const matches = publicPlaceFilter(location);
  const wardOnly = /(?:区|ward|-ku)$/i.test(location) && areaIndex.has(areaKey(location));
  const venue = !stationOnly && directoryCourt(location);
  const partial = !areaIndex.has(areaKey(location)) && !venue && !stationOnly;
  return item => {
    const row = directoryCourt(item.venue);
    if (row && venue) return row === venue;
    if (wardOnly) {
      if (row) return matches(row[0]);
      return [item.venue,item.station,item.court].some(value=>value && !/(?:駅|station)$/i.test(value) && matches(value));
    }
    const stop = publicStation(item);
    if (stationOnly) {
      // Some legacy invitations contain "用賀駅 · …" as their only location.
      if (stop) return !/(?:区|ward|-ku)$/i.test(stop.trim()) && matches(stop);
      return !!item.venue && /駅|\bstation\b/i.test(item.venue) && matches(item.venue);
    }
    if (matches(stop) || (row && [row[0],row[2],row[3]].some(matches))) return true;
    // Pressing Search without picking a suggestion should also work for
    // partial names in the other language, including a host-selected stop.
    if (partial && stop && areaIndex.get(areaKey(stop))?.some(matches)) return true;
    return matches(item.venue || "") || matches(item.court || "");
  };
}

// One visit to each listing, even when a venue, its ward and its station
// all match. Compile name lookups once per request, before pagination.
function publicLocationsFilter(params) {
  const names = new Set(params.getAll("area").map(value=>value.trim()).filter(Boolean));
  if (!names.size) return null;
  const filters = Array.from(names,publicLocationFilter);
  return item => filters.some(matches=>matches(item));
}

// Both Worker and browser use Tokyo wall times from the public listing.
// Visibility, capacity and waitlist eligibility are checked by the caller.
function publicLevelRange(params) {
  const level = Number(tennisLevel(params.get("level")));
  if (!level) return [];
  const radius = Math.min(2, Math.max(0, Math.trunc(Number(params.get("flex") || params.get("tolerance")) || 0)));
  return tennisLevels.map((_,i)=>String(i+1)).filter(n=>Math.abs(Number(n)-level)<=radius);
}
function publicTimeBounds(when) {
  switch (when) {
    case "am": return ["00:00","12:00"];
    case "pm": return ["12:00","24:00"]; // Existing saved searches
    case "afternoon": return ["12:00","18:00"];
    case "evening": return ["18:00","24:00"];
    default: return ["00:00","24:00"];
  }
}
// Each window pairs weekdays (Sunday = 0) with a Tokyo start-time range.
// Empty days mean every day. Empty time means the whole day.
function parseFinderWindow(value) {
  if (typeof value!=="string" || value==="," ||
      !/^[0-6]{0,7},(am|pm|afternoon|evening|([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d)?$/.test(value)) return null;
  const [days,time]=value.split(",");
  const [from,until]=time.includes("-") ? time.split("-") : publicTimeBounds(time);
  return from<until ? {days,time,from,until} : null;
}
function publicWeeklyFilter(params) {
  const windows=params.getAll("window").map(parseFinderWindow);
  if (!windows.length) return null;
  if (windows.includes(null)) return ()=>false;
  return item=>{
    const day=String(new Date(item.date+"T00:00:00Z").getUTCDay());
    return windows.some(({days,from,until})=>(!days || days.includes(day)) && item.hour>=from && item.hour<until);
  };
}
function publicGameFilter(params) {
  const place=publicLocationsFilter(params), weekly=publicWeeklyFilter(params);
  return place && weekly ? item=>place(item) && weekly(item) : place || weekly;
}
function publicSessionMatches(item, params, matches=publicGameFilter(params)) {
  const dates = params.getAll("date").filter(Boolean);
  const format = params.get("format");
  const [start,end] = publicTimeBounds(params.get("when"));
  if (dates.length && !dates.includes(item.date)) return false;
  if (format && item.format !== format) return false;
  if (item.hour < start || item.hour >= end) return false;
  if (params.get("level") && item.level && !publicLevelRange(params).includes(tennisLevel(String(item.level)))) return false;
  return !matches || matches(item);
}


// Preserve custom invitation titles when copying a session or moving it.
function automaticSessionTitle(title,venue) {
  return ["Tennis","Singles","Doubles","Practice","テニス","シングルス","ダブルス","練習"]
    .some(label=>title===venue+" · "+label);
}
