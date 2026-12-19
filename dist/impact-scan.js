"use strict";

// High-pass the recording twice. A racket strike usually has both a body
// and a short bright attack. Wind and footfalls are mostly low frequency.
function impactHighPass(rate, frequency) {
  const k = Math.tan(Math.PI * frequency / rate);
  const gain = 1 / (1 + Math.SQRT2 * k + k * k);
  const a = 2 * (k * k - 1) * gain;
  const b = (1 - Math.SQRT2 * k + k * k) * gain;
  let z1 = 0, z2 = 0;
  return x => {
    const y = x * gain + z1;
    z1 = z2 - 2 * gain * x - a * y;
    z2 = gain * x - b * y;
    return y;
  };
}

function impactMeter() {
  // 5 ms bins, a 15 ms RMS window, about 200 ms of preceding context.
  // The ring stores only energy, never speech or a copy of the soundtrack.
  const energy = new Float64Array(128), bright = new Float64Array(128);
  const peaks = [];
  let rate, body, treble, expected, n, count, total, high;
  function bin(at) {
    energy[n & 127] = total / count;
    bright[n & 127] = high / count;
    n++;
    count = total = high = 0;
    if (n < 51) return;
    const rms = (values, i) => Math.sqrt((values[i & 127] +
      values[(i - 1) & 127] + values[(i - 2) & 127]) / 3);
    const base = rms(energy, n - 1);
    const top = rms(bright, n - 1);
    if (base < 0.002 || top < 0.0004) return;
    let before = 0;
    for (let j = 7; j <= 46; j++) before += Math.min(energy[(n - j) & 127], base * base);
    const rise = base / Math.sqrt(before / 40 + 1e-8);
    if (rise < 2.2) return;
    const t = +(at - 0.0075).toFixed(3);
    if (t < 0) return;
    const prev = peaks.at(-1);
    const power = Math.sqrt(base * top);
    if (prev && t - prev.at < 0.24) {
      if (power <= prev.power) return;
      peaks.pop();
    }
    peaks.push({at:t, power, rise, base, top});
  }
  function push(pcm, hz, at) {
    if (hz < 8000) throw Error("sample rate");
    if (rate !== hz || Math.abs(at - expected) > 0.01) {
      rate = hz;
      body = impactHighPass(rate, 180);
      treble = impactHighPass(rate, 1700);
      n = total = high = count = 0;
    }
    const length = Math.round(rate * 0.005);
    for (let i = 0; i < pcm.length; i++) {
      const x = body(pcm[i]), y = treble(pcm[i]);
      total += x * x;
      high += y * y;
      if (++count === length) bin(at + (i + 1) / rate);
    }
    expected = at + pcm.length / hz;
  }
  return {push, peaks};
}

// Scale the loud-hit threshold to this recording. Quieter attacks can
// support a return, but cannot start a clip by themselves.
function impactRuns(peaks, duration) {
  if (!peaks.length) return [];
  const levels = peaks.map(p => p.power).sort((a,b) => a-b);
  const reference = levels[Math.floor(0.95 * levels.length)];
  const strong = Math.max(0.006, reference * 0.45);
  const groups = [], support = [];
  for (const p of peaks) {
    if (p.at < 0 || p.at >= duration || p.rise < 3.2 ||
        p.top < p.base * 0.14 || p.top > p.base * 0.78 ||
        p.power < reference * 0.22) continue;
    if (p.power < strong) {
      support.push(p);
      continue;
    }
    const group = groups.at(-1), prior = group?.at(-1);
    const gap = prior ? p.at - prior.at : Infinity;
    // A softer stroke can bridge a longer gap. Avoid chaining separate
    // attempts unless there is continuing evidence between them.
    let bridge = false;
    if (gap > 4.8 && gap < 8) {
      let previous = p.at, count = 0;
      for (let i = support.length-1; i >= 0; i--) {
        const t = support[i].at;
        if (t < prior.at + 0.75 || previous - t > 4.8) break;
        if (previous - t < 0.75) continue;
        count++;
        previous = t;
      }
      bridge = previous - prior.at <= 4.8 && count >= (gap <= 5.6 ? 1 : 2);
    }
    if (!prior || (gap > 4.8 && !bridge) || p.at - group[0].at > 75)
      groups.push([p]);
    else if (gap >= 0.65) group.push(p);
    else if (prior.power < p.power) group[group.length-1] = p;
  }
  let cursor = 0;
  return groups.map((group, index) => {
    const first = group[0].at, last = group.at(-1).at;
    const floor = Math.max(first-4, groups[index-1]?.at(-1).at ?? 0);
    const ceiling = Math.min(last+4, groups[index+1]?.[0].at ?? duration);
    while (cursor < support.length && support[cursor].at < floor) cursor++;
    let reply = false, start = first-4, end = last+3.6;
    for (let j=cursor; j<support.length && support[j].at<ceiling; j++) {
      const q = support[j];
      const delay = Math.max(first-q.at, q.at-last);
      if (delay >= 0.8 && delay <= 2.25) reply = true;
      if (q.power >= reference*0.32 && q.rise >= 4) {
        start = Math.min(start, q.at-2.5);
        end = Math.max(end, q.at+2);
      }
    }
    return {at:first, start:Math.max(0,start), end:Math.min(duration,end),
      hits:group.map(p => p.at), reply};
  });
}

// With a court guide, the subsequent movement check lets us consider
// quieter replies. Keep the loud-hit grouping for uninterrupted rallies.
// A weak attack on its own must never start a new window.
function guidedImpactRuns(peaks, duration) {
  const runs = impactRuns(peaks,duration);
  if (!peaks.length) return runs;
  const levels = peaks.map(p=>p.power).sort((a,b)=>a-b);
  const reference = Math.max(0.006/0.45, levels[Math.floor(levels.length*0.95)]);
  const attacks = peaks.filter(p=>p.at>=0 && p.at<duration && p.power>=reference*0.12 &&
    p.top>=p.base*0.14 && p.top<=p.base*0.93);
  let cursor = 0;
  // Include neighbors just outside the gap (meter peaks are spaced by 240 ms).
  const flank = Math.ceil(2.6/0.24)+1;
  const extra = [];
  const tail = new Set();
  for (let i=0; i<=runs.length; i++) {
    const prev = runs[i-1], next = runs[i];
    const left = prev?.hits.at(-1) ?? -Infinity;
    const right = next?.at ?? Infinity;
    const gap = [];
    const from = cursor;
    while (cursor<attacks.length && attacks[cursor].at<right) {
      const p = attacks[cursor++];
      if (p.at>left) gap.push(p);
    }
    const nearby = attacks.slice(Math.max(0,from-flank),cursor+flank);
    for (const p of gap) {
      const before = right-p.at, after = p.at-left;
      // Attribute each potential return to only one neighboring passage.
      const run = after<before ? prev : next;
      const dt = Math.min(before,after);
      if (!run || dt<0.75 || dt>4.8) continue;
      const balanced = p.top<=p.base*0.78;
      const sharp = p.power>=reference*0.2 && p.rise>=4;
      if (dt<=2.6 && run.hits.length===1 && !run.reply) {
        const quiet = balanced && (p.rise>=5 || (p.power>=reference*0.22 && p.rise>=2.8));
        // A brighter or flatter sound needs independent corroboration.
        const corroborated = nearby.some(q=>q!==p && Math.abs(q.at-p.at)>0.65 &&
          Math.abs(q.at-run.at)>=0.4 &&
          Math.abs(q.at-run.at)<2.6 && q.top<=q.base*0.78 &&
          q.rise>=3.2 && q.power>=reference*0.30);
        if (quiet || (p.power>=reference*0.25 && corroborated)) run.reply = true;
      }
      if (!balanced || !sharp) continue;
      if (run===prev && (dt<=3.8 || p.rise>=5)) {
        tail.add(run);
        run.end = Math.min(duration,Math.max(run.end,p.at+2.6));
      }
      if (run===next && dt<=3.5 && p.power>=reference*0.28) {
        const start = Math.max(0,p.at-(run.hits.length>=3 ? 4 : 3));
        if (start<run.start) {
          run.choiceAt ??= run.start;
          run.start = start;
        }
      }
    }

    // In long gaps, recover a pair of clean attacks at return cadence.
    // Require at least one balanced hit and keep away from existing runs.
    let last = left;
    for (let j=0; j<gap.length; j++) {
      const p = gap[j];
      if (p.at-last<5 || right-p.at<5 || p.power<reference*0.32 || p.rise<4.5) continue;
      for (let k=j+1; k<gap.length; k++) {
        const q = gap[k], dt = q.at-p.at;
        if (dt>2.4 || right-q.at<5) break;
        if (dt<0.85 || q.power<reference*0.32 || q.rise<4.5 ||
            Math.min(p.top/p.base,q.top/q.base)>0.78) continue;
        extra.push({at:p.at, hits:[p.at,q.at], start:Math.max(0,p.at-3.2),
          end:Math.min(duration,q.at+5.2), reply:true, soft:true});
        last = q.at;
        break;
      }
    }
  }
  const all = runs.concat(extra).sort((a,b)=>a.at-b.at);
  for (let i=0; i<all.length; i++) {
    const run = all[i];
    // A long sequence with no further attack needs only a short
    // recovery after the last hit. Preserve any supported tail.
    if (run.hits.length>=3 && !tail.has(run) && run.end<=run.hits.at(-1)+3.6)
      run.end = Math.min(duration,run.hits.at(-1)+2.5);
    // Leave room for the next quieter return when little was heard.
    // Do not stretch into another detected exchange.
    if (run.hits.length<=2 && (run.reply || run.hits.length===2)) {
      const cap = all[i+1] ? all[i+1].at-1.5 : duration;
      run.end = Math.max(run.end,Math.min(cap,run.hits.at(-1)+5.6));
    }
  }
  return all;
}


// Sample the player separately from the sound. A loud impact does not
// establish who was on court, which shot they played, or who won.
function impactTimes(run, duration) {
  const first = run.hits[0], last = run.hits.at(-1);
  const times = first === last
    ? [first-1.6, first-0.55, first, first+0.55, first+1.6]
    : [first-0.55, first, first+0.4, last-0.4, last, last+0.55];
  // The player may be off camera for the serve or already at the net
  // at the end. Sample the interior too, bounded even for a long drill.
  const extra = Math.min(4, Math.floor((last-first)/4));
  for (let i=1; i<=extra; i++)
    times.push(first+(last-first)*i/(extra+1));
  return times.filter(t => t >= 0 && t < duration-0.04).sort((a,b) => a-b);
}
async function collectImpacts(s, signal, checkpoint) {
  const m = s.match;
  if (!needsPlayerScan(s)) return;
  const court = s.record.rallyCourt || null;
  const upgrade = needsTimingUpdate(s);
  if (!upgrade && changedRallyCourt(s)) {
    // A new court only changes player evidence. Keep every sound window,
    // its timestamp-keyed corrections and the independent visual review.
    m.sound = {...m.sound, court, checked:0, done:false, timingOnly:false,
      runs:m.sound.runs.map(({frames,...run})=>run)};
  }
  const update = () => updateMatchProgress(s);
  try {
    const {decodeImpacts, decodeCourt} = await import("./court-decoder.js");
    if (!m.sound || upgrade) {
      const meter = impactMeter();
      s.audioAt = 0;
      update();
      const decoded = await decodeImpacts(s.file, signal, (pcm, hz, at) => {
        meter.push(pcm, hz, at);
        if (at - s.audioAt > 10) {
          s.audioAt = at;
          update();
        }
      });
      if (signal.aborted) throw Error("paused");
      const group = court ? guidedImpactRuns : impactRuns;
      const runs = decoded ? group(meter.peaks, s.duration) : [];
      if (upgrade && !runs.length) throw Error("decode");
      m.sound = {court,runs,timingVersion:court ? 2 : 1, checked:0, done:!runs.length, decoded};
      if (!runs.length) return;
      await checkpoint(s);
    }
    const sound = m.sound;
    s.audioAt = null;
    // Timing alone works without the person models. A visible outfit on
    // an unbounded court (or a doubles team) cannot identify an individual.
    if (!court || s.record.rallyFormat === "doubles") {
      sound.checked = sound.runs.length;
      sound.timingOnly = true;
      sound.done = true;
      return;
    }
    update();
    const models = await getMatchModels().catch(() => { throw Error("model"); });
    if (signal.aborted) throw Error("paused");
    const read = playerReader(models,court);
    const schedule = sound.runs.slice(sound.checked).flatMap(run =>
      impactTimes(run, s.duration).map(at => ({at, run})));
    let n = 0, frames = [];
    await decodeCourt(s.file, signal, (w,h) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.videoWidth = Math.min(1280,w);
      canvas.height = canvas.videoHeight = Math.round(h*canvas.width/w);
      const ctx = canvas.getContext("2d", {willReadFrequently:true});
      return {
        times:schedule.map(row => row.at),
        async receive(draw) {
          const {at, run} = schedule[n++];
          draw(ctx, canvas.width, canvas.height);
          canvas.currentTime = at;
          const people = read(canvas).filter(p => p.kit)
            .map(({kit,x,y,size,end,crowded,shoe,hands}) => court
              ? {kit,x,y,size,end,crowded,shoe,hands} : {kit,x,y,size});
          frames.push({at,people});
          if (schedule[n]?.run !== run) {
            run.frames = frames;
            frames = [];
            sound.checked++;
            update();
            if (sound.checked % 10 === 0) await checkpoint(s);
          }
        },
      };
    });
    if (sound.checked !== sound.runs.length) throw Error("incomplete");
    sound.done = true;
  } catch (error) {
    if (upgrade || signal.aborted || error.message === "model" || error.name === "QuotaExceededError") throw error;
    // No supported audio or video decoder. Visual scanning is independent.
    m.sound = {done:true, decoded:false, runs:[], checked:0};
  } finally {
    s.audioAt = null;
    update();
  }
}

// Keep one identity per exchange. Compare torso hue separately so dark
// shorts cannot make a saturated shirt look like the selected dark kit.
function rallyDistance(kit, ref, far = false) {
  const chroma = rgb => {
    const mean = (rgb[0]+rgb[1]+rgb[2])/3;
    return rgb.slice(0,3).map(v=>(v-mean)/Math.max(32,mean));
  };
  const a = chroma(kit), b = chroma(ref);
  // A horizontal net band commonly crosses the far player's shorts.
  // Allow a shirt-only match there, still requiring shirt hue and motion.
  const shirt = rgb => rgb.slice(0,3).concat(rgb.slice(0,3));
  const d = kitDistance(kit,ref);
  const color = far ? Math.min(d,kitDistance(shirt(kit),shirt(ref))+5) : d;
  return Math.max(color, 38*Math.hypot(...a.map((v,i)=>v-b[i])));
}

function rallyTrack(run, side, picks, minSize = 0) {
  const points = run.frames.flatMap(({at,people}) => {
    const p = people.find(p=>p.end===side);
    if (!p || p.crowded) return [];
    const distance = Math.min(...picks.map(ref=>rallyDistance(p.kit,ref.kit,side==="far")));
    const other = picks.reduce((d,ref)=>ref.rival ?
      Math.min(d,rallyDistance(p.kit,ref.rival,side==="far")) : d,Infinity);
    return [{...p,at,distance,match:distance<=27 && distance+6<other}];
  });
  const hits = points.filter(p=>p.match);
  const shoes = points.filter(p=>p.shoe!=null && p.size>=minSize);
  // Far boxes cover the whole stance. The same bright patch occupies
  // much less area there than in the near pose's individual shoe crop.
  const white = shoes.filter(p=>p.shoe >= (side==="far" ? 0.004 : 0.095)).length;
  const moving = hits.some((p,i)=>hits.slice(0,i).some(q=>{
    const dt = p.at-q.at;
    if (dt<0.15 || dt>6) return false;
    const travel = Math.hypot(1.6*(p.x-q.x),p.y-q.y)/Math.max(p.size,q.size);
    const swing = p.hands?.some((h,j)=>{
      const prior = q.hands?.[j];
      return h && prior && Math.hypot(h.dx-prior.dx,h.dy-prior.dy)>0.8;
    });
    return travel < 2+dt*16 && (travel>0.42 || swing);
  }));
  const ratio = hits.length/Math.max(1,points.length);
  return {side,hits,white,seen:shoes.length,ratio,moving};
}

function trackedImpacts(runs, picks) {
  // A detector box ending at the net tape can be mistaken for white
  // footwear. Compare to full-height samples from this camera position.
  const sizes = runs.flatMap(run=>run.frames.flatMap(frame=>
    frame.people.filter(p=>p.end==="far").map(p=>p.size))).sort((a,b)=>a-b);
  const minFar = (sizes[Math.floor(sizes.length*0.7)] || 0)*0.76;
  const tracks = runs.map(run=>[rallyTrack(run,"near",picks),rallyTrack(run,"far",picks,minFar)]);
  const shoes = picks.filter(p=>p.shoe!=null);
  const light = shoes.length && shoes.every(p=>p.shoe>=0.14);
  const dark = shoes.length && shoes.every(p=>p.shoe<0.08);
  // Local support is bounded in time and by appearance. Never carry an
  // identity through a break, or infer presence from the opponent alone.
  return runs.map((run,i)=>{
    const choices = tracks[i].map((track,j)=>{
      let {white,seen} = track;
      // Do not overrule a clear current shoe sample after a rotation.
      const neighbors = seen>=3 && (white===0 || white===seen) ? [] : [i-1,i+1];
      for (const k of neighbors) {
        const next = tracks[k]?.[j];
        if (!next || next.ratio<0.5 || Math.abs(runs[k].at-run.at)>42) continue;
        white+=next.white*0.5;
        seen+=next.seen*0.5;
      }
      const bright = seen>=2 && white/seen>=(track.side==="far" ? 0.30 : 0.38);
      // A nearby explicit pick can settle borderline reflections, never
      // an opposing shirt or a second plausible player. Require motion.
      const anchored = picks.some(p=>p.end===track.side && Math.abs(run.at-p.at)<=60)
        && track.ratio>=0.8 && track.hits.length>=3 && track.seen>=3 &&
        track.white/track.seen<0.6;
      const mismatch = dark && !anchored && (bright || track.white>=2 && track.white>=track.seen*0.4) ||
        light && seen>=4 && white===0;
      const plausible = track.hits.length>=2 && track.ratio>=0.5 && !mismatch;
      return {...track,plausible};
    });
    const candidates = choices.filter(t=>t.plausible);
    const target = candidates.length===1 && candidates[0].moving ? candidates[0] : null;
    const exchange = run.hits.length>=2 || run.reply;
    const markers = target ? target.hits.map(({x,y,size,at,end})=>({x,y,size,at,end})) : [];
    // Keep manual decisions keyed to the original loud window across retiming.
    const choiceAt = run.soft ? "soft-"+run.at : run.choiceAt ?? run.start;
    return {start:run.start,end:run.end,at:run.at,choiceAt,markers,kind:exchange?"impact":"isolated",
      side:target?.side || "unknown",count:markers.length,likely:!!exchange && !!target};
  });
}

// Recheck saved scans too. Earlier versions kept unbounded player samples.
// Only a marked singles court with a selection has usable player evidence.
function impactPassages(sound, picks = [], format = "singles") {
  if (!sound?.checked) return [];
  const runs = sound.runs.slice(0,sound.checked);
  if (format === "singles" && picks.length && sound.court && !sound.timingOnly &&
      runs.every(run => Array.isArray(run.frames))) return trackedImpacts(runs,picks);
  return runs.map(run => ({
    start:run.start, end:run.end, at:run.at,
    choiceAt:run.soft ? "soft-"+run.at : run.choiceAt ?? run.start,
    kind:run.hits.length >= 2 || run.reply ? "impact" : "isolated",
    side:"unknown", count:0, markers:[], likely:false,
  }));
}

function impactProgress(s) {
  if (!s.matchTask || s.record.courtView) return;
  if (s.audioAt != null) return {
    label:txt("打球音を検出中","Listening for impacts"),
    value:s.audioAt, total:s.duration,
  };
  const sound = s.match.sound;
  if (sound && !sound.done) return {
    label:txt("打球音の前後の選手を確認中","Checking players near impacts"),
    value:sound.checked, total:sound.runs.length,
  };
}
