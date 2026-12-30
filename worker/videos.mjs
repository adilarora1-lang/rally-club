// A namespace for on-device metadata only. Never use it for authorization.
async function videoLibraryScope(account) {
  return account ? await digest("recordings:" + account) : "guest";
}
const videoLimit = 4 * 1024 ** 3;
const singleVideoLimit = 24 * 1024 ** 2;
const videoPartSize = 8 * 1024 ** 2;
function hasVideoHeader(bytes, mime) {
  const mark = String.fromCharCode(...bytes.slice(4,8));
  return mime === "video/webm" ? [26,69,223,163].every((n,i)=>bytes[i]===n) :
    mark==="ftyp" || (mime==="video/quicktime" && ["mdat","moov","wide"].includes(mark));
}
const videoTypes = ["video/mp4", "video/webm", "video/quicktime"];
async function videosAPI(r, env) {
  try {
    const url = new URL(r.url);
    const [, , , id, action] = url.pathname.split("/");
    const db = env.DB,
      bucket = env.BUCKET;
    if (!db || !bucket) fail("storage_unavailable", 503);
    const guest = (r.headers.get("cookie") || "").match(
      /(?:^|;\s*)rally_guest=([a-f\d-]{36})(?:;|$)/i,
    )?.[1];
    const account = r.headers.get("oai-authenticated-user-id");
    const owner = account ? "account:" + await digest(account)
      : guest && uuid.test(guest) ? await digest(guest) : "";
    if (
      r.method === "POST" &&
      (!owner || r.headers.get("origin") !== url.origin)
    )
      fail("forbidden", 403);
    // Check the friendship at read time for listings, comments and every media range.
    const connected = `EXISTS(SELECT 1 FROM player_profiles me JOIN friendships f
      ON f.low=min(me.id,videos.shared_by) AND f.high=max(me.id,videos.shared_by)
      WHERE me.owner=? AND f.accepted=1)`;
    if (id==="featured" && uuid.test(action || "") && r.method==="GET") {
      const items = await db.prepare(`SELECT id,title,duration FROM videos
        WHERE audience='public' AND shared_by=? AND featured_at IS NOT NULL
        AND EXISTS(SELECT 1 FROM player_profiles WHERE id=videos.shared_by AND listed=1)
        ORDER BY featured_at DESC LIMIT 6`).bind(action).all();
      return reply({items:items.results});
    }
    if (id==="friends" && !action && r.method==="GET") {
      if (!account) return reply({items:[]});
      const items = await db.prepare(`SELECT id,title,duration,
        (SELECT name FROM player_profiles WHERE id=videos.shared_by) AS name FROM videos
        WHERE audience='friends' AND ${connected} ORDER BY created DESC LIMIT 40`).bind(account).all();
      return reply({items:items.results});
    }
    // The original share remains manageable even if local storage is lost.
    if (id === "mine" && !action && r.method === "GET") {
      if (!owner) return reply({ items: [] });
      const rows = await db.prepare(
        "SELECT id,title,audience,featured_at IS NOT NULL AS featured FROM videos WHERE owner=? AND audience IN ('public','unlisted','friends') ORDER BY created DESC",
      ).bind(owner).all();
      return reply({ items: rows.results });
    }
    if (!id) {
      if (r.method === "GET") {
        const rows = await db
          .prepare(
            "SELECT id,title,duration FROM videos WHERE audience=? ORDER BY created DESC LIMIT 60",
          )
          .bind("public")
          .all();
        return reply({ items: rows.results });
      }
      if (r.method !== "POST") fail("method", 405);
      const v = await readBody(r);
      // An upload form can outlive a sign-out or account change in another tab.
      if (v.library !== undefined && v.library !== await videoLibraryScope(account))
        fail("account_changed", 403);
      const title = string(v.title, 120, true);
      if (
        !videoTypes.includes(v.mime) ||
        !Number.isInteger(v.bytes) ||
        v.bytes < 1 ||
        v.bytes > videoLimit ||
        !Number.isInteger(v.duration) ||
        v.duration < 1 ||
        v.duration > 86400
      )
        fail("invalid_video");
      const key = crypto.randomUUID();
      // Only guest uploads need a bearer removal link. Accounts can manage
      // their copies from any signed-in device, without a locally saved key.
      const recovery = account ? null : crypto.randomUUID();
      const upload = v.bytes > singleVideoLimit ? await bucket.createMultipartUpload("clips/"+key) : null;
      try {
        await db.prepare("INSERT INTO videos(id,owner,title,duration,mime,bytes,created,transfer,recovery) VALUES(?,?,?,?,?,?,?,?,?)")
          .bind(key,owner,title,v.duration,v.mime,v.bytes,Date.now(),upload?.uploadId ?? null,recovery ? await digest(recovery) : null).run();
      } catch(e) { if(upload)await upload.abort(); throw e; }
      return reply({id:key,recovery,partSize:upload ? videoPartSize : null},201);
    }
    if (!uuid.test(id)) fail("not_found", 404);
    const v = await db
      .prepare("SELECT * FROM videos WHERE id=?")
      .bind(id)
      .first();
    if (!v || (v.audience === "pending" && v.owner !== owner && action!=="remove"))
      fail("not_found", 404);
    const isOwner = v.owner === owner;
    if (v.audience==="friends" && !isOwner && (!account || !await db.prepare(
        `SELECT 1 FROM videos WHERE id=? AND audience='friends' AND ${connected}`
      ).bind(id,account).first())) fail("not_found",404);
    const objectKey = "clips/" + id;
    let canRemove = isOwner;
    if (action==="remove" && r.method==="POST" && !isOwner && v.recovery) {
      const req = await readBody(r);
      canRemove = uuid.test(req.key || "") && await digest(req.key) === v.recovery;
    }
    if (r.method === "POST" && action !== "comments" && !(action==="remove" ? canRemove : isOwner))
      fail("forbidden", 403);
    if (["part","assemble"].includes(action) && r.method==="POST") {
      if (v.audience!=="pending" || !v.transfer) fail("invalid_video",409);
      const transfer=bucket.resumeMultipartUpload(objectKey,v.transfer);
      const count=Math.ceil(v.bytes/videoPartSize);
      if(action==="part") {
        const n=Number(url.searchParams.get("n"));
        if (!Number.isInteger(n) || n<1 || n>count) fail("invalid_video");
        const expected=Math.min(videoPartSize,v.bytes-(n-1)*videoPartSize);
        if(Number(r.headers.get("content-length"))!==expected)fail("invalid_video");
        const bytes=new Uint8Array(await r.arrayBuffer());
        if(bytes.length!==expected || (n===1 && !hasVideoHeader(bytes,v.mime)))fail("invalid_video");
        return reply(await transfer.uploadPart(n,bytes));
      }
      if ((await bucket.head(objectKey))?.size===v.bytes) return reply({ready:true});
      const {parts}=await readBody(r,128*1024);
      if(!Array.isArray(parts) || parts.length!==count || !parts.every((p,i)=>
        p?.partNumber===i+1 && typeof p.etag==="string" && p.etag.length<=200)) fail("invalid_video");
      await transfer.complete(parts);
      return reply({ready:true});
    }
    if (action === "media" && r.method === "POST") {
      if (
        v.audience !== "pending" || v.bytes > singleVideoLimit ||
        Number(r.headers.get("content-length")) !== v.bytes ||
        r.headers.get("content-type") !== v.mime
      )
        fail("invalid_video");
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length !== v.bytes || !hasVideoHeader(bytes,v.mime)) fail("invalid_video");
      await bucket.put(objectKey, bytes);
      return reply({ ready: true });
    }
    if (action==="feature" && r.method==="POST") {
      const choice=await readBody(r);
      if (!account || typeof choice.featured!=="boolean" || (choice.featured && (choice.solo!==true || choice.consent!==true)))
        fail("confirm_feature",403);
      if (v.audience!=="public") fail("public_only",409);
      const timestamp=choice.featured?Date.now():null;
      const result=await db.prepare(`UPDATE videos SET featured_at=?,
        shared_by=CASE WHEN ? IS NULL THEN NULL ELSE (SELECT id FROM player_profiles WHERE owner=? AND listed=1) END
        WHERE id=? AND owner=? AND audience='public' AND (? IS NULL OR EXISTS(
          SELECT 1 FROM player_profiles p WHERE p.owner=? AND p.listed=1 AND
          (SELECT count(*) FROM videos WHERE shared_by=p.id AND featured_at IS NOT NULL AND id<>?)<6))`)
        .bind(timestamp,timestamp,account,id,owner,timestamp,account,id).run();
      if (!result.meta.changes) fail("profile_or_limit",409);
      return reply({featured:choice.featured});
    }
    if (action === "publish" && r.method === "POST") {
      const body = await readBody(r, 192 * 1024);
      if (
        !["unlisted", "public","friends"].includes(body.audience) ||
        body.consent !== true ||
        !Array.isArray(body.tags) ||
        body.tags.length > 2000
      )
        fail("invalid_video");
      if(body.audience==="public" && body.solo!==true)fail("solo_required",403);
      const tags = body.tags.map((t) => {
        if (
          !t ||
          !["winner", "fault", "rally", "error", "forced", "shot", "serve"].includes(t.kind) ||
          !Number.isInteger(t.at) ||
          t.at < 0 ||
          t.at > v.duration
        )
          fail("invalid_video");
        if (!["player", "opponent"].includes(t.side)) fail("invalid_video");
        if (
          t.stroke !== undefined &&
          (!["unknown", "forehand", "backhand"].includes(t.stroke) ||
            !["winner", "error", "forced", "shot"].includes(t.kind))
        )
          fail("invalid_video");
        return {
          at: t.at,
          kind: t.kind,
          side: t.side,
          ...(t.stroke ? { stroke: t.stroke } : {}),
        };
      });
      if (v.audience === "pending" && (await bucket.head(objectKey))?.size !== v.bytes)
        fail("missing_video", 409);
      const sessionId = body.sessionId === undefined ? v.session_id : body.sessionId;
      if (sessionId !== null && !uuid.test(sessionId)) fail("invalid_session");
      // Never widen the audience of a friends conversation on the same URL.
      if (v.audience==="friends" && body.audience!=="friends") fail("new_copy_required",409);
      let sharedBy=null;
      if (body.audience==="friends") {
        if (!account || sessionId!==null || body.solo!==true) fail("friends_only",403);
        sharedBy=(await db.prepare("SELECT id FROM player_profiles WHERE owner=?").bind(account).first())?.id;
        if (!sharedBy) fail("create_profile",409);
      }
      const result = await db.prepare(`UPDATE videos SET audience=?,tags=?,session_id=?,shared_by=?,featured_at=NULL WHERE id=? AND owner=? AND audience=?
        AND (? IS NULL OR EXISTS (SELECT 1 FROM court_sessions cs WHERE cs.id=? AND cs.cancelled=0
          AND (cs.host=? OR EXISTS (SELECT 1 FROM court_entries ce WHERE ce.session=cs.id AND ce.player=? AND ce.confirmed=1))))`)
        .bind(body.audience, JSON.stringify(tags), sessionId, sharedBy, id, owner, v.audience, sessionId, sessionId, owner, owner).run();
      if (!result.meta.changes) fail("session_video_forbidden", 403);
      return reply({ id });
    }
    if (action === "remove" && r.method === "POST") {
      await db
        .prepare("UPDATE videos SET audience='pending' WHERE id=?")
        .bind(id)
        .run();
      if(v.transfer) await bucket.resumeMultipartUpload(objectKey,v.transfer).abort().catch(()=>{});
      await bucket.delete(objectKey);
      await db
        .prepare("DELETE FROM videos WHERE id=?")
        .bind(id)
        .run();
      return reply({ removed: true });
    }
    if (v.audience === "pending") fail("not_found", 404);
    if (action === "media" && ["GET", "HEAD"].includes(r.method)) {
      const size = v.bytes,
        range = r.headers.get("range");
      let start = 0,
        end = size - 1;
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (!m || (!m[1] && !m[2]))
          return new Response(null, {
            status: 416,
            headers: { "content-range": "bytes */" + size },
          });
        start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
        end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
        if (end < start || start >= size)
          return new Response(null, {
            status: 416,
            headers: { "content-range": "bytes */" + size },
          });
      }
      const headers = {
        "content-type": v.mime,
        "content-length": String(end - start + 1),
        "accept-ranges": "bytes",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      };
      if (range)
        headers["content-range"] = "bytes " + start + "-" + end + "/" + size;
      const file =
        r.method === "GET"
          ? await bucket.get(objectKey, {
              range: { offset: start, length: end - start + 1 },
            })
          : null;
      if (r.method === "GET" && !file) fail("not_found", 404);
      return new Response(file?.body || null, {
        headers,
        status: range ? 206 : 200,
      });
    }
    if (action === "comments" && r.method === "POST") {
      const body = await readBody(r);
      if ((body.requestKey !== undefined && !uuid.test(body.requestKey)) || !Number.isInteger(body.at) || body.at < 0 || body.at > v.duration)
        fail("invalid_comment");
      await db
        .prepare(
          "INSERT INTO video_comments(id,video,at,author,body,created) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
        )
        .bind(
          body.requestKey || crypto.randomUUID(),
          id,
          body.at,
          string(body.author, 40, true),
          string(body.body, 400, true),
          Date.now(),
        )
        .run();
    } else if (action || r.method !== "GET") fail("method", 405);
    const comments = await db
      .prepare(
        "SELECT at,author,body FROM video_comments WHERE video=? ORDER BY created DESC LIMIT 100",
      )
      .bind(id)
      .all();
    return reply({
      id,
      title: v.title,
      duration: v.duration,
      audience: v.audience,
      isOwner,
      tags: JSON.parse(v.tags),
      comments: comments.results,
    });
  } catch (e) {
    return reply(
      { error: e.status ? e.message : "service_error" },
      e.status || 500,
    );
  }
}
