export default {
  async scheduled(_event,env) {
    await lineTick(env);
  },
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (/^\/api\/profiles(?:\/|$)/.test(pathname)) return profilesAPI(request,env);
    if (/^\/api\/leagues(?:\/|$)/.test(pathname)) return leaguesAPI(request,env);
    if (/^\/api\/videos(?:\/|$)/.test(pathname)) return videosAPI(request,env);
    if (pathname.startsWith("/api/")) {
      const hook=pathname==="/api/line/webhook";
      if(pathname==="/api/line/tick")return lineEndpoint(request,env,pathname);
      let posted;
      const result=hook?await lineEndpoint(request,env,pathname):await gamesAPI(request,env,ref=>{posted=ref;});
      if (posted) {
        const delivery=dispatchFinderPush(env.DB,posted,new URL(request.url).origin)
          .catch(()=>console.warn("Game push unavailable"));
        if (ctx?.waitUntil) ctx.waitUntil(delivery);
        else await delivery;
      }
      // An immediate cancellation or decline works even without a scheduled tick.
      if(result.ok && lineEnabled(env) &&
         (hook || pathname.startsWith("/api/sessions/") || pathname==="/api/games/mine")){
        const send=dispatchLine(env).catch(()=>console.warn("LINE dispatch unavailable"));
        if(ctx?.waitUntil)ctx.waitUntil(send);
        else await send;
      }
      return result;
    }
    if (!["GET", "HEAD"].includes(request.method))
      return new Response(null, { status: 405 });
    const asset = files[pathname === "/" ? "/index.html" : pathname];
    if (!Array.isArray(asset))
      return new Response("Not found", { status: 404 });
    const [type, encoded] = asset;
    if (type === 'video/mp4') return demoVideo(request, encoded);
    const compressed = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    const bytes = new Uint8Array(
      await new Response(
        new Blob([compressed])
          .stream()
          .pipeThrough(new DecompressionStream("gzip")),
      ).arrayBuffer(),
    );
    const headers = {
      "content-type": type,
      "cache-control": pathname.startsWith("/assets/")
        ? "public,max-age=86400"
        : "no-cache",
      "accept-ranges": "bytes",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    };
    let data = bytes,
      status = 200;
    const range = request.headers.get("range")?.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      const begin = Number(range[1]),
        end = range[2]
          ? Math.min(Number(range[2]), bytes.length - 1)
          : bytes.length - 1;
      if (begin > end)
        return new Response(null, {
          status: 416,
          headers: { "content-range": "bytes */" + bytes.length },
        });
      data = bytes.subarray(begin, end + 1);
      status = 206;
      headers["content-range"] =
        "bytes " + begin + "-" + end + "/" + bytes.length;
    }
    headers["content-length"] = String(data.length);
    return new Response(request.method === "HEAD" ? null : data, {
      status,
      headers,
    });
  },
};

// Only decode the requested MP4 range. Safari probes the first bytes before playing.
function demoVideo(request, encoded) {
  const size = encoded.length / 4 * 3 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
  const headers = new Headers({
    "content-type": "video/mp4",
    "cache-control": "public,max-age=86400",
    "accept-ranges": "bytes",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer"
  });
  let first = 0, last = size - 1, status = 200;
  const range = request.headers.get("range")?.match(/^bytes=([0-9]*)-([0-9]*)$/);
  if (range && (range[1] || range[2])) {
    first = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    if (range[1] && range[2]) last = Math.min(last, Number(range[2]));
    if (first > last) return new Response(null, {
      status: 416, headers: { "content-range": "bytes */" + size }
    });
    status = 206;
    headers.set("content-range", "bytes " + first + "-" + last + "/" + size);
  }
  const length = last - first + 1;
  headers.set("content-length", length);
  if (request.method === "HEAD") return new Response(null, {status, headers});
  const block = encoded.slice(4 * Math.floor(first / 3), 4 * Math.ceil((last + 1) / 3));
  const bytes = new Uint8Array(length);
  const binary = atob(block);
  const offset = first % 3;
  for (let i = 0; i < length; i++) bytes[i] = binary.charCodeAt(offset + i);
  return new Response(bytes, {status, headers});
}
