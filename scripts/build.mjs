import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { gzipSync } from "node:zlib";
const root = new URL("../dist/", import.meta.url);
const mime = {
  js: "text/javascript;charset=utf-8",
  webmanifest: "application/manifest+json",
  css: "text/css;charset=utf-8",
  html: "text/html;charset=utf-8",
  jpg: "image/jpeg",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  txt: "text/plain",
  webm: "video/webm",
  mp4: "video/mp4",
};
// Bundle the optional local decoder and retain the license and source location.
const license = await readFile(new URL("../node_modules/mediabunny/LICENSE", import.meta.url), "utf8");
await build({
  entryPoints: [fileURLToPath(new URL("court-decoder.js", import.meta.url))],
  outfile: fileURLToPath(new URL("court-decoder.js", root)),
  format: "esm", bundle: true, minify: true,
  banner: { js: "/*! Mediabunny • https://www.npmjs.com/package/mediabunny/v/1.66.8\n" + license + "\n*/" },
});
const paths = [
  "court-decoder.js",
  "index.html",
  "review.html",
  "review.js",
  "review-data.js",
  "style.css",
  "app.js",
  "courts.js",
  "play-courts.js",
  "play-courts.css",
  "accounts.js",
  "social.js",
  "social.css",
  "game-alerts.js",
  "push-worker.js",
  "rally.webmanifest",
  "levels.js",
  "areas.js",
  "player-review.js",
  "progress.js",
  "progress.css",
  "improve.css",
  "improve.js",
  "live.js",
  "sessions.js",
  "league-rules.js",
  "league.js",
  "reels.js",
  "recordings.js",
  "video-sharing.js",
  "forehand-scan.js",
  "coach-court.js",
  "video-coach.js",
  "net-tracking.js",
  "player-follow.js",
  "player-zoom.js",
  "net-review.js",
  "forehand.js",
  "studio.js",
  "court-scan.js",
  "match-scan.js",
  "impact-scan.js",
  "my-rallies.js",
  ...(await readdir(new URL("assets/", root))).map((n) => "assets/" + n),
];
const files = {};
for (const p of paths) {
  const bytes = await readFile(new URL(p, root));
  files["/" + p] = [
    mime[p.split(".").pop()],
    (p.endsWith(".mp4") ? bytes : gzipSync(bytes, { level: 9 })).toString("base64"),
  ];
}
const pushLicense = await Promise.all(["@block65/webcrypto-web-push/LICENSE.md","uint8array-extras/license"]
  .map(path=>readFile(new URL("../node_modules/"+path,import.meta.url),"utf8")));
const push = await build({
  stdin:{contents:'export {buildPushPayload} from "@block65/webcrypto-web-push"',resolveDir:fileURLToPath(root)},
  bundle:true,format:"iife",globalName:"webPush",platform:"browser",write:false,
  banner:{js:"/*! "+pushLicense.join("\n")+" */"}
});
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
  (await readFile(new URL("courts.js",root),"utf8")) + "\n" +
    (await readFile(new URL("areas.js",root),"utf8")) + "\n" +
    (await readFile(new URL("levels.js",root),"utf8")) + "\n" +
    (await readFile(new URL("league-rules.js",root),"utf8")) + "\n" +
    (await readFile(new URL("../worker/leagues.mjs",import.meta.url),"utf8")) + "\n" + api +
    "\n" +
    (await readFile(new URL("../worker/videos.mjs", import.meta.url), "utf8")) +
    "\n"+push.outputFiles[0].text+"\n"+(await readFile(new URL("../worker/game-alerts.mjs",import.meta.url),"utf8")) +
    (await readFile(new URL("../worker/social.mjs",import.meta.url),"utf8")) + "\n" +
    (await readFile(new URL("../worker/profiles.mjs",import.meta.url),"utf8")) +
    (await readFile(new URL("../worker/line.mjs",import.meta.url),"utf8")) +
    (await readFile(new URL("../worker/availability.mjs",import.meta.url),"utf8")) +
    (await readFile(new URL("../worker/sessions.mjs",import.meta.url),"utf8")) +
    (await readFile(new URL("../worker/circles.mjs",import.meta.url),"utf8")) +
    "\nconst files=" +
    JSON.stringify(files) +
    ";\n" +
    handler,
);
