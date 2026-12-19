"use strict";
// Fixed camera singles. Use a small adaptive background for the foreground
// player, but keep half-HD resolution for the ball (only a few pixels wide).
const courtFPS = 12;
// Search independently in the distant baseline region. Sample more densely
// than for the near player, since the feet can span only a few pixels.
function farReader(width, height, approach) {
  const w = Math.floor(width * 0.22),
    y0 = Math.floor(height * 0.32),
    h = Math.ceil((height * 0.17) / 2);
  const bg = new Float32Array(w * h),
    mask = new Uint8Array(w * h);
  let previous;
  return (data, first, warm, body) => {
    const col = new Float32Array(w);
    const screen = (x) => (approach === 1 ? x * 2 : width - 1 - x * 2);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = ((y0 + y * 2) * width + screen(x)) * 4,
          j = y * w + x;
        const d = (data[i] + data[i + 1] * 2 + data[i + 2]) * 0.25 - bg[j];
        bg[j] += first
          ? d
          : warm
            ? d * 0.45
            : Math.sign(d) * Math.min(0.55, Math.abs(d) * 0.08);
        mask[j] = Math.abs(d) > 24 ? 1 : 0;
        if (mask[j]) col[x] += (d < 0 ? 1 : 0.55) * (y < h * 0.2 ? 0.4 : 1);
      }
    }
    let best = 0,
      box = null;
    for (let x = 3; x < w - 3; x++) {
      if (body && Math.abs(screen(x) - body[0]) < height * 0.085) continue;
      let total =
        col[x] +
        0.8 * (col[x - 1] + col[x + 1]) +
        0.55 * (col[x - 2] + col[x + 2]);
      if (total < 10) continue;
      let foot = 0,
        top = h;
      for (let y = 0; y < h; y++) {
        if (mask[y * w + x] + mask[y * w + x - 1] + mask[y * w + x + 1] > 0) {
          foot = y;
          top = Math.min(top, y);
        }
      }
      if (y0 + 2 * foot < height * 0.41 || (foot - top) * 2 < height * 0.034)
        continue;
      if (previous != null)
        total *=
          1 + Math.max(0, 1 - (Math.abs(x - previous) * 2) / (height * 0.09));
      if (total > best) {
        best = total;
        box = [x, y0 + 2 * foot, y0 + 2 * top];
      }
    }
    previous = box?.[0];
    if (box) box[0] = screen(box[0]);
    return box;
  };
}
function courtReader(width, height, approach = 1) {
  const distantPlayer = farReader(width, height, approach);
  const w = Math.floor(width / 5),
    h = Math.floor(height / 5);
  const bg = new Float32Array(w * h),
    prev = new Uint8Array(width * height);
  let first = true,
    last;
  function read(data, at, warm = false) {
    const spots = [],
      counts = new Float32Array(w),
      mask = new Uint8Array(w * h);
    const horizon = Math.floor(h * 0.397);
    for (let y = Math.floor(h * 0.18); y < h; y++)
      for (let x = 0; x < w; x++) {
        const j = y * w + x,
          i = ((5 * y + 2) * width + 5 * x + 2) * 4;
        const v = (data[i] + 2 * data[i + 1] + data[i + 2]) * 0.25;
        const d = v - bg[j];
        bg[j] += first
          ? d
          : warm
            ? d * 0.45
            : Math.sign(d) * Math.min(0.75, Math.abs(d) * 0.12);

        if (Math.abs(d) > 36 && y >= horizon && y < h * 0.92) {
          // Newly uncovered court is also different from the background.
          // Prefer silhouettes to bright patches left behind on the surface.
          mask[j] = 1;
          counts[x] += d < 0 ? 1 : 0.42;
        }
      }
    const initial = first;
    first = false;
    if (warm) {
      distantPlayer(data, initial, warm, null);
      return;
    }
    // Find the largest vertically extended foreground cluster. Bias toward
    // the previous position but allow re-acquisition after leaving frame.
    const radius = Math.max(2, Math.round(h * 0.04));
    let best = 0,
      cx = 0;
    for (let x = radius; x < w - radius; x++) {
      let total = 0;
      for (let k = -radius; k <= radius; k++)
        total +=
          Math.max(0, counts[x + k] - 1) * (1 - Math.abs(k) / (radius + 1));
      if (last) total *= 1 + Math.max(0, 1 - Math.abs(last - x) / (h * 0.22));
      if (total > best) {
        best = total;
        cx = x;
      }
    }
    let low = 0,
      high = h,
      weight = 0,
      sum = 0;
    for (let y = horizon; y < h; y++) {
      let n = 0;
      for (
        let x = Math.max(0, cx - radius * 2);
        x <= Math.min(w - 1, cx + radius * 2);
        x++
      )
        if (mask[y * w + x]) {
          n++;
          weight++;
          sum += x;
        }
      if (n >= 2) {
        low = y;
        high = Math.min(high, y);
      }
    }
    const body =
      low >= h * 0.47 && low - high >= h * 0.065 && weight >= h * 0.2
        ? [Math.round((5 * sum) / weight), low * 5, high * 5]
        : null;
    last = body ? body[0] / 5 : null;
    // A tennis ball is a local peak in both brightness and yellow chroma.
    // Compare with a ring outside its expected diameter to reject paint.
    const ring = 6;
    for (
      let y = Math.max(ring, Math.floor(height * 0.1));
      y < height * 0.86;
      y++
    ) {
      for (let x = ring, j = y * width + x; x < width - ring; x++, j++) {
        const i = j * 4,
          g = data[i + 1],
          old = prev[j];
        prev[j] = g;
        if (
          g < 144 ||
          g - old < 15 ||
          data[i] < g - 48 ||
          data[i] > g + 21 ||
          g - data[i + 2] < 6
        )
          continue;
        if (
          g < data[i - 3] ||
          g <= data[i + 5] ||
          g < data[i - width * 4 + 1] ||
          g <= data[i + width * 4 + 1]
        )
          continue;
        let avg = 0,
          blue = 0,
          peak = 0;
        for (const offset of [-ring, ring, -width * ring, width * ring]) {
          peak = Math.max(peak, data[i + offset * 4 + 1]);
          avg += data[i + offset * 4 + 1];
          blue += data[i + offset * 4 + 2];
        }
        const light = g - avg / 4,
          color = light - data[i + 2] + blue / 4;
        const compact =
          g - peak > 45 && light > 65 && g - old > 65 && data[i + 2] < g - 10;
        if (
          !compact &&
          (g < 196 ||
            g - data[i + 2] < 30 ||
            light < 14 ||
            color < 4 ||
            light + color < 39)
        )
          continue;
        spots.push([x, y, Math.round(light + color + g - peak)]);
      }
    }
    const balls = [];
    for (const p of spots.sort((a, b) => b[2] - a[2])) {
      if (
        balls.every(
          (q) => Math.abs(p[0] - q[0]) > 6 || Math.abs(p[1] - q[1]) > 6,
        )
      )
        balls.push(p);
      if (balls.length === 12) break;
    }
    // Compare torso colours across groups of shots, never faces. Use a
    // robust median to keep the net and small areas of court out of samples.
    function shirt(box) {
      if (!box) return null;
      const [cx, foot, top] = box,
        size = foot - top;
      const rgb = [[], [], []];
      for (let y = Math.round(top + size * 0.23); y < top + size * 0.5; y += 2)
        for (
          let x = Math.max(0, cx - Math.round(size * 0.065));
          x <= Math.min(width - 1, cx + size * 0.065);
          x += 2
        )
          for (let c = 0; c < 3; c++)
            rgb[c].push(data[(y * width + x) * 4 + c]);
      return rgb.map((a) => a.sort((x, y) => x - y)[a.length >> 1]);
    }
    // A distant silhouette can be smaller than the foreground mask's
    // minimum height. Track it separately in the far baseline region.
    const distant = distantPlayer(data, initial, warm, body);
    return {
      at,
      body,
      balls,
      distant,
      kit: shirt(body),
      farKit: shirt(distant),
    };
  }
  return read;
}

async function collectCourtFrames(s, signal, checkpoint) {
  const m = s.match,
    total = Math.ceil(s.duration * courtFPS - 0.001);
  const frames = (m.courtFrames ||= []);
  function prepare(videoWidth, videoHeight) {
    const width = 960,
      height = Math.round((width * videoHeight) / videoWidth);
    if (!Number.isFinite(height) || height < 240 || height > 960)
      throw Error("unsupported view");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const read = courtReader(
      width,
      height,
      s.record.courtView === "left" ? 1 : -1,
    );
    m.frameHeight = height;
    const base = frames.length;
    const warm = [0, 2, 4, 6, 8];
    function* timestamps() {
      for (const offset of warm)
        yield Math.max(
          0,
          Math.min(s.duration - 0.04, base / courtFPS + offset),
        );
      for (let i = base; i < total; i++) yield i / courtFPS;
    }
    let n = 0;
    return {
      times: timestamps(),
      async receive(draw) {
        draw(ctx, width, height);
        const pixels = ctx.getImageData(0, 0, width, height).data;
        if (n++ < warm.length) return read(pixels, 0, true);
        frames.push(read(pixels, frames.length / courtFPS));
        m.cursor = Math.floor(frames.length / (courtFPS * matchStep));
        if (frames.length % courtFPS === 0) updateMatchProgress(s);
        if (frames.length % 360 === 0) await checkpoint(s);
      },
    };
  }
  if (s.file && typeof VideoDecoder !== "undefined") {
    try {
      const { decodeCourt } = await import("./court-decoder.js");
      await decodeCourt(s.file, signal, prepare);
      if (frames.length === total) return frames;
    } catch (err) {
      if (signal.aborted || err.name === "QuotaExceededError") throw err;
    }
  }
  await usingMatchDecoder(s, signal, async (v, seek) => {
    const { times, receive } = prepare(v.videoWidth, v.videoHeight);
    for (const at of times) {
      await seek(at);
      await receive((ctx, w, h) => ctx.drawImage(v, 0, 0, w, h));
    }
  });
  return frames;
}

// Follow a short arc in time order or in reverse. Missed samples are common
// during occlusion. Require the ball to travel independently of the torso.
function courtArc(frames, i, p, direction, vx, vy, perspective = false) {
  let x = p[0],
    y = p[1],
    count = 1,
    quality = p[2],
    span = 0,
    run = 0,
    away = 0;
  for (let n = 1; n <= 6; n++) {
    const dt = n - span;
    if (dt > 3) break;
    const cx = x + dt * vx,
      cy = y + dt * vy + 2 * dt * (dt - 1);
    let best,
      loss = Infinity;
    const f = frames[i + direction * n];
    if (!f) break;
    for (const b of f.balls) {
      // Fast shots shrink in perspective as they travel away. When frames
      // are missing, allow a slowing path as well as constant velocity.
      const slow =
        perspective && direction > 0 && Math.abs(vx) > 25
          ? 0.82 ** ((dt + 1) / 2)
          : 1;
      const dx = Math.min(
          Math.abs(b[0] - cx),
          Math.abs(b[0] - x - dt * vx * slow),
        ),
        dy = Math.abs(b[1] - cy);
      const error = Math.hypot(dx, dy);
      if (error > dt * (5 + Math.abs(vx) * 0.2) || error >= loss || b[2] < 85)
        continue;
      best = b;
      loss = error;
    }
    if (!best || ((best[0] - x) * vx < 0 && Math.abs(vx) > 4)) continue;
    vx = (best[0] - x) / dt;
    vy = (best[1] - y) / dt + 4;
    x = best[0];
    y = best[1];
    span = n;
    count++;
    quality += best[2];
    run = Math.max(run, Math.hypot(p[0] - x, p[1] - y));
    if (!f.body || Math.abs(f.body[0] - x) > 30 || f.body[1] - y > 125) away++;
  }
  return { count, quality: quality / count, span, run, away };
}

function courtContacts(frames, height, approach = 1) {
  const candidates = [];
  for (let i = 3; i < frames.length - 2; i++) {
    const { balls, at } = frames[i];
    const body = frames[i].body || frames[i - 1].body || frames[i - 2].body;
    if (!body) continue;
    const [px, py] = body;
    for (const p of balls) {
      const [x, y, q] = p;
      if (
        q < 100 ||
        Math.abs(x - px) > height * 0.24 ||
        py - y < 4 ||
        py - y > height * 0.3
      )
        continue;
      for (const b of frames[i - 1].balls) {
        const dx = x - b[0],
          dy = y - b[1];
        if (
          b[2] < 95 ||
          dx * approach < 5 ||
          Math.abs(dx) > 49 ||
          Math.abs(dy) > 30
        )
          continue;
        const incoming = courtArc(frames, i, p, -1, -dx, -dy);
        if (incoming.count < 3 || incoming.run < 15 || incoming.quality < 140)
          continue;
        for (let gap = 1; gap <= 3 && i + gap < frames.length - 1; gap++)
          for (const c of frames[i + gap].balls) {
            if (c[2] < 105) continue;
            for (const d of frames[i + gap + 1].balls) {
              const vx = d[0] - c[0],
                vy = d[1] - c[1];
              if (
                d[2] < 110 ||
                Math.hypot(vx, vy) < 10 ||
                Math.abs(vx) > 102 ||
                vy > 11 ||
                vy < -55
              )
                continue;
              if (
                dx * vx >= 0 &&
                !(vy < -13 && dy - vy > 14 && Math.abs(vx) < 11)
              )
                continue;
              const ax = dx - vx,
                ay = dy - vy,
                turn = Math.hypot(ax, ay);
              if (turn < 19) continue;
              // Intersect the two flight paths to recover contact between frames.
              const rx = c[0] - x - gap * vx,
                ry = c[1] - y - gap * vy;
              const dt = (rx * ax + ry * ay) / (turn * turn);
              if (
                dt < -0.4 ||
                dt > gap + 0.1 ||
                gap - dt > 3.15 ||
                dt * Math.abs(dx) > height * 0.15
              )
                continue;
              const error = Math.hypot(rx - ax * dt, ry - ay * dt);
              if (error > 10 + gap * 4) continue;
              let outgoing = courtArc(frames, i + gap, c, 1, vx, vy);
              if (outgoing.count < 5 && Math.abs(vx) > 25) {
                const alt = courtArc(frames, i + gap, c, 1, vx, vy, true);
                if (alt.count > outgoing.count) outgoing = alt;
              }
              if (
                gap - dt > 2.25 &&
                (incoming.count < 5 || outgoing.count < 5 || outgoing.run < 100)
              )
                continue;
              if (
                outgoing.count < 2 ||
                outgoing.run < 12 ||
                outgoing.quality < 145
              )
                continue;
              if (incoming.away + outgoing.away < 2) continue;
              const u = x + dt * dx,
                v = y + dt * dy;
              const [bx, by] =
                frames[i + Math.max(0, Math.round(dt))]?.body || body;
              if (
                Math.abs(u - bx) > height * 0.15 ||
                v > by - 8 ||
                v < by - height * 0.29
              )
                continue;
              const score =
                incoming.count +
                outgoing.count +
                Math.min(5, (incoming.quality + outgoing.quality) / 130) +
                Math.min(3, (incoming.run + outgoing.run) / 60) -
                error / 9 -
                gap * 0.35;
              // Stationary collection taps and bounces often go straight up.
              // Require a change of horizontal direction, or a moving player
              // reaching a low, short ball and lifting it back.
              const move = Math.abs((frames[i - 3].body?.[0] ?? px) - px);
              if (
                vx * approach > -8 &&
                !(move > height * 0.04 && vy < -13 && Math.abs(vx) < 10)
              )
                continue;
              if (incoming.run < 24 || outgoing.run < 24 || score < 12.5)
                continue;
              if (incoming.count + outgoing.count < 8 || py > height * 0.74)
                continue;
              if (outgoing.count < 3 && (vy < -35 || incoming.count < 5))
                continue;
              if (vy < -30 && Math.abs(vx) < 20) continue;
              // Bounces keep going past the player. Guard against stitching
              // different balls together across long occlusions.
              if (vx * approach >= 0 && dy > 16) continue;
              if (outgoing.count === 2 && Math.abs(vy) < 7) continue;
              // A few nearly flat samples across the torso can belong
              // to an adjacent court. Reject short vertical pickups too.
              if (outgoing.count <= 3 && Math.abs(vy) < 7 && Math.abs(vx) > 65)
                continue;
              if (
                Math.abs(vx) < 6 &&
                outgoing.run < height * 0.11 &&
                Math.abs(vy) < 22
              )
                continue;
              candidates.push({ at: at + dt / courtFPS, side: u - bx, score });
            }
          }
      }
    }
  }
  // When the bounce obscures contact, look for a strong departure
  // and a ball on the approach side before the bounce. A fast flight on a
  // neighbouring court alone is insufficient.
  for (let i = 6; i < frames.length - 5; i++) {
    const { at, balls, body } = frames[i];
    if (!body || candidates.some((c) => Math.abs(c.at - at) < 1.3)) continue;
    const [x, y] = body;
    if (y < height * 0.5 || y > height * 0.7) continue;
    for (const p of balls) {
      if (
        p[2] < 165 ||
        Math.abs(x - p[0]) > height * 0.135 ||
        p[1] > y - 24 ||
        p[1] < y - height * 0.21
      )
        continue;
      for (const b of frames[i + 1].balls) {
        const vx = b[0] - p[0],
          vy = b[1] - p[1];
        if (
          b[2] < 160 ||
          vx * approach > -32 ||
          vx * approach < -85 ||
          vy > -6 ||
          vy < -36
        )
          continue;
        const arc = courtArc(frames, i, p, 1, vx, vy, true);
        if (arc.count < 5 || arc.quality < 285 || arc.run < 140) continue;
        // Require a separate incoming path with a low ball and no
        // continuation of the departure in the previous frame.
        if (
          frames[i - 1].balls.some(
            (q) => Math.hypot(q[0] - p[0] + vx, q[1] - p[1] + vy) < 22,
          )
        )
          continue;
        const low = frames[i - 2].balls.find(
          (q) =>
            q[2] > 145 &&
            q[1] > p[1] + 15 &&
            Math.abs(q[0] - x) < height * 0.115 &&
            q[1] < y + 4 &&
            frames[i - 3].balls.some(
              (r) =>
                (q[0] - r[0]) * approach > 6 &&
                (q[0] - r[0]) * approach < 55 &&
                Math.abs(q[1] - r[1]) < 36 &&
                r[2] > 130,
            ),
        );
        if (!low) continue;
        candidates.push({
          at: at - 0.5 / courtFPS,
          side: p[0] - vx * 0.5 - x,
          score: arc.count,
        });
      }
    }
  }
  const hits = [];
  for (const c of candidates.sort((a, b) => b.score - a.score))
    if (!hits.some((h) => Math.abs(h.at - c.at) < 1.25)) hits.push(c);
  return hits.sort((a, b) => a.at - b.at);
}

// A falling toss high over a relatively stationary server, followed by
// a fast descending flight away from that player. No landing is assumed.
function courtServes(frames, height, approach) {
  const serves = [];
  for (let i = 15; i < frames.length - 4; i++) {
    const { body, balls, at } = frames[i];
    if (!body || at - (serves.at(-1)?.at ?? -Infinity) < 2.5) continue;
    const [x, y] = body;
    const still = frames[i - 9].body;
    if (!still || Math.abs(still[0] - x) > height * 0.075) continue;
    let toss = false;
    for (let j = i - 15; j <= i; j++) {
      const high = frames[j].balls.some(
        (p) =>
          Math.abs(p[0] - x) < height * 0.08 &&
          p[1] < still[1] - height * 0.244 &&
          p[2] > 100,
      );
      if (high) {
        toss = true;
        break;
      }
    }
    if (!toss) continue;
    let found = false;
    for (const p of balls) {
      const offset = approach * (x - p[0]);
      if (
        offset < 0 ||
        offset > height * 0.35 ||
        p[1] > y - height * 0.17 ||
        p[2] < 150
      )
        continue;
      for (const b of frames[i + 1].balls) {
        const vx = b[0] - p[0],
          vy = b[1] - p[1];
        if (vx * approach > -29 || vx * approach < -115 || vy < 5 || vy > 46)
          continue;
        const arc = courtArc(frames, i, p, 1, vx, vy, true);
        if (arc.count >= 3 && arc.quality > 215 && arc.run > 65) found = true;
      }
    }
    if (found) serves.push({ at: at - 1 / courtFPS, x });
  }
  return serves;
}

// A fixed rear-corner view foreshortens the reach across the body. Keep
// borderline contacts unclassified and let the reviewer set the racket hand.
function courtClips(hits, serves, height, approach, duration) {
  function clip(kind, t, start, end) {
    return {
      kind,
      court: true,
      at: Math.floor(t),
      moment: t,
      id: "court-" + kind + "-" + Math.round(t * 100),
      start: Math.max(0, start),
      end: Math.min(duration, end),
    };
  }
  const shots = hits.map(({ at, side }) => {
    const lateral = side / height + approach * 0.04;
    const uncertain = side == null || Math.abs(lateral) < 0.015;
    return {
      ...clip("shot", at, at - 1.8, at + 2.4),
      strokeCall: {
        at,
        right: uncertain ? "unknown" : lateral > 0 ? "forehand" : "backhand",
        left: uncertain ? "unknown" : lateral > 0 ? "backhand" : "forehand",
      },
    };
  });
  const attempts = serves
    .filter((a) => !hits.some((h) => Math.abs(h.at - a.at) < 1.2))
    .map(({ at }) => clip("serve", at, at - 1.8, at + 2.5));
  return [...shots, ...attempts];
}

async function analyzeCourt(s, signal) {
  const m = s.match;
  const frames = await collectCourtFrames(s, signal, saveMatchScan);
  if (signal.aborted) throw Error("paused");
  const direction = s.record.courtView === "left" ? 1 : -1;
  m.items = courtPassages(frames, m.frameHeight, direction, s.duration);
  for (const old of m.reviewed || [])
    if (!m.items.some((x) => x.id === old.id))
      m.items.push({ ...old, legacy: true });
  m.jobs = [];
  m.checked = 0;
  m.finished = true;
  m.paused = false;
  delete m.courtFrames;
}

function courtMatches(item, filter, s) {
  if (filter === "ending" ? !item.finish : item.kind !== filter) return false;
  if (!s.courtFilter || item.kind === "rally") return true;
  if (["near", "far"].includes(s.courtFilter))
    return item.endOfCourt === s.courtFilter;
  return courtOwner(item, s.record) === s.courtFilter;
}
function courtName(item, record) {
  if (!item.endOfCourt) return "";
  const end =
    item.endOfCourt === "far" ? txt("奥", "Far") : txt("手前", "Near");
  const owner = courtOwner(item, record);
  return (
    end +
    " · " +
    (owner === "player"
      ? txt("自分の候補", "Likely me")
      : owner === "opponent"
        ? txt("相手の候補", "Likely opponent")
        : txt("選手を確認", "Check player"))
  );
}
function finishText(item) {
  if (!item.finish) return "";
  const reasons = {
    fault: txt(
      "同じ位置から２回サーブし、リターンが見えません。両方の着地点を確認してください。",
      "Two serves from the same position with no return detected. Check both landings and any let.",
    ),
    winner: item.passing
      ? txt(
          "相手を通過する軌道です。インか、返球がなかったか確認してください。",
          "The ball appears to pass the receiver. Check it landed in and was not returned.",
        )
      : txt(
          "相手が大きく移動した後、返球を検出できませんでした。インか確認してください。",
          "The receiver covered ground and no reply was detected. Check the bounce and any racket touch.",
        ),
    forced: txt(
      "移動しながらの打球でラリーが途切れました。ミスか、相手に追い込まれたか確認してください。",
      "The hitter was on the run. Check whether the ball missed and pressure caused the miss.",
    ),
    error: txt(
      "両選手の移動が小さい場面で途切れました。ミスか、プレッシャーがあったか確認してください。",
      "Little movement before play stopped. Check for a miss and whether the hitter was under pressure.",
    ),
    review: txt(
      "着地点や返球を確認して結果を選んでください。",
      "Check the bounce and return. The result is unclear.",
    ),
  };
  const label =
    item.finish === "review"
      ? txt("結果未判定", "No call")
      : txt("候補", "Possible") + " · " + tagNames()[item.finish];
  return (
    '<p class="tone"><strong>' +
    label +
    "</strong><br>" +
    reasons[item.finish] +
    "</p>"
  );
}
function courtSummary(items, s) {
  const rec = s.record;
  const contacts = items.filter((i) => i.endOfCourt);
  const choices = [
    ["", txt("未選択", "Not selected")],
    ["near", txt("手前", "Near camera")],
    ["far", txt("奥", "Far end")],
  ];
  const filters = [
    ["", txt("全員", "Everyone")],
    ["near", txt("手前", "Near camera")],
    ["far", txt("奥", "Far end")],
  ];
  if (rec.startEnd || rec.courtChanges?.length)
    filters.splice(
      1,
      0,
      ["player", txt("自分の候補", "Likely me")],
      ["opponent", txt("相手の候補", "Likely opponent")],
    );
  const shown = contacts.filter((item) => courtMatches(item, item.kind, s));
  const counts = { forehand: 0, backhand: 0, serve: 0, unknown: 0 };
  for (const item of shown)
    counts[
      item.kind === "serve" ? "serve" : inferredStroke(item, rec.racketHand)
    ]++;
  const names = { ...strokeNames(), serve: txt("サーブ", "Serves") };
  const first = contacts[0];
  if (!first) return "";
  const changes = rec.courtChanges || [];
  const unknown = contacts.filter((item) => !courtOwner(item, rec)).length;
  const switches = [];
  let prior = false;
  for (const item of contacts) {
    if (item.swapped == null || item.swapped === prior) continue;
    switches.push(time(item.moment));
    prior = item.swapped;
  }
  return (
    '<label class="field">' +
    txt("最初の打球時の自分の位置", "My end at the first contact") +
    " · " +
    time(first.moment) +
    '<select id="court-start">' +
    options(choices, rec.startEnd || "") +
    "</select></label>" +
    meta(
      txt(
        "ウェアの色で交代を推定。選手が不明なときは確認してください。",
        "Shirt colours help track changes of end. Check the player before saving.",
      ),
    ) +
    (rec.startEnd
      ? meta(
          txt("選手未判定", "Player unclear") +
            " · " +
            unknown +
            (switches.length
              ? " · " +
                txt("交代候補", "Possible changes") +
                " " +
                switches.join(", ")
              : ""),
        )
      : "") +
    "<details><summary>" +
    txt("位置を修正", "Correct a change of ends") +
    "</summary>" +
    meta(
      txt(
        "動画を移動し、ここから次の修正まで自分の位置を指定。確定済みの記録は変わりません。",
        "Seek the video, then set your end from here until the next correction. Saved tags stay unchanged.",
      ),
    ) +
    '<div class="actions">' +
    choices
      .slice(1)
      .map(([k, n]) => studioButton(n, "matchend", k))
      .join("") +
    "</div>" +
    changes
      .map(
        (c) =>
          '<div class="listrow">' +
          time(c.at) +
          " · " +
          choices.find((x) => x[0] === c.end)[1] +
          studioButton(
            txt("削除", "Remove"),
            "matchclear",
            c.at,
            "link minor",
          ) +
          "</div>",
      )
      .join("") +
    "</details>" +
    '<label class="field">' +
    txt("打球と結果を絞り込む", "Filter contacts and endings") +
    '<select id="court-filter">' +
    options(filters, s.courtFilter || "") +
    "</select></label>" +
    meta(
      txt("推定", "Estimates") +
        " · " +
        Object.entries(counts)
          .map(([k, n]) => names[k] + " " + n)
          .join(" · "),
    )
  );
}

// Trace rising departures through a short bounce or an occlusion. Work in
// court coordinates so the same bounds apply from either rear corner.
function flightTracks(frames, height, approach) {
  const tracks = [];
  const across = (x) => (approach === 1 ? x : 960 - x);
  for (let i = 4; i < frames.length - 4; i++) {
    const frame = frames[i];
    for (const p of frame.balls) {
      if (p[2] < 150 || p[1] < height * 0.24 || p[1] > height * 0.73) continue;
      for (const b of frames[i + 1].balls) {
        const vx = (b[0] - p[0]) * approach,
          vy = b[1] - p[1];
        if (b[2] < 150 || Math.abs(vx) > 104 || vy > 24 || vy < -60) continue;
        const far =
          vx > 2 && across(p[0]) < 410 && p[1] < height * 0.48 && vy > -25;
        const near =
          frame.body &&
          Math.abs(frame.body[0] - p[0]) < height * 0.22 &&
          frame.body[1] > height * 0.47 &&
          frame.body[1] < height * 0.74 &&
          p[1] > frame.body[1] - height * 0.33 &&
          p[1] < frame.body[1] - 6 &&
          ((vx < -4 && vy < 2) || (Math.abs(vx) < 15 && vy < -20));
        if (!near && !far) continue;
        let last = p,
          dx = vx,
          dy = vy,
          quality = p[2],
          count = 1;
        for (let j = 1; j <= 8 && i + j < frames.length; j++) {
          let best,
            loss = Infinity;
          for (const q of frames[i + j].balls) {
            if (q[2] < 140) continue;
            const u = (q[0] - last[0]) * approach,
              v = q[1] - last[1];
            if (u * dx < 0 && Math.abs(dx) > 3) continue;
            const err = Math.hypot(u - dx, v - dy - 3);
            if (err < loss && err < (far ? 5 : 7) + Math.hypot(dx, dy) * 0.39) {
              best = q;
              loss = err;
            }
          }
          if (!best) break;
          dx = (best[0] - last[0]) * approach;
          dy = best[1] - last[1];
          last = best;
          quality += best[2];
          count++;
        }
        const run = Math.hypot(last[0] - p[0], last[1] - p[1]);
        if (
          count < 5 ||
          (run < 42 &&
            !(near && run > 20 && count >= 7 && quality / count > 265)) ||
          quality / count < 225
        )
          continue;
        if (
          frames[i - 1].balls.some(
            (q) =>
              q[2] > 135 &&
              Math.hypot((p[0] - q[0]) * approach - vx, p[1] - q[1] - vy + 3) <
                5 + Math.hypot(vx, vy) * 0.28,
          )
        )
          continue;
        tracks.push({
          i,
          at: frame.at,
          p,
          vx,
          vy,
          far,
          near,
          run: Math.round(run),
          count,
          q: Math.round(quality / count),
        });
      }
    }
  }
  return tracks;
}

// Independent departure evidence can rescue a stroke where the bounce
// breaks the path. Reject tosses and feeds without an incoming ball.
function recoverContacts(frames, height, approach, hits, serves, tracks) {
  const found = hits.slice();
  for (const t of tracks) {
    if (
      !t.near ||
      t.count < 6 ||
      t.q < 265 ||
      t.vy >= -4 ||
      found.some((h) => Math.abs(h.at - t.at) < 1.25) ||
      serves.some((s) => Math.abs(s.at - t.at) < 1.3)
    )
      continue;
    const { i, p, vx, vy } = t;
    const body = frames[i].body;
    const running =
      (frames[i - 4].body?.[0] - body[0]) * approach > height * 0.04;
    let incoming;
    for (let j = i - 1; j >= Math.max(2, i - 5); j--) {
      for (const q of frames[j].balls) {
        if (
          q[2] < 160 ||
          Math.abs(p[0] - q[0]) > height * 0.2 ||
          Math.abs(p[1] - q[1]) > height * 0.18
        )
          continue;
        for (const r of frames[j - 1].balls) {
          const dx = (q[0] - r[0]) * approach;
          if (dx < (running ? 0 : 5) || dx > 55 || r[2] < 165) continue;
          const prev = frames[j - 2].balls.find(
            (a) =>
              a[2] > 145 &&
              Math.abs((r[0] - a[0]) * approach - dx) < 9 &&
              Math.abs(r[1] - a[1]) < 55 &&
              (r[0] - a[0]) * approach >= (running ? 0 : 3),
          );
          if (!prev) continue;
          const gap = i - j;
          const delta = (p[0] - q[0]) * approach;
          const dt = Math.max(0, Math.min(gap, (dx * gap - delta) / (dx - vx)));
          const x = p[0] - approach * vx * dt;
          if (
            Math.abs(x - body[0]) > height * 0.18 ||
            delta > dx * gap + 24 ||
            delta < vx * gap - 24
          )
            continue;
          const cost = gap + Math.abs(delta - (gap - dt) * dx - dt * vx) / 10;
          if (!incoming || cost < incoming.cost)
            incoming = { at: t.at - dt / courtFPS, side: x - body[0], cost };
        }
      }
    }
    if (incoming) found.push(incoming);
    else if (
      found.some((h) => t.at - h.at > 1.4 && t.at - h.at < 4.5) &&
      t.q > 310 &&
      t.count >= 7 &&
      t.run > 55 &&
      p[1] < body[1] - height * 0.08 &&
      (vx < -32 || (running && vx < -10)) &&
      Math.abs(p[0] - body[0]) < height * 0.1
    ) {
      // The incoming path can disappear entirely against the fence.
      // Only bridge it during active play. Extrapolate one sample back.
      found.push({
        at: t.at - 1 / courtFPS,
        side: p[0] - vx * approach - body[0],
      });
    }
  }
  return found.sort((a, b) => a.at - b.at);
}

// The distant toss is much slower in screen space. Fit a short rising
// and falling arc above a stationary player, allowing gaps against fencing.
function distantTosses(frames, height) {
  const serves = [];
  for (let i = 9; i < frames.length - 7; i++) {
    const { at, balls, distant } = frames[i];
    if (!distant || at - (serves.at(-1)?.at ?? -Infinity) < 2.5) continue;
    const [x, y] = distant;
    for (const p of balls) {
      if (
        Math.abs(x - p[0]) > height * 0.045 ||
        y - p[1] < height * 0.104 ||
        y - p[1] > height * 0.215 ||
        p[2] < 150
      )
        continue;
      let count = 0,
        rising = false,
        falling = false;
      for (let j = -7; j <= 6; j++) {
        const f = frames[i + j];
        if (!f.distant || Math.abs(f.distant[0] - x) > height * 0.036) continue;
        const q = f.balls.find(
          (b) =>
            b[2] > 120 &&
            Math.abs(b[0] - p[0]) < 4 + Math.abs(j) * 1.8 &&
            Math.abs(b[1] - p[1] - 0.77 * j * j) < 3 + Math.abs(j) * 1.4,
        );
        if (!q) continue;
        count++;
        if (j <= -3 && q[1] > p[1] + 6) rising = true;
        if (j >= 3 && q[1] > p[1] + 5) falling = true;
      }
      if (count >= 6 && rising && falling) {
        serves.push({ at: at + 0.48, x });
        break;
      }
    }
  }
  return serves;
}

// At the distant baseline a single sample can span the width of the
// hitter. Prefer an observed reversal next to the racket over a late
// departure on the opposite side of a moving player.
function distantSide(frames, i, p, x, vx, height, approach) {
  const side = x - p[0];
  const previous = frames[i - 1]?.distant?.[0];
  if (previous == null || Math.abs(side) > height * 0.037 || vx < 12)
    return side;
  const before = frames[i - 1].balls.find(
    (b) =>
      b[2] > 145 &&
      (p[0] - b[0]) * approach > 4 &&
      (p[0] - b[0]) * approach < vx * 1.35 &&
      Math.abs(p[1] - b[1]) < 18 &&
      Math.abs(previous - b[0]) < height * 0.065,
  );
  if (
    before &&
    frames[i - 2]?.balls.some(
      (b) =>
        b[2] > 145 &&
        (b[0] - before[0]) * approach > 2 &&
        (b[0] - before[0]) * approach < 24 &&
        Math.abs(b[1] - before[1]) < 16,
    )
  )
    return previous - before[0];
  // If the player is moving into the ball, back-project one sample only
  // when the player's motion is consistent across consecutive frames.
  const mid = frames[i - 2]?.distant?.[0];
  const lead = frames[i - 3]?.distant?.[0];
  const earlier =
    Math.abs(lead - mid) < height * 0.035 && (lead - mid) * approach >= 0
      ? lead
      : mid;
  if (
    (earlier - x) * approach > height * 0.012 &&
    (previous - x) * approach >= 0 &&
    (earlier - x) * approach < height * 0.055
  )
    return previous - p[0] + approach * vx;
  return side;
}

function distantReturns(frames, height, approach, tracks, near, tosses) {
  const hits = [];
  for (const t of tracks) {
    if (
      !t.far ||
      tosses.some((a) => Math.abs(a.at - t.at) < 1.3) ||
      hits.some((a) => Math.abs(a.at - t.at) < 1.1)
    )
      continue;
    // Only use an observed departing flight in the context of play on
    // this court. A time gap alone cannot locate or classify a return.
    const before = near.findLast(
      (a) => a.at < t.at - 0.45 && a.at > t.at - 3.1,
    );
    const after = near.find((a) => a.at > t.at + 0.42 && a.at < t.at + 2.65);
    if (!before || (!after && (before.serve || t.count < 7))) continue;
    let i = t.i,
      p = t.p,
      velocity = t.vx;
    for (let j = 1; j <= 6; j++) {
      const f = frames[t.i - j];
      if (!f) break;
      const gap = i - t.i + j;
      const prev = f.balls
        .filter(
          (q) =>
            q[2] > 145 &&
            Math.abs(p[1] - q[1]) < gap * 20 &&
            (p[0] - q[0]) * approach >= -2 &&
            Math.abs((p[0] - q[0]) * approach - gap * velocity) <
              gap * (6 + velocity * 0.48),
        )
        .sort(
          (a, b) =>
            Math.abs(p[0] - a[0] - gap * velocity * approach) -
            Math.abs(p[0] - b[0] - gap * velocity * approach),
        )[0];
      if (!prev) {
        if (gap >= 3) break;
        continue;
      }
      velocity = Math.max(2, ((p[0] - prev[0]) * approach) / gap);
      p = prev;
      i = t.i - j;
    }
    const body = frames[i].distant || frames[i - 1]?.distant;
    if (!body) continue;
    const [x, y] = body;
    const offset = (p[0] - x) * approach;
    if (
      offset < -height * 0.09 ||
      offset > height * 0.18 ||
      p[1] > y + 10 ||
      p[1] < y - height * 0.19
    )
      continue;
    // Back-project only as far as supported by the observed track. A late
    // first sample or overhead is useful for playback but not for handedness.
    const late = offset > height * 0.065;
    const steps = late ? Math.min(5, offset / velocity) : 0;
    const at = (i - steps) / courtFPS;
    if (
      at - before.at < 0.48 ||
      (!after && t.vx < 13 && offset > height * 0.035)
    )
      continue;
    const earlier = frames[i - 3]?.distant?.[0];
    const moving = Math.abs(earlier - x) > height * 0.036;
    const side =
      late ||
      y - p[1] > height * 0.109 ||
      (moving && Math.abs(offset) < height * 0.03)
        ? null
        : distantSide(frames, i, p, x, t.vx, height, approach);
    hits.push({ at, side });
  }
  return hits;
}

// Separate "which end hit the ball" from "who is playing at that end".
// Compare both shirt colours over a passage, with no facial recognition.
function passageKit(frames, start, end, key) {
  const samples = [];
  for (
    let i = Math.max(0, Math.round((start - 2) * courtFPS));
    i <= Math.min(frames.length - 1, (end + 2) * courtFPS);
    i++
  ) {
    if (frames[i][key]) samples.push(frames[i][key]);
  }
  if (samples.length < 8) return null;
  return [0, 1, 2].map(
    (k) => samples.map((x) => x[k]).sort((a, b) => a - b)[samples.length >> 1],
  );
}
function compareEnds(anchor, pair) {
  if (!anchor || !anchor.every(Boolean) || !pair.every(Boolean)) return null;
  const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  if (distance(...anchor) < 29 || distance(...pair) < 22) return null;
  const same = distance(anchor[0], pair[0]) + distance(anchor[1], pair[1]);
  const swap = distance(anchor[0], pair[1]) + distance(anchor[1], pair[0]);
  if (Math.abs(same - swap) < 32 || Math.min(same, swap) > 85) return null;
  return swap < same;
}
function courtOwner(item, record) {
  if (!item.endOfCourt) return "";
  const override = (record.courtChanges || []).findLast(
    (c) => c.at <= item.moment,
  );
  let end = override?.end;
  if (!end) {
    if (!record.startEnd || item.swapped == null) return "";
    end = item.swapped
      ? record.startEnd === "near"
        ? "far"
        : "near"
      : record.startEnd;
  }
  return item.endOfCourt === end ? "player" : "opponent";
}
function motionRange(frames, at, key, start, end, height) {
  const xs = [];
  for (
    let i = Math.max(0, Math.round((at + start) * courtFPS));
    i <= Math.min(frames.length - 1, (at + end) * courtFPS);
    i++
  ) {
    const box = frames[i][key];
    if (box) xs.push(box[0]);
  }
  if (
    xs.length < 5 ||
    xs.some((x, i) => i && Math.abs(x - xs[i - 1]) > height * 0.12)
  )
    return null;
  return (Math.max(...xs) - Math.min(...xs)) / height;
}
// These are review prompts, never automatic points. A miss under pressure
// and a clean winner can look identical if contact is occluded.
function checkFinish(group, frames, height, duration, approach) {
  const last = group.at(-1);
  if (last.kind !== "shot" || duration - last.moment < 3) return;
  const near = last.endOfCourt === "near";
  const run = motionRange(
    frames,
    last.moment,
    near ? "body" : "distant",
    -0.75,
    0.15,
    height,
  );
  const chase = motionRange(
    frames,
    last.moment,
    near ? "distant" : "body",
    0,
    1.65,
    height,
  );
  last.finish = "review";
  last.start = Math.max(0, last.moment - 3.5);
  last.end = Math.min(duration, last.moment + 4.5);
  if (!near && crossesReceiver(frames, last.moment, height, approach)) {
    last.finish = "winner";
    last.passing = true;
    return;
  }
  if (chase == null || run == null) return;
  if (
    chase > (near ? 0.13 : 0.24) &&
    !(!near && motionRange(frames, last.moment, "body", -1, 0, height) > 0.08)
  )
    last.finish = "winner";
  else if (chase < (near ? 0.07 : 0.115) && group.length >= 3) {
    if (run > (near ? 0.15 : 0.08)) last.finish = "forced";
    else if (run < (near ? 0.065 : 0.035)) last.finish = "error";
  }
}
function courtPassages(frames, height, approach, duration) {
  const tracks = flightTracks(frames, height, approach);
  const serves = courtServes(frames, height, approach);
  const hits = recoverContacts(
    frames,
    height,
    approach,
    courtContacts(frames, height, approach),
    serves,
    tracks,
  );
  const near = hits
    .concat(serves.map((s) => ({ ...s, serve: true })))
    .sort((a, b) => a.at - b.at);
  const tosses = distantTosses(frames, height);
  const far = distantReturns(frames, height, approach, tracks, near, tosses);
  passingFlights(frames, height, approach, near, far, tosses);
  const contacts = courtClips(hits, serves, height, approach, duration).map(
    (a) => ({ ...a, endOfCourt: "near" }),
  );
  for (const item of courtClips(far, tosses, height, 0, duration)) {
    item.id = "far-" + item.id;
    item.endOfCourt = "far";
    contacts.push(item);
  }
  return rankCourtRallies(contacts, frames, height, approach, duration);
}

function rankCourtRallies(contacts, frames, height, approach, duration) {
  contacts.sort((a, b) => a.moment - b.moment);
  const groups = [];
  for (const item of contacts) {
    const group = groups.at(-1);
    if (
      !group ||
      item.kind === "serve" ||
      item.moment - group.at(-1).moment > 4.8
    )
      groups.push([item]);
    else group.push(item);
  }
  const rallies = [];
  let anchor;
  for (const [index, g] of groups.entries()) {
    const first = g[0],
      last = g.at(-1);
    const kit = ["kit", "farKit"].map((k) =>
      passageKit(frames, first.moment, last.moment, k),
    );
    if (!index) anchor = kit;
    const swapped = index ? compareEnds(anchor, kit) : false;
    for (const item of g) item.swapped = swapped;
    if (g.length === 1) {
      const prev = groups[index - 1];
      if (
        first.kind === "serve" &&
        prev?.length === 1 &&
        prev[0].kind === "serve" &&
        prev[0].endOfCourt === first.endOfCourt &&
        first.moment - prev[0].moment < 14 &&
        first.moment - prev[0].moment > 3 &&
        duration - first.moment >= 3
      ) {
        const key = first.endOfCourt === "near" ? "body" : "distant";
        const x = (t) => frames[Math.round(t * courtFPS)]?.[key]?.[0];
        if (
          Math.abs(x(first.moment) - x(prev[0].moment)) <
          height * (key === "body" ? 0.14 : 0.055)
        ) {
          first.finish = "fault";
          first.start = prev[0].start;
          first.end = Math.min(duration, first.moment + 4);
        }
      }
      continue;
    }
    checkFinish(g, frames, height, duration, approach);
    // Include the toss, incoming return and time to see the landing. Stop
    // before the next detected serve, even in a rapid second-serve routine.
    const start = Math.max(
      0,
      first.moment - (first.kind === "serve" ? 2.3 : 4.4),
      (groups[index - 1]?.at(-1)?.moment ?? -1) + 0.5,
    );
    const end = Math.min(
      duration,
      last.moment + 4.6,
      (groups[index + 1]?.[0].moment ?? Infinity) - 0.7,
    );
    rallies.push({
      kind: "rally",
      court: true,
      at: first.at,
      moment: first.moment,
      id: "court-rally-" + Math.round(first.moment * 100),
      start,
      end,
      contacts: g.length,
      startsWithServe: first.kind === "serve",
      both: true,
      swapped,
    });
  }
  rallies.sort(
    (a, b) => b.contacts - a.contacts || b.end - b.start - (a.end - a.start),
  );
  rallies.forEach((r, i) => (r.rank = i + 1));
  return [...rallies, ...contacts];
}
// The far player's contact may be hidden by the fence. Require a track
// beginning at the silhouette followed by at least four advancing samples.
// A brief occlusion at the near player is allowed on a passing shot.
function passingFlights(frames, height, approach, near, far, tosses) {
  for (const shot of near) {
    if (
      shot.serve ||
      near.some((b) => b.at > shot.at && b.at - shot.at < 3.25) ||
      far.some((b) => b.at > shot.at && b.at - shot.at < 3.25)
    )
      continue;
    const start = Math.ceil((shot.at + 0.65) * courtFPS);
    find: for (
      let i = start;
      i < Math.min(start + 24, frames.length - 9);
      i++
    ) {
      const body = frames[i].distant;
      if (!body || tosses.some((b) => Math.abs(b.at - frames[i].at) < 1.5))
        continue;
      for (const p of frames[i].balls) {
        if (
          Math.abs(p[0] - body[0]) > height * 0.055 ||
          body[1] - p[1] < 6 ||
          body[1] - p[1] > height * 0.11 ||
          p[2] < 175
        )
          continue;
        for (const b of frames[i + 1].balls) {
          const vx = (b[0] - p[0]) * approach,
            vy = b[1] - p[1];
          if (vx < 13 || vx > 44 || vy > 8 || vy < -20 || b[2] < 175) continue;
          let last = p,
            n = 0,
            count = 1,
            passed = false,
            close = false;
          for (let j = 1; j <= 12 && i + j < frames.length; j++) {
            const f = frames[i + j],
              gap = j - n;
            if (gap > 3) break;
            const q = f.balls.find(
              (q) =>
                q[2] >= 145 &&
                (q[0] - last[0]) * approach >= vx * 0.62 * gap &&
                (q[0] - last[0]) * approach < vx * gap * 2.2 &&
                Math.abs(q[1] - last[1]) < gap * 26,
            );
            if (!q) continue;
            if (
              f.body &&
              Math.abs(f.body[0] - q[0]) < height * 0.1 &&
              q[1] > f.body[1] - height * 0.18
            )
              close = true;
            if (close && f.body && (q[0] - f.body[0]) * approach > height * 0.1)
              passed = true;
            n = j;
            count++;
            last = q;
          }
          if (passed && count >= 6) {
            far.push({
              at: frames[i].at,
              side: distantSide(frames, i, p, body[0], vx, height, approach),
            });
            break find;
          }
        }
      }
    }
  }
}

function crossesReceiver(frames, at, height, approach) {
  const start = Math.round(at * courtFPS);
  for (let i = start + 4; i < Math.min(start + 24, frames.length - 4); i++) {
    const body = frames[i].body || frames[i - 1]?.body || frames[i - 2]?.body;
    if (!body) continue;
    for (const p of frames[i].balls) {
      if (
        p[2] < 180 ||
        Math.abs(p[0] - body[0]) > height * 0.16 ||
        Math.abs(p[1] - body[1]) > height * 0.17
      )
        continue;
      for (const q of frames[i + 1].balls) {
        const vx = (q[0] - p[0]) * approach;
        if (vx < 15 || vx > 65 || Math.abs(q[1] - p[1]) > 30) continue;
        if (
          [2, 3].every((j) =>
            frames[i + j].balls.some(
              (b) =>
                b[2] > 155 &&
                Math.abs((b[0] - p[0]) * approach - j * vx) < j * 15 &&
                Math.abs(b[1] - p[1]) < 55,
            ),
          ) &&
          (p[0] - body[0]) * approach + vx * 3 > height * 0.14
        )
          return true;
      }
    }
  }
  return false;
}
