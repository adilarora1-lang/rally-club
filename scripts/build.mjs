import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { gzipSync } from "node:zlib";
const root = new URL("../dist/", import.meta.url);
const mime = {
  js: "text/javascript;charset=utf-8",
  css: "text/css;charset=utf-8",
  html: "text/html;charset=utf-8",
  jpg: "image/jpeg",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  txt: "text/plain",
  webm: "video/webm",
};
const paths = [
  "index.html",
  "style.css",
  "app.js",
  "courts.js",
  "accounts.js",
  "levels.js",
  "player-review.js",
  "live.js",
  "sessions.js",
  "league-rules.js",
  "league.js",
  "reels.js",
  "studio.js",
  "match-scan.js",
  ...(await readdir(new URL("assets/", root))).map((n) => "assets/" + n),
];
const files = {};
for (const p of paths) {
  files["/" + p] = [
    mime[p.split(".").pop()],
    gzipSync(await readFile(new URL(p, root)), { level: 9 }).toString("base64"),
  ];
}
const api = await readFile(
  new URL("../worker/api.mjs", import.meta.url),
  "utf8",
);
const handler = await readFile(
  new URL("../worker/site.mjs", import.meta.url),
  "utf8",
);
await mkdir(new URL("server/", root), { recursive: true });
await writeFile(
  new URL("server/index.js", root),
  (await readFile(new URL("levels.js",root),"utf8")) + "\n" +
    (await readFile(new URL("league-rules.js",root),"utf8")) + "\n" +
    (await readFile(new URL("../worker/leagues.mjs",import.meta.url),"utf8")) + "\n" + api +
    "\n" +
    (await readFile(new URL("../worker/videos.mjs", import.meta.url), "utf8")) +
    (await readFile(new URL("../worker/profiles.mjs",import.meta.url),"utf8")) +
    (await readFile(new URL("../worker/sessions.mjs",import.meta.url),"utf8")) +
    "\nconst files=" +
    JSON.stringify(files) +
    ";\n" +
    handler,
);
