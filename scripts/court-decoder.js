// Keep the demuxer out of the initial page load. All input comes from the
// local file and the browser's WebCodecs implementation handles decoding.
import {
  Input,
  BlobSource,
  MP4,
  QTFF,
  WEBM,
  AudioSampleSink,
  VideoSampleSink,
} from "mediabunny";
export async function decodeCourt(file, signal, prepare) {
  const input = new Input({
    formats: [MP4, QTFF, WEBM],
    source: new BlobSource(file),
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw Error("codec");
    const sink = new VideoSampleSink(track);
    const start = await track.getFirstTimestamp();
    const first = Math.max(0, start);
    const { times, receive } = prepare(
      await track.getDisplayWidth(),
      await track.getDisplayHeight(),
    );
    function* timestamps() {
      for (const t of times) yield Math.max(first, t);
    }
    for await (const sample of sink.samplesAtTimestamps(timestamps())) {
      if (!sample) throw Error("missing sample");
      try {
        if (signal.aborted) throw Error("paused");
        await receive((ctx, w, h) => sample.draw(ctx, 0, 0, w, h));
      } finally {
        sample.close();
      }
    }
  } finally {
    input.dispose();
  }
}

// Stream just one short PCM block at a time. Keep presentation timestamps
// (including edit-list offsets) instead of accumulating decoded durations.
export async function decodeImpacts(file, signal, receive) {
  const input = new Input({
    formats: [MP4, QTFF, WEBM],
    source: new BlobSource(file),
  });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) return false;
    const sink = new AudioSampleSink(track);
    let mono, channel;
    for await (const sample of sink.samples()) {
      try {
        if (signal.aborted) throw Error("paused");
        const n = sample.numberOfFrames;
        if (mono?.length !== n) {
          mono = new Float32Array(n);
          channel = new Float32Array(n);
        }
        sample.copyTo(mono, { format: "f32-planar", planeIndex: 0 });
        for (let c = 1; c < sample.numberOfChannels; c++) {
          sample.copyTo(channel, { format: "f32-planar", planeIndex: c });
          for (let i = 0; i < n; i++) mono[i] += channel[i];
        }
        if (sample.numberOfChannels > 1)
          for (let i = 0; i < n; i++) mono[i] /= sample.numberOfChannels;
        receive(mono, sample.sampleRate, sample.timestamp);
      } finally {
        sample.close();
      }
    }
    return true;
  } finally {
    input.dispose();
  }
}
