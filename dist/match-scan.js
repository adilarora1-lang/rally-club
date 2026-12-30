"use strict";

// One paused contact may be reviewed from Stats, Moments, Coach or My rallies.
// Keep fractional media time and treat mutually exclusive outcomes as one event.
function duplicateContact(tags,at,kind,side){
  const outcome=k=>["winner","error","fault","forced"].includes(k);
  return tags.some(t=>Math.abs(t.at-at)<.6 && (t.side||"player")===side &&
    (kind===t.kind || (outcome(kind) && outcome(t.kind))));
}
// Large originals remain file-backed. Persist scan evidence independently of the video blob.
const attachedMatchFiles = new Map();
const matchStep = 0.5;
const matchKey = (id) => "whole-match-v1/" + id;
async function matchFingerprint(file) {
  const size = 65536;
  const offsets = [
    0,
    Math.max(0, Math.floor(file.size / 2) - size / 2),
    Math.max(0, file.size - size),
  ];
  const bytes = await new Blob(
    offsets.map((o) => file.slice(o, o + size)),
  ).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return (
    file.size +
    "-" +
    Array.from(digest, (x) => x.toString(16).padStart(2, "0")).join("")
  );
}
function showReattach(s) {
  s.room.innerHTML =
    heading(esc(s.record.name)) +
    '<label class="field">' +
    txt(
      "元の動画を選んでレビューを再開",
      "Choose the original file to reopen your saved review",
    ) +
    '<input id="reattach-recording" type="file" accept="video/*,.mov,.mp4,.webm"></label>';
  s.room.querySelector("input").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      if ((await matchFingerprint(file)) !== s.record.fingerprint)
        throw Error();
      if (s.abort.signal.aborted) return;
      attachedMatchFiles.set(s.id, file);
      startReview(s);
    } catch {
      toast(
        txt(
          "同じ元ファイルを選んでください。",
          "Choose the same original recording.",
        ),
      );
      e.target.value = "";
    }
  };
}
async function readMatchScan(id) {
  const existing = await mediaDB("readonly", matchKey(id));
  const version=state.uploads?.find(r=>r.id===id)?.courtView ? 4 : 3;
  if (existing?.strokeVersion === version) return existing;
  // Rebuild the plan from the original video: prior scans did not retain
  // the player evidence needed to find personal rallies.
  const decisions = state.uploads?.find((r) => r.id === id)?.matchDecisions || {};
  const reviewed = (existing?.items || []).filter((item) => decisions[item.id]);
  return {
    strokeVersion: version,
    reviewed,
    cursor: 0,
    signals: [],
    jobs: null,
    checked: 0,
    items: reviewed.slice(),
    paused: false,
    finished: false,
  };
}
function saveMatchScan(s) {
  return mediaDB("readwrite", matchKey(s.id), s.match);
}
function matchFrameReader() {
  const w = 128,
    h = 76,
    canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let previous;
  return (video) => {
    ctx.drawImage(video, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++)
      gray[i] = (data[i * 4] + 2 * data[i * 4 + 1] + data[i * 4 + 2]) >> 2;
    let top = 0,
      bottom = 0;
    if (previous) {
      // Align nearby court lines before measuring player movement on a slightly shaky camera.
      let best = Infinity,
        shift = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const offset = dy * w + dx;
          let loss = 0;
          for (let y = 10; y < 71; y += 5)
            for (let x = 6; x < w - 6; x += 5) {
              const i = y * w + x;
              loss += Math.min(28, Math.abs(gray[i] - previous[i + offset]));
            }
          loss += Math.abs(dx) + Math.abs(dy);
          if (loss < best) {
            best = loss;
            shift = offset;
          }
        }
      for (let y = 9; y < 72; y++)
        for (let x = 4; x < w - 4; x++) {
          const i = y * w + x;
          if (Math.abs(gray[i] - previous[i + shift]) < 23) continue;
          if (y < 39) top++;
          else bottom++;
        }
    }
    previous = gray;
    // Fractions per thousand, in two court regions. Widespread changes usually indicate a cut or pan.
    return [Math.round(top / 3.6), Math.round(bottom / 3.96)];
  };
}
function movementRuns(signals) {
  if (!signals.length) return [];
  const quiet = (side) => {
    const vals = signals.map((row) => row[side]).sort((a, b) => a - b);
    return Math.min(
      50,
      Math.max(2, vals[Math.floor(vals.length * 0.18)] * 1.7 + 1),
    );
  };
  // Continuous activity can raise the quiet estimate above every sample.
  // Preserve substantial motion in that case without scanning a static scene.
  const gates = [0, 1].map(side => {
    const gate = quiet(side);
    return signals.some(row => row[side] >= gate && row[0] + row[1] <= 760)
      ? gate : Math.min(gate, 12);
  }),
    runs = [];
  let run,
    lastActive = -10;
  function finish() {
    if (run && run.frames >= 2) {
      run.end = (lastActive + 1) * matchStep;
      runs.push(run);
    }
    run = null;
  }
  for (let i = 0; i < signals.length; i++) {
    const [top, bottom] = signals[i],
      t = top / gates[0],
      b = bottom / gates[1];
    if (top + bottom > 760) {
      finish();
      continue;
    }
    if (Math.max(t, b) < 1) {
      if (i - lastActive > 3) finish();
      continue;
    }
    if (i - lastActive > 4) finish();
    if (!run)
      run = {
        start: Math.max(0, (i - 1) * matchStep),
        frames: 0,
        top: 0,
        bottom: 0,
        switches: 0,
        strength: 0,
        dominant: 0,
      };
    const side = t > b * 1.45 ? 1 : b > t * 1.45 ? 2 : 0;
    if (side && run.dominant && side !== run.dominant) run.switches++;
    if (side) run.dominant = side;
    run.frames++;
    run.top += Number(t >= 1);
    run.bottom += Number(b >= 1);
    run.strength += Math.min(12, Math.max(t, b));
    lastActive = i;
  }
  finish();
  return runs;
}
function distributedBest(rows, total) {
  const limit = rows.length;
  if (!rows.length) return [];
  const buckets = Array.from({ length: Math.min(8, limit) }, () => []);
  for (const row of rows)
    buckets[
      Math.min(
        buckets.length - 1,
        Math.floor((row.start / total) * buckets.length),
      )
    ].push(row);
  buckets.forEach((b) => b.sort((a, b) => b.score - a.score));
  const out = [];
  for (let round = 0; out.length < limit; round++) {
    const next = buckets
      .map((b) => b[round])
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);
    if (!next.length) break;
    out.push(...next.slice(0, limit - out.length));
  }
  return out;
}
function planMatch(signals, duration) {
  const runs = movementRuns(signals),
    exchanges = [],
    pairs = [];
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i],
      len = r.end - r.start,
      rest = (runs[i + 1]?.start ?? duration) - r.end;
    if (
      len >= 3 &&
      len <= 120 &&
      (r.frames * matchStep) / len >= 0.5 &&
      Math.min(r.top, r.bottom) >= 2
    ) {
      exchanges.push({
        start: r.start,
        end: Math.min(duration, r.end),
        rest,
        score:
          Math.min(45, len) +
          Math.min(12, r.switches) * 1.5 +
          Math.min(5, r.strength / r.frames),
        alternations: r.switches,
      });
    }
    const a = runs[i - 1];
    if (!a || duration - r.end < 1) continue;
    const gap = r.start - a.end,
      len1 = a.end - a.start;
    if (len1 <= 5 && len <= 5 && gap >= 2 && gap <= 22 && rest >= 2)
      pairs.push({
        type: "serve",
        start: a.start,
        firstEnd: a.end,
        secondStart: r.start,
        end: r.end,
        score: 12 - Math.abs(gap - 7) * 0.3 + Math.min(rest, 6) * 0.5,
      });
  }
  const highlights = exchanges
    .filter((e) => e.end - e.start >= 4 && e.score >= 6)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);
  const items = highlights.map((r, i) => ({
    id: "r" + r.start,
    kind: "rally",
    start: r.start,
    end: r.end,
    at: Math.floor(r.end - 0.3),
    rank: i + 1,
  }));
  const endings = exchanges
    .filter((e) => e.rest >= 2.5 || highlights.includes(e))
    .map((r) => ({ ...r, type: "ending" }));
  // Start with the strongest candidates across different parts of the match,
  // then check every remaining plausible ending and pair of attempts.
  const pools = [
    distributedBest(endings, duration),
    distributedBest(pairs, duration),
  ];
  const jobs = [];
  for (let i = 0; i < Math.max(...pools.map((pool) => pool.length)); i++)
    for (const pool of pools) if (pool[i]) jobs.push(pool[i]);
  // Stroke recognition also needs sustained drills and single-end camera views.
  // Give each window a disjoint ownership interval; decode context on both sides.
  const covered = new Set(endings.map((r) => r.start));
  for (const run of runs) {
    if (covered.has(run.start) || run.end - run.start < 1.5) continue;
    const end = Math.min(run.end, duration);
    for (let start = run.start; start < end; start += 20) {
      jobs.push({ type: "strokes", passageStart: run.start, start, end: Math.min(start + 20, end) });
    }
  }
  return { items, jobs };
}
let matchModelsPromise;
async function getMatchModels() {
  if (!matchModelsPromise)
    matchModelsPromise = (async () => {
      const base =
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21";
      const { ObjectDetector, FilesetResolver, PoseLandmarker } = await import(
        base + "/vision_bundle.mjs"
      );
      const vision = await FilesetResolver.forVisionTasks(base + "/wasm");
      const pose = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
          delegate: "CPU",
        },
        numPoses: 1,
        runningMode: "IMAGE",
      });
      const detector = await ObjectDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite",
          delegate: "CPU",
        },
        categoryAllowlist: ["person"],
        scoreThreshold: 0.28,
        maxResults: 10,
        runningMode: "IMAGE",
      });
      return { detector, pose };
    })().catch((e) => {
      matchModelsPromise = null;
      throw e;
    });
  return matchModelsPromise;
}
// Store coarse clothing colours only. No face crops or image data are saved.
function kitSample(ctx, x, y, torso) {
  const radius = Math.max(1, Math.round(torso * 256 * 0.105));
  const side = 2 * radius + 1;
  const px = Math.round(x * 256) - radius, py = Math.round(y * 256) - radius;
  if (px < 0 || py < 0 || px + side > 256 || py + side > 256) return null;
  const data = ctx.getImageData(px, py, side, side).data;
  const channels = [[], [], []];
  for (let i = 0; i < data.length; i += 4)
    for (let j = 0; j < 3; j++) channels[j].push(data[i + j]);
  return channels.map(values => values.sort((a,b) => a-b)[values.length >> 1]);
}
// Mark the two baselines once on a stationary shot. Coordinates stay in
// display space so changing playback size or decoder resolution is safe.
function rallyCourt(points) {
  if (points.length !== 4 || points.some(({x,y}) =>
    !Number.isFinite(x+y) || x<0 || x>1 || y<0 || y>1)) return null;
  const line = pair => {
    const [a,b] = pair.sort((a,b)=>a.x-b.x);
    return {x:a.x, y:a.y, w:b.x-a.x, dy:b.y-a.y};
  };
  const far = line(points.slice(0,2)), near = line(points.slice(2));
  if (far.w < 0.08 || near.w < far.w || near.y-far.y < 0.035 ||
      near.y+near.dy-far.y-far.dy < 0.035) return null;
  return {near,far};
}

function courtPosition(court, x, foot, height, aspect) {
  const {near,far} = court;
  // Intersect the player's vertical with the two baselines. The net
  // projects closer to the far line in proportion to the baseline widths.
  const level = l => l.y + l.dy*(x-l.x)/l.w;
  const gap = level(near)-level(far);
  if (gap < 0.025) return null;
  const t = (foot-level(far))/gap;
  const width = far.w + t*(near.w-far.w);
  const lane = (x - far.x - t*(near.x-far.x))/width;
  if (t < -0.38 || t > 1.95 || lane < -0.19 || lane > 1.19) return null;
  const proportion = height/(width*aspect);
  if (proportion < 0.075 || proportion > 0.39) return null;
  return t < far.w/(near.w+far.w) ? "far" : "near";
}

// A bright upper on both feet is useful negative evidence when two
// players wear the same dark kit. Ignore tiny or hidden shoes.
function shoeLight(ctx, pose, torso) {
  const r = Math.round(torso*256*0.15);
  if (r < 3) return null;
  const scores = [];
  for (const id of [31,32]) {
    const toe = pose[id], heel = pose[id-2];
    if (toe.visibility < 0.5 || heel.visibility < 0.5) continue;
    const x = Math.round((toe.x+heel.x)*128), y = Math.round((toe.y+heel.y)*128-r*0.4);
    if (x<r || x+r>=256 || y<r || y+r>=256) continue;
    const data = ctx.getImageData(x-r,y-r,2*r,2*r).data;
    let light = 0;
    for (let i=0; i<data.length; i+=4)
      if (Math.min(data[i],data[i+1],data[i+2])>173) light++;
    scores.push(light/(4*r*r));
  }
  return scores.length ? Math.max(...scores) : null;
}
function playerReader({ detector, pose }, court = null, details = false) {
  // Magnify detected players before pose inference; a player on the far baseline
  // can occupy only a few percent of a full-court frame.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const zoom = document.createElement("canvas");
  zoom.width = 384;
  zoom.height = 224;
  const zctx = zoom.getContext("2d");
  const motion = document.createElement("canvas");
  motion.width = 96;
  motion.height = 64;
  const mctx = motion.getContext("2d", { willReadFrequently: true });
  let prev, prevAt, farX = 0.5;
  return (video) => {
    const W = video.videoWidth,
      H = video.videoHeight,
      players = [];
    mctx.drawImage(video, 0, 0, 96, 64);
    const pixels = mctx.getImageData(0, 0, 96, 64).data;
    const last =
      video.currentTime - prevAt > 0 && video.currentTime - prevAt < 0.6
        ? prev
        : null;
    prev = pixels;
    prevAt = video.currentTime;
    function activity(b) {
      if (!last) return 0;
      const left = Math.max(0, Math.floor((b.originX / W) * 96)),
        right = Math.min(96, Math.ceil(((b.originX + b.width) / W) * 96));
      const top = Math.max(0, Math.floor((b.originY / H) * 64)),
        bottom = Math.min(64, Math.ceil(((b.originY + b.height) / H) * 64));
      let n = 0;
      for (let y = top; y < bottom; y++)
        for (let x = left; x < right; x++) {
          const i = (y * 96 + x) * 4;
          if (Math.abs(last[i + 1] - pixels[i + 1]) > 18) n++;
        }
      return Math.min(0.4, n / Math.max(1, (bottom - top) * (right - left)));
    }
    const boxes = detector
      .detect(video)
      .detections.map((d) => d.boundingBox)
      .filter((b) => b.height / H > 0.045 && b.height / H < 0.9);
    // When the near player fills the frame, also magnify the distant
    // baseline. Follow lateral movement while consecutive frames are close.
    const close = boxes.some(b => b.height / H >= 0.4);
    if (!last) farX = 0.5;
    function zoomPeople(x, y, width, height, baseline, focused = false) {
      const xo = x * W, yo = y * H, w = W * width, h = H * height;
      zctx.drawImage(video, xo, yo, w, h, 0, 0, zoom.width, zoom.height);
      for (const { boundingBox: b } of detector.detect(zoom).detections) {
        const ratio = b.height * height / zoom.height;
        if (baseline && (ratio < 0.045 || ratio > 0.13)) continue;
        boxes.push({
          originX: xo + (b.originX * w) / zoom.width,
          originY: yo + (b.originY * h) / zoom.height,
          width: (b.width * w) / zoom.width,
          height: ratio * H, focused,
        });
      }
    }
    let selected;
    if (court) {
      // Search each end independently. Another court's small detections
      // must never suppress the zoom pass on the selected baseline.
      const {far:f,near:n} = court;
      const mid = f.y+f.dy/2;
      const height = Math.min(0.75,f.w*W/H*0.48);
      const width = Math.min(1,0.86*f.w);
      for (const offset of [-0.18,0.32]) {
        zoomPeople(Math.max(0,Math.min(1-width,f.x+offset*f.w)),
          Math.max(0,Math.min(1-height,mid-height*0.64)),width,height,false,true);
      }
      const top = Math.max(0,mid-height*0.6);
      const bottom = Math.min(1,Math.max(n.y,n.y+n.dy)+0.2);
      zoomPeople(0,top,1,bottom-top,false);
      const ends = {near:[],far:[]};
      for (const b of boxes) {
        const x = (b.originX+b.width/2)/W;
        const end = courtPosition(court,x,(b.originY+b.height)/H,b.height/H,W/H);
        if (!end || (end === "far" && (x<f.x-0.02*f.w || x>f.x+1.12*f.w))) continue;
        const line = court[end];
        const central = Math.abs((x-line.x)/line.w-0.5);
        b.end = end;
        b.priority = (b.focused && end==="far" ? 1.5 : 1)*(1+activity(b))*Math.max(0.25,1-central*0.6);
        ends[end].push(b);
      }
      selected = [];
      for (const group of [ends.near,ends.far]) {
        group.sort((a,b)=>b.priority-a.priority);
        const best = group[0];
        if (!best) continue;
        best.crowded = group.some(b=>Math.abs(b.originX+b.width/2-best.originX-best.width/2) >
          Math.max(best.height,b.height)*0.5);
        selected.push(best);
      }
    } else {
      if (!close) zoomPeople(0.07, 0.04, 0.86, 0.54, false);
      if (!boxes.some(b => b.height / H < 0.15 && b.originY / H < 0.52)) {
        zoomPeople(farX - 0.12, 0.31, 0.24, 0.23, true);
      }
      for (const b of boxes) {
        const center = (b.originX + b.width * 0.5) / W;
        b.priority =
          (b.height / H) ** 0.5 *
          (0.45 + activity(b) * 3) *
          Math.max(0.08, 1 - 1.7 * Math.abs(center - 0.5));
      }
      boxes.sort((a, b) => b.priority - a.priority);
      const near = boxes[0];
      if (!near) return players;
      const far = boxes.find(
        (b) =>
          Math.abs(
            b.originY + b.height * 0.65 - (near.originY + near.height * 0.65),
          ) >
          H * 0.075,
      );
      selected = [near,far].filter(Boolean);
    }
    for (const box of selected) {
      const size = Math.min(W, H, Math.max(box.width * 2.0, box.height * 1.7));
      const ox = Math.max(
        0,
        Math.min(W - size, box.originX + box.width * 0.5 - size * 0.5),
      );
      const oy = Math.max(
        0,
        Math.min(H - size, box.originY + box.height * 0.5 - size * 0.5),
      );
      ctx.drawImage(video, ox, oy, size, size, 0, 0, 256, 256);
      if (box.end === "far") {
        // The net often hides the hips. Sample the magnified person box
        // directly and require repeated, moving detections downstream.
        const x = box.originX+box.width/2, y = box.originY, h = box.height;
        const torso = h*0.28/size;
        const sample = f => kitSample(ctx,(x-ox)/size,(y+h*f-oy)/size,torso);
        const shirt = sample(0.31), shorts = sample(0.56);
        // The foot strip covers both shoes. Look for a compact patch of
        // neutral highlights and pool several frames to reject court paint.
        const r = Math.round(h/size*256);
        const px = Math.round((x-ox)*256/size-r*0.34);
        const py = Math.round((y+h-oy)*256/size-r*0.13);
        const strip = ctx.getImageData(px,py,Math.round(r*0.68),Math.round(r*0.20)).data;
        let light = 0;
        for (let i=0; i<strip.length; i+=4)
          if (Math.min(strip[i],strip[i+1],strip[i+2])>173) light++;
        if (shirt && shorts) players.push({
          shoe:4*light/strip.length,
          x:x/W, y:(y+h*0.55)/H, size:h*0.28/H, end:"far",
          kit:shirt.concat(shorts), crowded:box.crowded
        });
        continue;
      }
      const candidates = pose.detect(canvas).landmarks;
      const p = candidates.sort(
        (a, b) => Math.abs(a[23].x - 0.5) - Math.abs(b[23].x - 0.5),
      )[0];
      if (!p) continue;
      const [ls, rs, lh, rh] = [11, 12, 23, 24].map((i) => p[i]);
      if ([ls, rs, lh, rh].some((j) => j.visibility < 0.55)) continue;
      const x = (ls.x + rs.x) / 2,
        y = (ls.y + rs.y) / 2,
        hip = (lh.y + rh.y) / 2,
        torso = Math.hypot(x - (lh.x + rh.x) / 2, y - hip);
      if (torso < 0.05 || Math.abs(x - 0.5) > 0.38) continue;
      const hands = [15, 16].map((id, i) => {
        const wrist = p[id],
          shoulder = i ? rs : ls;
        return wrist.visibility >= 0.58
          ? {
              dx: (wrist.x - shoulder.x) / torso,
              lateral: (wrist.x - x) / torso,
              dy: (wrist.y - shoulder.y) / torso,
            }
          : null;
      });
      const hipX = (lh.x + rh.x) / 2;
      const shirt = kitSample(ctx, (x + hipX) / 2, (y + hip) / 2, torso);
      const shorts = kitSample(ctx, hipX, hip + torso * 0.12, torso);
      if (players.some(old => Math.hypot(old.x - (ox+x*size)/W, old.y - (oy+hip*size)/H)
        < old.size*0.45)) continue;
      if (box.height / H < 0.15)
        farX = Math.max(0.26,Math.min(0.74,(ox + x*size) / W));
      if (court && (Math.abs(ox+x*size-box.originX-box.width/2)>box.height*0.38 ||
          Math.abs(oy+hip*size-box.originY-box.height*0.55)>box.height*0.36)) continue;
      players.push({
        ...(court || details ? {shoe:shoeLight(ctx,p,torso)} : {}),
        ...(court ? {end:box.end,crowded:box.crowded} : {}),
        kit: shirt && shorts ? shirt.concat(shorts) : null,
        x: (ox + x * size) / W,
        y: (oy + hip * size) / H,
        size: (torso * size) / H,
        hands,
        axis: (rs.x - ls.x + (rh.x - lh.x)) / (2 * torso),
      });
    }
    return players;
  };
}
function trackSwings(frames) {
  const tracks = [];
  for (const { at, players } of frames) {
    const used = new Set();
    // The wide detector and its zoomed view can both find the same player.
    const distinct = [];
    for (const player of players) {
      const other = distinct.findIndex((p) =>
        Math.abs(p.size - player.size) < player.size * 0.35 &&
        Math.hypot(p.x - player.x, p.y - player.y) < player.size * 0.45);
      if (other < 0) distinct.push(player);
      else if (player.hands.filter(Boolean).length > distinct[other].hands.filter(Boolean).length)
        distinct[other] = player;
    }
    for (const p of distinct) {
      let best = null,
        distance = Infinity;
      for (const t of tracks) {
        const a = t.points.at(-1);
        if (used.has(t) || at - a.at > 0.85) continue;
        const d = Math.hypot(p.x - a.x, p.y - a.y);
        if (
          d < distance &&
          d < Math.max(0.055, p.size * 1.0) &&
          Math.abs(p.size - a.size) < p.size * 0.5
        ) {
          best = t;
          distance = d;
        }
      }
      if (!best) {
        best = { points: [] };
        tracks.push(best);
      }
      best.points.push({ ...p, at });
      used.add(best);
    }
  }
  const swings = [],
    serves = [];
  for (const track of tracks) {
    const pts = track.points;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1],
        b = pts[i];
      if (b.at - a.at > 0.55) continue;
      for (let side = 0; side < 2; side++) {
        const h = a.hands[side],
          j = b.hands[side];
        if (!h || !j) continue;
        const reach = Math.hypot(j.dx - h.dx, j.dy - h.dy);
        if (reach >= 0.8 && Math.max(Math.abs(j.dx), Math.abs(h.dx)) > 0.35)
          swings.push({ at: b.at, x: b.x, y: b.y, track, side, index: i });
        if (h.dy < -0.38) {
          const lower = pts
            .slice(i, i + 5)
            .find(
              (q) =>
                q.at - a.at <= 1.0 &&
                q.hands[side]?.dy > 0.05 &&
                q.hands[side].dy - h.dy > 0.85,
            );
          if (lower)
            serves.push({ at: a.at, x: a.x, y: a.y, size: a.size, track });
        }
      }
    }
  }
  swings.sort((a, b) => a.at - b.at);
  serves.sort((a, b) => a.at - b.at);
  return { swings, serves, tracks };
}
// Use the preparation side and direction of the racket wrist relative to the
// player's anatomical right. A mirrored or far-end view changes both signs.
function strokeForHand(track, startIndex, hand) {
  if (!["left", "right"].includes(hand)) return "unknown";
  const sign = hand === "right" ? 1 : -1,
    index = hand === "right" ? 1 : 0;
  const pts = track.points;
  const start = pts[Math.max(0, startIndex - 1)],
    after = pts
      .slice(startIndex, startIndex + 3)
      .filter((p) => p.at - start.at <= 0.55);
  const h = start.hands[index];
  if (
    !h ||
    !Number.isFinite(h.lateral) ||
    Math.abs(start.axis) < 0.18 ||
    h.dy < -0.28 ||
    h.dy > 2.3
  )
    return "unknown";
  const axis = Math.sign(start.axis) * sign,
    prep = h.lateral * axis;
  if (Math.abs(prep) < 0.34) return "unknown";
  const forward = after.some((p) => {
    const w = p.hands[index];
    if (
      !w ||
      Math.sign(start.axis) !== Math.sign(p.axis) ||
      Math.abs(p.axis) < 0.12
    )
      return false;
    const across = (w.lateral - h.lateral) * axis;
    return (
      Math.sign(across) === -Math.sign(prep) &&
      Math.abs(across) >= 0.48 &&
      Math.abs(across) > 0.65 * Math.abs(w.dy - h.dy)
    );
  });
  return forward ? (prep > 0 ? "forehand" : "backhand") : "unknown";
}
// A groundstroke can turn the shoulders edge-on and hide the wrist around
// contact. Follow a low preparation through to a sustained cross-body finish.
function crossingStrokes(track, hand) {
  const pts = track.points;
  const events = [];
  const side = hand === "right" ? 1 : 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const finish = pts[i], wrist = finish.hands[side];
    if (!wrist || wrist.dy > 0.45 || Math.abs(wrist.lateral) < 0.64) continue;
    const hold = pts.slice(i + 1, i + 3).find((p) => {
      const w = p.hands[side];
      return p.at - finish.at <= 0.36 && w && w.lateral * Math.sign(wrist.lateral) > 0.44;
    });
    if (!hold) continue;
    for (let j = i - 1; j >= 0; j--) {
      const prep = pts[j], start = prep.hands[side];
      if (finish.at - prep.at > 0.68) break;
      if (!start || start.dy < 0.15 || start.dy > 1.85 ||
          start.lateral * Math.sign(wrist.lateral) > -0.18 ||
          start.dy - wrist.dy < 0.24 || Math.abs(start.lateral - wrist.lateral) < 0.98) continue;
      // Use the more open shoulder view from the finish and immediate hold.
      const axis = Math.abs(finish.axis) > Math.abs(hold.axis) ? finish.axis : hold.axis;
      if (Math.abs(axis) < 0.21) continue;
      const at = (prep.at + finish.at) / 2;
      if (events.length && at - events.at(-1).at < 0.85) break;
      const endsOnRacketSide = wrist.lateral * axis * (side ? 1 : -1) > 0;
      events.push({ at, stroke: endsOnRacketSide ? "backhand" : "forehand" });
      break;
    }
  }
  return events;
}
function groundstrokeEvents(frames, hand = "unknown", observations = null) {
  const { swings, serves, tracks } = trackSwings(frames),
    groups = [];
  for (const swing of swings) {
    const prior = groups.findLast(
      (g) =>
        g.track === swing.track &&
        swing.at - g.last <= 0.55 &&
        swing.at - g.first < 1.05,
    );
    if (prior) {
      prior.last = swing.at;
      prior.indices.push(swing.index);
      continue;
    }
    groups.push({
      track: swing.track,
      first: swing.at,
      last: swing.at,
      index: swing.index,
      indices: [swing.index],
    });
  }
  const events = groups
    .filter(
      (g) =>
        !serves.some(
          (x) => x.track === g.track && Math.abs(x.at - g.first) < 0.75,
        ),
    )
    .map((g) => ({
      at: g.first, track: g.track,
      ...Object.fromEntries(
        ["left", "right"].map((hand) => {
          const votes = new Set(
            g.indices
              .map((index) => strokeForHand(g.track, index, hand))
              .filter((v) => v !== "unknown"),
          );
          return [hand, votes.size === 1 ? [...votes][0] : "unknown"];
        }),
      ),
    }));
  for (const track of tracks) {
    for (const hand of ["right", "left"]) {
      for (const crossing of crossingStrokes(track, hand)) {
        let event = events.filter(e => e.track === track && Math.abs(e.at - crossing.at) < 0.75)
          .sort((a, b) => Math.abs(a.at - crossing.at) - Math.abs(b.at - crossing.at))[0];
        if (!event) {
          event = {at: crossing.at, track, left: "unknown", right: "unknown"};
          events.push(event);
        }
        event[hand] = crossing.stroke;
        (event.contact ||= {})[hand] = crossing.at;
      }
    }
  }
  if (observations) {
    for (const event of events) {
      const at = event.contact?.[hand] ?? event.contact?.right ?? event.contact?.left ?? event.at;
      const type = event.left !== "unknown" || event.right !== "unknown" ? "stroke" : "swing";
      noteHitter(observations, event.track, tracks, at, type);
    }
    for (const serve of serves) noteHitter(observations, serve.track, tracks, serve.at, "overhead");
  }
  return events.map(({at, contact, left, right}) => ({
    at: contact?.[hand] ?? contact?.right ?? contact?.left ?? at, left, right,
  })).sort((a, b) => a.at - b.at);
}
// A short track can be reacquired at either end. Keep the local context
// around each swing so a new selection can be applied without re-decoding.
function noteHitter(out, track, tracks, at, type) {
  const nearby = t => t.points.filter(p => p.kit && Math.abs(p.at - at) <= 0.65);
  function sample(points) {
    if (points.length < 2) return null;
    const median = values => values.sort((a,b) => a-b)[values.length >> 1];
    const kit = points[0].kit.map((_, i) => median(points.map(p => p.kit[i])));
    const p = points.reduce((a,b) => Math.abs(a.at-at) < Math.abs(b.at-at) ? a : b);
    return {kit, x: +p.x.toFixed(3), y: +p.y.toFixed(3), size: +p.size.toFixed(3)};
  }
  const player = sample(nearby(track));
  if (!player) return;
  const other = tracks.filter(t => t !== track).map(t => nearby(t))
    .filter(ps => ps.some(p => Math.abs(p.at-at) < 0.33 && Math.abs(p.y-player.y) > 0.075))
    .sort((a,b) => b.length-a.length)[0];
  out.push({at: +at.toFixed(3), type, ...player, other: other ? sample(other) : null});
}
function practiceHighlight(events, job, duration) {
  // A continuous drill can contain many different balls. Offer a watchable
  // passage while leaving its scoring and actual point boundaries open.
  let sequence = [], best = [];
  for (const stroke of events) {
    if (stroke.left === "unknown" && stroke.right === "unknown") continue;
    const gap = stroke.at - (sequence.at(-1)?.at ?? -Infinity);
    if (gap < 0.7) continue;
    if (gap > 8) sequence = [];
    sequence.push(stroke);
    if (sequence.length > best.length) best = sequence.slice();
  }
  if (best.length < 3) return null;
  return {id: "practice-" + job.passageStart, kind: "rally", practice: true,
    strokeCount: best.length, start: Math.max(0, best[0].at - 1.2),
    end: Math.min(duration, best.at(-1).at + 1.2), at: Math.floor(best[0].at), rank: 13};
}
function inferredStroke(item, hand) {
  return item?.strokeCall?.[hand] || "unknown";
}
function confirmedPattern(job, windows, duration, includeUnclear = false) {
  if (job.type === "serve") {
    const [a, b] = windows.map(trackSwings);
    let possible;
    for (const first of a.serves)
      for (const second of b.serves) {
        if (
          Math.abs(first.x - second.x) > 0.16 ||
          Math.abs(first.y - second.y) > 0.09 ||
          Math.abs(first.size - second.size) > first.size * 0.55
        )
          continue;
        const response = (result, server) =>
          result.swings.some(
            (x) =>
              x.track !== server.track &&
              Math.abs(x.y - server.y) > 0.075 &&
              x.at > server.at + 0.28,
          );
        const receiverVisible = (result, server) =>
          result.tracks.some(
            (t) =>
              t !== server.track &&
              t.points.some(
                (p) => p.at > server.at && Math.abs(p.y - server.y) > 0.075,
              ),
          );
        if (response(a, first) || response(b, second)) continue;
        if (!receiverVisible(a, first) || !receiverVisible(b, second)) {
          possible = {
            id: "u" + job.start,
            kind: "ending",
            tentativeServe: true,
            start: Math.max(0, job.start - 1),
            end: Math.min(duration, job.end + 2),
            at: Math.floor(second.at),
          };
          continue;
        }
        return {
          id: "f" + job.start,
          kind: "fault",
          start: Math.max(0, job.start - 1.5),
          end: Math.min(duration, job.end + 2),
          at: Math.floor(second.at),
          first: first.at,
          second: second.at,
        };
      }
    if (includeUnclear && possible) return possible;
  } else {
    const { swings, tracks } = trackSwings(windows[0]);
    const last = swings.at(-1);
    if (!last) return null;
    const other = tracks.find(
      (t) =>
        t !== last.track &&
        t.points.some(
          (p) => p.at >= last.at + 0.3 && Math.abs(p.y - last.y) > 0.075,
        ),
    );
    if (
      job.rest < 2.5 ||
      !other ||
      !swings.some((h) => h.track === other && h.at < last.at - 0.25) ||
      last.at < job.end - 2
    )
      return null;
    return {
      id: "w" + job.start,
      kind: "winner",
      start: Math.max(job.start, job.end - 6),
      end: Math.min(duration, job.end + 1.75),
      at: Math.floor(last.at),
    };
  }
  return null;
}
async function usingMatchDecoder(s, signal, work) {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  try {
    await waitForFrame(v, "loadeddata", signal, () => {
      v.src = s.url;
      v.load();
    });
    const seek = async (at) => {
      if (signal.aborted) throw Error("paused");
      at = Math.max(0, Math.min(v.duration - 0.04, at));
      if (Math.abs(v.currentTime - at) > 0.003)
        await waitForFrame(v, "seeked", signal, () => (v.currentTime = at));
    };
    await work(v, seek);
  } finally {
    v.removeAttribute("src");
    v.load();
  }
}
function changedRallyCourt(s) {
  const sound = s.match.sound;
  return !!sound?.runs?.length &&
    (JSON.stringify(sound.court || null)!==JSON.stringify(s.record.rallyCourt || null) ||
      !!(sound.timingOnly && s.record.rallyCourt && s.record.rallyFormat !== "doubles"));
}
function needsTimingUpdate(s) {
  const sound = s.match.sound;
  return !!sound?.runs?.length && !!s.record.rallyCourt !== (sound.timingVersion === 2);
}
function needsPlayerScan(s) {
  return !s.match.sound?.done || changedRallyCourt(s) || needsTimingUpdate(s);
}
function doublesReview(s) {
  return !s.record.courtView && s.record.rallyFormat === "doubles";
}
function rallyScanDone(s) {
  // The doubles plan can be used before any singles pose jobs run.
  // Keep the singles cursor intact if the recording is reclassified.
  return s.match.finished || (doublesReview(s) && !!s.match.jobs);
}
function hasSoundHighlights(sound) {
  return !!sound?.done && sound.runs?.some(r=>r.reply || r.hits.length>=2);
}
function highlightsReady(s) {
  return !needsPlayerScan(s) && (hasSoundHighlights(s.match.sound) || !!s.match.jobs || s.match.finished);
}
async function analyzeMatch(s, signal, quick = false) {
  if (s.record.courtView) return analyzeCourt(s, signal);
  if (s.file && needsPlayerScan(s)) {
    await collectImpacts(s, signal, saveMatchScan);
    if (signal.aborted) throw Error("paused");
    await saveMatchScan(s);
  }
  // An existing visual review can add sound without rebuilding its jobs.
  if (rallyScanDone(s) || (quick && highlightsReady(s))) return;
  const m = s.match,
    duration = s.duration;
  await usingMatchDecoder(s, signal, async (video, seek) => {
    if (!m.jobs) {
      const measure = matchFrameReader();
      if (m.cursor) {
        await seek(Math.max(0, (m.cursor - 1) * matchStep));
        measure(video);
      }
      for (let i = m.cursor; i < Math.ceil(duration / matchStep); i++) {
        await seek(i * matchStep);
        m.signals.push(measure(video));
        m.cursor = i + 1;
        if (i % 20 === 0) updateMatchProgress(s);
        if (i % 120 === 119) await saveMatchScan(s);
        if (i % 8 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const plan = planMatch(m.signals, duration);
      const retained = new Map(plan.items.map((item) => [item.id, item]));
      for (const item of m.reviewed || []) retained.set(item.id, item);
      m.items = Array.from(retained.values());
      delete m.reviewed;
      m.jobs = plan.jobs;
      m.signals = [];
      await saveMatchScan(s);
      if (!s.abort.signal.aborted) drawMatchQueue(s);
    }
    if (quick || doublesReview(s)) return;
    if (m.checked < m.jobs.length) {
      s.loadingMatchModel = true;
      updateMatchProgress(s);
      let model;
      try {
        model = playerReader(await getMatchModels());
      } catch {
        throw Error("model");
      } finally {
        s.loadingMatchModel = false;
      }
      for (let i = m.checked; i < m.jobs.length; i++) {
        const job = m.jobs[i],
          windows = [];
        const ranges =
          job.type === "strokes" ? [[job.start - 1, job.end + 1]] : job.type === "ending"
            ? [[job.start, job.end + 1.6]]
            : [
                [job.start - 0.7, job.firstEnd + 1.2],
                [job.secondStart - 0.7, job.end + 1.2],
              ];
        for (const [lo, hi] of ranges) {
          const frames = [];
          for (
            let at = Math.max(0, lo);
            at < Math.min(duration, hi);
            at += job.type === "serve" ? 0.24 : 0.16
          ) {
            await seek(at);
            frames.push({ at, players: model(video) });
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
          windows.push(frames);
        }
        const rally = m.items.find(
          (x) => x.kind === "rally" && x.start === job.start,
        );
        if (rally) {
          const hits = trackSwings(windows[0]).swings;
          job.hasSwing = hits.length > 0;
          rally.twoPlayers = hits.some((a) =>
            hits.some(
              (b) =>
                a.track !== b.track &&
                Math.abs(a.y - b.y) > 0.075 &&
                Math.abs(a.at - b.at) > 0.3,
            ),
          );
        }
        let item = job.type === "strokes" ? null : confirmedPattern(job, windows, duration, true);
        const additions = [];
        if (job.type !== "serve") {
          const evidence = [];
          const events = groundstrokeEvents(windows[0], s.record.racketHand, evidence).filter(
            (e) => job.type === "strokes" ? e.at >= job.start && e.at < job.end : e.at <= job.end + 0.5,
          );
          job.play = evidence.filter(e => e.at >= job.start && e.at < job.end);
          if (job.type === "ending") {
            job.hasSwing ||= events.some(e => e.left !== "unknown" || e.right !== "unknown");
            if (rally && !job.hasSwing && !s.record.matchDecisions?.[rally.id])
              m.items = m.items.filter(x => x.id !== rally.id);
          } else {
            const sequence = practiceHighlight(events, job, duration);
            if (sequence && !s.record.matchDecisions?.[sequence.id] &&
                sequence.strokeCount > (m.items.find(x => x.id === sequence.id)?.strokeCount || 0))
              additions.push(sequence);
          }
          const terminal = events.at(-1);
          if (
            job.type === "ending" && terminal &&
            terminal.at >= job.end - 2.2 &&
            (!item || Math.abs(item.at - terminal.at) < 1.25)
          ) {
            item ||= {
              id: "w" + job.start,
              kind: "ending",
              start: Math.max(job.start, job.end - 6),
              end: Math.min(duration, job.end + 1.5),
              at: Math.floor(terminal.at),
            };
            item.strokeCall = terminal;
          }
          for (const event of events) {
            if (
              event === item?.strokeCall ||
              (event.left === "unknown" && event.right === "unknown")
            )
              continue;
            additions.push({
              id: "shot-" + job.start + "-" + Math.round(event.at * 100),
              kind: "shot",
              at: Math.floor(event.at),
              start: Math.max(0, event.at - 1.3),
              end: Math.min(duration, event.at + 1.3),
              strokeCall: event,
            });
          }
        }
        if (item) additions.push(item);
        const byId = new Map(m.items.map((x) => [x.id, x]));
        additions.forEach((x) => byId.set(x.id, x));
        m.items = Array.from(byId.values());
        m.checked = i + 1;
        await saveMatchScan(s);
        if (!s.abort.signal.aborted) {
          if (additions.length) drawMatchQueue(s);
          else updateMatchProgress(s);
        }
      }
    }
    const ranked = m.items
      .filter((x) => x.kind === "rally")
      .sort(
        (a, b) =>
          Number(!!b.twoPlayers) - Number(!!a.twoPlayers) || a.rank - b.rank,
      );
    ranked.forEach((x, i) => (x.rank = i + 1));
    m.items = [...ranked, ...m.items.filter((x) => x.kind !== "rally")];
    m.finished = true;
    m.paused = false;
    await saveMatchScan(s);
  });
}
async function launchMatchScan(s, quick = false) {
  const complete = () => quick ? highlightsReady(s) : rallyScanDone(s) && (s.record.courtView || !needsPlayerScan(s));
  if (s.matchTask || s.abort.signal.aborted || !s.duration || complete())
    return;
  const controller = new AbortController();
  s.quickScan = quick;
  s.matchTask = controller;
  s.matchError = "";
  s.match.paused = false;
  const cancel = () => controller.abort();
  s.abort.signal.addEventListener("abort", cancel, { once: true });
  const run = async () => {
    try {
      await analyzeMatch(s, controller.signal, quick);
    } catch (e) {
      s.match.paused = true;
      if (!controller.signal.aborted)
        s.matchError = e.message === "model" ? "model" : "decode";
    } finally {
      await saveMatchScan(s);
    }
  };
  drawMatchQueue(s);
  try {
    if (navigator.locks)
      await navigator.locks.request(
        "rally-scan-" + s.id,
        { ifAvailable: true },
        async (lock) => {
          if (!lock) {
            s.matchError = "inuse";
            return;
          }
          // A different tab may have advanced the checkpoint while this page was open.
          const saved = await readMatchScan(s.id);
          if (saved.cursor >= s.match.cursor) s.match = saved;
          s.match.paused = false;
          if (!complete()) await run();
        },
      );
    else await run();
  } catch {
    s.matchError = "storage";
    s.match.paused = true;
  } finally {
    s.abort.signal.removeEventListener("abort", cancel);
    s.matchTask = null;
    if (!s.abort.signal.aborted) drawMatchQueue(s);
  }
}
function updateMatchProgress(s) {
  s.refreshRallies?.();
  const el = s.room.querySelector("#match-progress");
  if (!el) return;
  const m = s.match;
  const phase = impactProgress(s);
  if (phase) {
    el.innerHTML = "<strong>" + phase.label + "</strong>" +
      '<progress max="' + phase.total + '" value="' + phase.value + '"></progress>';
    return;
  }
  const message = m.finished
    ? txt("試合全体を確認しました", "Whole-match scan complete")
    : m.paused || !s.matchTask
      ? txt("一時停止中", "Scan paused")
      : !m.jobs
        ? txt("試合全体からプレーを抽出中", "Finding play across your match")
        : s.loadingMatchModel
          ? txt("AIモデルを読み込み中", "Loading the on-device model")
          : txt(
              "スイングとサーブを確認中",
              "Checking strokes and serve attempts",
            );
  const position = m.jobs
      ? m.checked
      : Math.min(s.duration, m.cursor * matchStep),
    total = m.jobs ? m.jobs.length : s.duration;
  const detail = m.finished
    ? time(s.duration)
    : m.jobs
      ? position + "/" + total
      : time(position) + " / " + time(total || 0);
  el.innerHTML =
    "<strong>" +
    message +
    "</strong> · " +
    detail +
    (!m.finished
      ? '<progress max="' +
        (total || 1) +
        '" value="' +
        position +
        '"></progress>'
      : "");
}
const matchKinds = () => ({
  rally: txt("注目のラリー", "Best rallies"),
  shot: txt("ストローク候補", "Groundstrokes"),
  winner: txt("ウィナー候補", "Possible winners"),
  fault: txt("ダブルフォルト候補", "Possible double faults"),
  ending: txt("その他のポイント終了場面", "Other point endings"),
});
function matchReason(item) {
  if (item.court) {
    if(item.both)return txt("両選手の打球候補 "+item.contacts+" 回。開始・終了は推定です。",item.contacts+" possible contacts across both ends. Check the start and finish.");
    if(item.endOfCourt==="far")return item.kind==="serve"?txt("奥の選手のトス候補。サーブと着地点を確認してください。","Possible toss at the far baseline. Check contact and landing."):txt("奥の選手からの軌道。遠い打点は判別しづらいため確認してください。","Flight from the far end. Check the stroke closely at this distance.");
    if (item.kind === "shot") return txt("手前の選手付近の軌道から推定。打点を確認してください。","Estimated from the ball flight near the player. Check which side made contact.");
    if (item.kind === "serve") return txt("トスの後に速い下降軌道を検出。着地点は未確認です。","A possible toss followed by a fast downward flight. The landing is unverified.");
    return txt("手前の選手の打球候補 " + item.contacts + " 回。ポイントの区切りは未確認です。",item.contacts + " likely near-player contacts" + (item.startsWithServe ? ", starting with a possible serve" : "") + ". Point boundaries are estimates.");
  }
  if (item.kind === "shot")
    return txt(
      "構えから振り抜きまで、肩と手首の位置を比較しています。",
      "The stroke suggestion uses the racket wrist’s position and direction relative to the shoulders.",
    );
  if (item.tentativeServe)
    return txt(
      "同じ位置からサーブに似た動きが2回。レシーバーが見えにくいため、両方の結果を確認してください。",
      "Two serve-like motions from the same position. The receiver was unclear, so check both outcomes.",
    );
  if (item.practice)
    return txt("複数のストロークが続く練習場面です。", "Several strokes in succession. Point boundaries are unverified.");
  if (item.kind === "rally" && item.twoPlayers)
    return txt(
      "両側に動きが続き、AIが2人のスイングに似た動きを検出しました。",
      "Sustained activity on both sides, with AI-detected swing motion from two players.",
    );
  if (item.kind === "rally")
    return txt(
      "両側で動きが続いた場面。長さと動きの切り替わりで順位付けしています。",
      "Sustained movement in both court regions, ranked by duration and changes in activity.",
    );
  if (item.kind === "winner")
    return txt(
      "両選手のスイング後にプレーが停止。最後のショットと返球を確認してください。",
      "Two players showed swing motion before play stopped. Check the final shot and whether it was returned.",
    );
  if (item.kind === "fault")
    return txt(
      time(item.first) +
        " と " +
        time(item.second) +
        " に同じ位置からサーブに似た動き。両方の着地点を確認してください。",
      "Serve-like motions from the same position at " +
        time(item.first) +
        " and " +
        time(item.second) +
        ". Check where both serves landed.",
    );
  return txt(
    "プレーのあとに間があります。映像を見て結果を選べます。",
    "A passage of play ends with a pause. Review the ending if you want to assign an outcome.",
  );
}
function matchSuggestions(s) {
  const m = s.match;
  const extras = (m.paused ? m.jobs || [] : (m.jobs || []).slice(0, m.checked))
    .filter(
      (x) =>
        x.type === "ending" && x.hasSwing && !m.items.some((it) => it.id === "w" + x.start),
    )
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((j) => ({
      id: "w" + j.start,
      start: Math.max(j.start, j.end - 6),
      end: Math.min(s.duration, j.end + 1.5),
      at: Math.floor(j.end - 0.3),
      kind: "ending",
    }));
  return [...m.items, ...extras];
}
function strokeReviewFields(s, item) {
  const hand = s.reviewHand || s.record.racketHand || "unknown";
  const controls = item.strokeCall
    ? '<label class="field">' +
      txt("この選手の利き手", "Hitter’s racket hand") +
      '<select id="match-hand">' +
      options(handChoices(), hand) +
      '</select></label>' +
      (!s.record.courtView && ["left","right"].includes(s.record.rallyHand)
        ? studioButton(txt("自分の利き手を使う","Use my racket hand"),"matchmyhand") : "") +
      '<p class="meta">' +
      txt("映像からの推定", "Scanner’s stroke call") +
      ' · <strong id="stroke-call">' +
      strokeNames()[inferredStroke(item, hand)] +
      "</strong></p>"
    : "";
  return (
    controls +
    '<label class="field">' +
    txt("記録する打ち方", "Stroke to save") +
    '<select id="match-stroke">' +
    options(Object.entries(strokeNames()), inferredStroke(item, hand)) +
    "</select></label>"
  );
}
function decisionLabel(item, d) {
  const saved = d.kind ? tagLabel(d) : txt("除外", "Dismissed");
  if (!d.prediction) return esc(saved);
  return esc(
    txt("推定", "Scanner") +
      " · " +
      (d.prediction.outcome
        ? tagNames()[d.prediction.outcome]
        : txt("結果不明", "Outcome unclear")) +
      " / " +
      strokeNames()[d.prediction.stroke] +
      " · " +
      txt("確定", "Saved") +
      " · " +
      saved,
  );
}
function drawMatchQueue(s) {
  s.refreshRallies?.();
  const el = s.room.querySelector("#match-queue");
  if (!el) return;
  if (doublesReview(s)) {
    s.currentSuggestion = null;
    el.innerHTML = meta(txt("ダブルスはラリーごとに選手を確認してください。","Confirm the player for each doubles rally.")) +
      studioButton(txt("ラリーを確認","Review rallies"),"matchrallies");
    return;
  }
  const back = s.record.courtView ? "" : studioButton(txt("ラリーと記録に戻る","Back to highlights & stats"),"matchrallies");
  const oldOutcome = el.querySelector("#match-outcome")?.value;
  const previousItem = s.currentSuggestion?.id;
  const oldStroke = el.querySelector("#match-stroke")?.value,
    oldHand = el.querySelector("#match-hand")?.value;
  const m = s.match,
    items = matchSuggestions(s),
    names = s.record.courtView ? {
      rally: matchKinds().rally,
      shot: txt("ショット候補","Shots"),
      serve: txt("サーブ候補","Serves"),
      ending: txt("結果を確認","Point endings"),
    } : matchKinds();
  let filter = s.matchFilter || "rally";
  if (!s.matchFilter && !items.some((x) => x.kind === filter) && items.length)
    filter = items[0].kind;
  const decisions = s.record.matchDecisions || {};
  const matches=(x,key)=>s.record.courtView?courtMatches(x,key,s):x.kind===key;
  const list = items.filter((x) => matches(x,filter)),
    pending = list.filter((x) => !decisions[x.id]);
  const selected = pending.find((x) => x.id === s.matchSelected) || pending[0];
  s.currentSuggestion = selected;
  if (selected) {
    if (previousItem !== selected.id)
      s.reviewHand = s.record.racketHand || "unknown";
    s.matchFilter = filter;
    s.matchSelected = selected.id;
  }
  let card = "";
  if (selected) {
    const kind =
      selected.finish ? "" : selected.kind === "ending"
        ? selected.tentativeServe
          ? "fault"
          : ""
        : selected.kind;
    const idx = pending.indexOf(selected);
    const picker = pending.length > 1 ? '<label class="field">'+txt("場面を選択", "Jump to a moment")+'<select id="match-jump">'+
      options([...pending].sort((a,b)=>a.at-b.at).map(item=>{
        const at = Math.round((item.strokeCall?.at ?? item.moment ?? item.at) * 10);
        const label = filter==="ending" && item.finish && item.finish!=="review" ? tagNames()[item.finish]+"?" : item.kind === "shot" ? strokeNames()[inferredStroke(item, s.record.racketHand)] : names[item.kind];
        return [item.id, time(at / 10) + "." + at % 10 + " · " + label + (item.endOfCourt?" · "+courtName(item,s.record):"")];
      }), selected.id)+'</select></label>' : "";
    card = `${picker}<article class="reviewSuggestion"><div class="sectionhead"><h3>${filter === "ending" ? txt("結果を確認", "Check ending") : names[filter]}${selected.rank ? " #" + selected.rank : ""}</h3><span>${idx + 1}/${pending.length}</span></div><strong>${time(selected.start)} – ${time(selected.end)}</strong>${selected.endOfCourt?meta(courtName(selected,s.record))+finishText(selected):""}${meta(matchReason(selected))}<div class="actions">${studioButton(txt("この場面を再生", "Play this clip"), "matchplay", "", "btn primary")}${studioButton(txt("ハイライトに追加","Add to highlight"),"matchhighlight")}${pending.length > 1 ? studioButton(txt("次の候補", "Next suggestion"), "matchnext") : ""}</div><label class="field">${txt("確認した結果", "Outcome to save")}<select id="match-outcome">${options([["", txt("結果を選択", "Choose outcome")], ...Object.entries(tagNames())], kind)}</select></label>${strokeReviewFields(s, selected)}<div class="actions">${studioButton(txt("自分の記録に追加", "Confirm for me"), "matchconfirm", "player")}${studioButton(txt("相手の記録に追加", "Confirm for opponent"), "matchconfirm", "opponent")}${studioButton(txt("候補から外す", "Dismiss"), "matchdismiss")}</div></article>`;
  } else if (m.finished || m.jobs)
    card = meta(
      list.length
        ? txt(
            "この種類の候補はすべて確認済みです。",
            "You’ve reviewed every suggestion in this category.",
          )
        : txt(
            "この種類を提案する十分な根拠が見つかっていません。",
            "No suggestion with enough evidence in this category.",
          ),
    );
  const reviewed = items.filter((x) => decisions[x.id]);
  const err = {
    model: txt(
      "AIモデルを読み込めません。接続後に再開できます。",
      "The pose model couldn’t load. Reconnect and resume.",
    ),
    decode: txt(
      "映像を読み取れませんでした。保存位置から再試行できます。",
      "Couldn’t read the recording. Retry from the saved position.",
    ),
    storage: txt(
      "端末の保存容量を確認してください。",
      "Couldn’t save progress. Check browser storage.",
    ),
    inuse: txt(
      "別のタブで分析中です。",
      "Another tab is analyzing this recording.",
    ),
  }[s.matchError];
  el.innerHTML = back + `<h2>${txt("試合全体のレビュー", "Whole-match review")}</h2><div id="match-progress" role="status"></div>${!m.finished ? meta(txt("このページを開いたまま分析します。一時停止して後で続けることもできます。", "Keep this page open during analysis. You can pause and resume from a saved checkpoint.")) : ""}${err ? meta(err) : ""}${!m.finished ? studioButton(s.matchTask ? txt("一時停止", "Pause scan") : (m.cursor || m.jobs ? txt("分析を再開", "Resume scan") : txt("詳しく映像を分析","Run visual analysis")), s.matchTask ? "matchpause" : "matchresume") : ""}
  ${
    m.jobs
      ? `${s.record.courtView ? courtSummary(items,s) : ""}<div class="chips">${Object.entries(names)
          .map(([key, label]) =>
            studioButton(
              label + " (" + items.filter((x) => matches(x,key)).length + ")",
              "matchfilter",
              key,
              "chip " + (filter === key ? "on" : ""),
            ),
          )
          .join(
            "",
          )}</div>${card}${meta(txt("候補は確認してからスタッツに追加されます。", "Only confirmed outcomes count toward your stats."))}`
      : ""
  }
  ${reviewed.length ? `<details><summary>${txt("確認履歴", "Review history")} (${reviewed.length})</summary>${reviewed.map((x) => `<div class="listrow">${time(x.at)} · ${decisionLabel(x, decisions[x.id])} ${studioButton(txt("元に戻す", "Undo"), "matchundo", x.id)}</div>`).join("")}</details>` : ""}`;
  for(const key of ["start","filter"]){
    const select=el.querySelector("#court-"+key);
    if(select)select.onchange=()=>{
      if(key==="start"){
        s.record.startEnd=select.value;
        s.courtFilter="";
        persist();
      }else s.courtFilter=select.value;
      s.matchSelected=null;
      drawMatchQueue(s);
    };
  }
  if (selected) {
    const jump = el.querySelector("#match-jump");
    if (jump) jump.onchange = () => {
      s.matchSelected = jump.value;
      drawMatchQueue(s);
      playMatchMoment(s, s.currentSuggestion);
    };
    const outcome = el.querySelector("#match-outcome"),
      stroke = el.querySelector("#match-stroke"),
      hand = el.querySelector("#match-hand");
    if (previousItem === selected.id) {
      if (oldOutcome != null) outcome.value = oldOutcome;
      if (stroke && oldStroke) stroke.value = oldStroke;
      if (hand && oldHand) hand.value = oldHand;
    }
    if (stroke) {
      const sync = () => {
        stroke.disabled =
          outcome.value !== "" && !strokeEligible(outcome.value);
      };
      outcome.onchange = sync;
      sync();
    }
    if (hand)
      hand.onchange = () => {
        s.reviewHand = hand.value;
        const call = inferredStroke(selected, hand.value);
        el.querySelector("#stroke-call").textContent = strokeNames()[call];
        if (stroke) stroke.value = call;
      };
  }
  updateMatchProgress(s);
}
function playMatchMoment(s, item) {
  if (!item) return;
  s.player.pause();
  s.stopMatchClip = item.end;
  s.player.currentTime = item.start;
  s.player.scrollIntoView({ block: "nearest" });
  s.player.play().catch(() => {});
}
function handleMatchAction(s, cmd, val) {
  if (!s?.match) return;
  if (cmd==="matchrallies") return s.chooseMode("rallies");
  if (doublesReview(s)) return;
  const item = s.currentSuggestion,
    choices = (s.record.matchDecisions ||= {});
  if (cmd === "matchmyhand") {
    const input = s.room.querySelector("#match-hand");
    if (input && ["left","right"].includes(s.record.rallyHand)) {
      input.value = s.record.rallyHand;
      input.dispatchEvent(new Event("change",{bubbles:true}));
    }
    return;
  }
  if (cmd === "matchhighlight" && item && !s.reelBusy) {
    s.chooseMode("highlight");
    const box=s.room.querySelector("#reel-editor");
    const start=reelNumber(item.start), end=Math.min(s.duration,reelNumber(item.end));
    if (!(s.record.editRanges||[]).some(r=>r.start===start && r.end===end)) {
      s.editIndex=null;
      box.querySelector("#reel-from").value=start;
      box.querySelector("#reel-to").value=end;
      box.querySelector('[data-reel="add"]').click();
    }
    box.scrollIntoView({block:"nearest"});
    return;
  }
  if (cmd === "matchpause") {
    s.matchTask?.abort();
    return;
  }
  if (cmd === "matchresume") {
    launchMatchScan(s);
    return;
  }
  if(cmd==="matchend" || cmd==="matchclear"){
    const at=cmd==="matchend"?Math.floor(s.player.currentTime):Number(val);
    s.record.courtChanges=(s.record.courtChanges||[]).filter(c=>c.at!==at);
    if(cmd==="matchend" && ["near","far"].includes(val))s.record.courtChanges.push({at,end:val});
    s.record.courtChanges.sort((a,b)=>a.at-b.at);
    s.courtFilter="";
  } else if (cmd === "matchfilter") {
    s.matchFilter = val;
    s.matchSelected = null;
  } else if (cmd === "matchplay") {
    playMatchMoment(s, item);
    return;
  } else if (cmd === "matchnext" && item) {
    const list = matchSuggestions(s).filter(
      (x) => (s.record.courtView?courtMatches(x,s.matchFilter,s):x.kind===item.kind) && !choices[x.id],
    );
    s.matchSelected =
      list[(list.findIndex((x) => x.id === item.id) + 1) % list.length].id;
  } else if (cmd === "matchundo") {
    s.record.tags = s.record.tags.filter((t) => t.suggestion !== val);
    delete choices[val];
    s.matchSelected = val;
    if(s.record.courtView)s.courtFilter="";
    s.matchFilter = matchSuggestions(s).find((x) => x.id === val)?.kind;
  } else if (item && (cmd === "matchconfirm" || cmd === "matchdismiss")) {
    if (choices[item.id]) return;
    const hand =
      s.room.querySelector("#match-hand")?.value ||
      s.record.racketHand ||
      "unknown";
    const prediction = {
      stroke: inferredStroke(item, hand),
      outcome: item.finish ? (item.finish==="review"?null:item.finish) : ["winner", "fault", "shot", "rally", "serve"].includes(item.kind)
        ? item.kind
        : null,
      hand,
    };
    if (cmd === "matchconfirm") {
      const kind = s.room.querySelector("#match-outcome").value;
      if (!Object.hasOwn(tagNames(), kind)) {
        toast(
          txt(
            "結果を選択してください。",
            "Choose an outcome before confirming.",
          ),
        );
        return;
      }
      const stroke = strokeEligible(kind)
        ? s.room.querySelector("#match-stroke")?.value || "unknown"
        : undefined;
      if (
        !duplicateContact(s.record.tags,item.at,kind,val)
      ) {
        if (s.record.tags.length >= 2000) {
          toast(
            txt(
              "この録画のタグ上限に達しました。",
              "The recording’s tag limit has been reached.",
            ),
          );
          return;
        }
        s.record.tags.push({
          kind,
          at: item.at,
          side: val,
          suggestion: item.id,
          ...(stroke ? { stroke } : {}),
        });
      }
      choices[item.id] = { kind, side: val, stroke, prediction };
    } else choices[item.id] = { dismissed: true, prediction };
    if (!s.record.courtView || s.matchFilter!=="ending") s.matchFilter = item.kind;
    s.matchSelected = null;
  }
  s.stopMatchClip = null;
  s.player.pause();
  persist();
  drawMatchQueue(s);
  drawStats(s);
}
