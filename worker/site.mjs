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
      const result=hook?await lineEndpoint(request,env,pathname):await gamesAPI(request,env);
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
