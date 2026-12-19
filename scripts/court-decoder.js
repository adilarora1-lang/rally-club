// Keep the demuxer out of the initial page load. All input comes from the
// local file and the browser's WebCodecs implementation handles decoding.
import {
  Input,
  BlobSource,
  MP4,
  QTFF,
  WEBM,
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
