// One direct chat, one queue entry. Neither a group nor a browser supplies a LINE user ID.
function lineEnabled(env) {
  return !!(
    env.LINE_CHANNEL_SECRET &&
    env.LINE_CHANNEL_ACCESS_TOKEN &&
    /^@[A-Za-z0-9._-]{1,32}$/.test(env.LINE_OFFICIAL_ID || "")
  );
}
async function linePreference(env, session, player, slot, v, action) {
  const db = env.DB;
  if (!Number.isSafeInteger(v.entry)) fail("no_offer", 409);
  if (action === "line-off") {
    await db
      .prepare(
        `DELETE FROM line_waitlist WHERE entry=? AND EXISTS
      (SELECT 1 FROM court_entries WHERE seq=? AND session=? AND player=? AND slot=?)`,
      )
      .bind(v.entry, v.entry, session, player, v.slot)
      .run();
    return reply({ ok: true });
  }
  if (!lineEnabled(env)) fail("line_unavailable", 503);
  const token = crypto.randomUUID(),
    until = Date.now() + 600000;
  const r = await db
    .prepare(
      `INSERT INTO line_waitlist(entry,pair_hash,expires,locale,delivery)
    SELECT seq,?,?,?,? FROM court_entries e JOIN court_sessions s ON s.id=e.session
    WHERE e.seq=? AND e.session=? AND e.slot=? AND e.player=? AND e.confirmed=0
    AND e.offer_until IS NULL AND s.cancelled=0 AND ?>?
    ON CONFLICT(entry) DO UPDATE SET pair_hash=excluded.pair_hash,expires=excluded.expires,
      locale=excluded.locale,delivery=excluded.delivery WHERE line_waitlist.recipient IS NULL`,
    )
    .bind(
      await digest(token),
      until,
      v.lang === "en" ? "en" : "ja",
      crypto.randomUUID(),
      v.entry,
      session,
      v.slot,
      player,
      slot.start,
      Date.now(),
    )
    .run();
  if (!r.meta.changes) fail("no_offer", 409);
  const code = "RC " + token;
  return reply({
    code,
    url:
      "https://line.me/R/oaMessage/" +
      encodeURIComponent(env.LINE_OFFICIAL_ID) +
      "/?" +
      encodeURIComponent(code),
  });
}

async function lineCall(env, method, payload, key) {
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + env.LINE_CHANNEL_ACCESS_TOKEN,
  };
  if (key) headers["X-Line-Retry-Key"] = key;
  const result = await fetch("https://api.line.me/v2/bot/message/" + method, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  return result.status;
}
function lineTime(ms) {
  return new Date(ms + 9 * 3600000)
    .toISOString()
    .slice(5, 16)
    .replace("T", " ")
    .replace("-", "/");
}
function lineOffer(row) {
  const en = row.locale === "en";
  const start = lineTime(row.starts),
    deadline = lineTime(row.offer_until);
  const text = en
    ? `A spot is held for you! Game ${start} JST. Reply by ${deadline} JST.`
    : `${start}（日本時間）の枠を確保しました。${deadline}（日本時間）までにご返答ください。`;
  return {
    type: "template",
    altText: text,
    template: {
      type: "buttons",
      text,
      actions: [
        {
          type: "postback",
          label: en ? "Accept spot" : "参加を確定",
          data: "accept:" + row.delivery,
        },
        {
          type: "postback",
          label: en ? "Pass to next player" : "次の人に譲る",
          data: "pass:" + row.delivery,
        },
      ],
    },
  };
}
// The current offer is the outbox. A lease serializes senders. Reuse the same
// retry key on ambiguous network failures, including a crash after acceptance.
async function sendLineOffer(env, row) {
  const db = env.DB,
    now = Date.now();
  const lock = await db
    .prepare(
      `UPDATE line_waitlist SET attempts=attempts+1,next_try=?
    WHERE delivery=? AND recipient=? AND next_try<=? AND status='pending'
    AND EXISTS (SELECT 1 FROM court_entries e JOIN court_sessions s ON s.id=e.session
      WHERE e.seq=line_waitlist.entry AND s.cancelled=0 AND e.confirmed=0 AND e.offer_until>?)`,
    )
    .bind(now + 60000, row.delivery, row.recipient, now, now)
    .run();
  if (!lock.meta.changes) return;
  let status;
  try {
    status = await lineCall(
      env,
      "push",
      { to: row.recipient, messages: [lineOffer(row)] },
      row.delivery,
    );
  } catch {
    status = 0;
  }
  const ok = status === 200 || status === 409;
  const transient = !status || status >= 500 || status === 429;
  const retry = transient && row.attempts < 4;
  await db
    .prepare(
      `UPDATE line_waitlist SET status=?,next_try=? WHERE delivery=? AND status='pending'`,
    )
    .bind(
      ok ? "sent" : retry ? "pending" : "failed",
      now + 60000 * 2 ** row.attempts,
      row.delivery,
    )
    .run();
}
async function dispatchLine(env) {
  const db = env.DB,
    now = Date.now();
  const { results } = await db
    .prepare(
      `SELECT l.delivery,l.recipient,l.locale,l.attempts,e.offer_until,
    json_extract(s.details,'$.slots['||e.slot||'].start') starts
    FROM line_waitlist l JOIN court_entries e ON e.seq=l.entry JOIN court_sessions s ON s.id=e.session
    WHERE l.status='pending' AND l.next_try<=? AND l.recipient IS NOT NULL AND s.cancelled=0
    AND e.confirmed=0 AND e.offer_until>? ORDER BY e.offer_until LIMIT 12`,
    )
    .bind(now, now)
    .all();
  await Promise.all(results.map((row) => sendLineOffer(env, row)));
}
async function lineTick(env) {
  await settleOffers(env.DB);
  if (!lineEnabled(env)) return;
  await env.DB.prepare(
    `DELETE FROM line_waitlist WHERE (recipient IS NULL AND expires<=?)
    OR NOT EXISTS(SELECT 1 FROM court_entries e JOIN court_sessions s ON s.id=e.session
      WHERE e.seq=line_waitlist.entry AND e.confirmed=0 AND s.cancelled=0
      AND json_extract(s.details,'$.slots['||e.slot||'].start')>?)`,
  )
    .bind(Date.now(), Date.now())
    .run();
  await dispatchLine(env);
}
async function lineEvent(env, event) {
  const db = env.DB,
    source = event.source;
  if (source?.type !== "user" || !/^U[0-9a-f]{32}$/i.test(source.userId))
    return;
  const user = source.userId;
  const say = async (text) => {
    if (event.replyToken)
      await lineCall(env, "reply", {
        replyToken: event.replyToken,
        messages: [{ type: "text", text }],
      }).catch(() => {});
  };
  const text =
    event.type === "message" && event.message?.type === "text"
      ? event.message.text.trim()
      : "";
  if (event.type === "unfollow" || /^(stop|停止)$/i.test(text)) {
    await db
      .prepare("DELETE FROM line_waitlist WHERE recipient=?")
      .bind(user)
      .run();
    if (text)
      await say(
        "LINE通知を停止しました。 / LINE alerts off. Your bookings are unchanged.",
      );
    return;
  }
  const unavailable =
    "この操作は無効か期限切れです。Rally Clubでご確認ください。 / No longer available. Check Rally Club.";
  if (text.startsWith("RC ") && uuid.test(text.slice(3))) {
    const hash = await digest(text.slice(3));
    const row = await db
      .prepare("SELECT locale,entry FROM line_waitlist WHERE pair_hash=?")
      .bind(hash)
      .first();
    if (!row) return say(unavailable);
    const result = await db
      .prepare(
        `UPDATE line_waitlist SET recipient=?,pair_hash=NULL
      WHERE pair_hash=? AND recipient IS NULL AND expires>? AND EXISTS
      (SELECT 1 FROM court_entries e JOIN court_sessions s ON s.id=e.session WHERE e.seq=line_waitlist.entry
        AND e.confirmed=0 AND s.cancelled=0 AND json_extract(s.details,'$.slots['||e.slot||'].start')>?)`,
      )
      .bind(user, hash, Date.now(), Date.now())
      .run();
    if (!result.meta.changes) return say(unavailable);
    return say(
      row.locale === "en"
        ? "LINE alerts on for this waitlist. Keep Rally Club added as a friend. Send STOP to turn off all alerts."
        : "この枠のLINE通知をオンにしました。友だち登録をお願いします。すべての通知を止めるには「停止」と送信してください。",
    );
  }
  if (event.type !== "postback") return;
  const [action, key] = String(event.postback?.data).split(":");
  if (!["accept", "pass"].includes(action) || !uuid.test(key || "")) return;
  const row = await db
    .prepare(
      `SELECT l.locale,e.session,e.slot,s.details FROM line_waitlist l
    JOIN court_entries e ON e.seq=l.entry JOIN court_sessions s ON s.id=e.session
    WHERE l.recipient=? AND l.delivery=? AND l.attempts>0`,
    )
    .bind(user, key)
    .first();
  if (!row) return say(unavailable);
  // An expired button can be the first activity after a quiet period.
  // Advance the queue before acting, even if the last timer run was delayed.
  await settleOffers(db);
  const accept = action === "accept";
  const change = accept
    ? "UPDATE court_entries SET confirmed=1,offer_until=NULL"
    : "DELETE FROM court_entries";
  const [result] = await db.batch([
    db
      .prepare(
        change +
          ` WHERE seq=(SELECT entry FROM line_waitlist WHERE delivery=? AND recipient=?)
      AND confirmed=0 AND offer_until>? AND EXISTS(SELECT 1 FROM court_sessions WHERE id=? AND cancelled=0)`,
      )
      .bind(key, user, Date.now(), row.session),
    accept
      ? db
          .prepare(
            "DELETE FROM line_waitlist WHERE delivery=? AND entry IN (SELECT seq FROM court_entries WHERE confirmed=1)",
          )
          .bind(key)
      : promoteNext(
          db,
          row.session,
          row.slot,
          JSON.parse(row.details).slots[row.slot],
        ),
  ]);
  if (!result.meta.changes) return say(unavailable);
  return say(
    row.locale === "en"
      ? accept
        ? "You’re confirmed. See you on court!"
        : "Spot released."
      : accept
        ? "参加が確定しました。"
        : "枠を辞退しました。",
  );
}
async function lineEndpoint(request, env, path) {
  if (request.method !== "POST" || !lineEnabled(env))
    return reply({ error: "not_found" }, 404);
  try {
    if (path === "/api/line/tick") {
      if (
        !env.LINE_TICK_SECRET ||
        request.headers.get("authorization") !==
          "Bearer " + env.LINE_TICK_SECRET
      )
        return reply({ error: "forbidden" }, 403);
      await lineTick(env);
      return reply({ ok: true });
    }
    const sig = request.headers.get("x-line-signature");
    if (!sig || !/^[A-Za-z0-9+/]{43}=$/.test(sig))
      return reply({ error: "signature" }, 403);
    const reader = request.body?.getReader();
    if (!reader) return reply({ error: "empty" }, 400);
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((size += value.byteLength) > 1048576) {
        await reader.cancel();
        return reply({ error: "size" }, 413);
      }
      chunks.push(value);
    }
    const raw = await new Blob(chunks).arrayBuffer();
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(env.LINE_CHANNEL_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    if (
      !(await crypto.subtle.verify(
        "HMAC",
        key,
        Uint8Array.from(atob(sig), (c) => c.charCodeAt(0)),
        raw,
      ))
    )
      return reply({ error: "signature" }, 403);
    const { events } = JSON.parse(new TextDecoder().decode(raw));
    if (!Array.isArray(events)) return reply({ error: "invalid" }, 400);
    for (const event of events) await lineEvent(env, event);
    return reply({ ok: true });
  } catch {
    return reply({ error: "line_unavailable" }, 503);
  }
}
