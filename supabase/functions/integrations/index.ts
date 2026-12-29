// Everything that runs on its own: the storage Google account, the Telegram bot and the message
// queue. One function, so there's one thing to deploy.
//
//   GET  ?code=…&state=…          Google's answer after an admin connects the storage account
//   POST x-notify-secret           { action: "send_queue" } from the database: send what's queued
//   POST x-telegram-bot-api-secret-token   an update from Telegram (an inspector pressed Start)
//   POST signed-in admin           { action: "status" | "google_start" | "google_disconnect"
//                                    | "telegram_setup" | "test_email" | "retry"
//                                    | "meet_link" { booking_id } }  a Google Meet room for the call at the door
import { cors, db, json, requestUser, safeEqual, serve } from "../_shared/common.ts";
import { drive, gmailSend, googleAuthUrl, googleConfigured, googleExchange, MEET_SCOPE, meetCreate, REQUIRED_SCOPES } from "../_shared/google.ts";
import { compose, ownerNote, SITE, telegram, telegramHookSecret, telegramReady } from "../_shared/notify.ts";
import { getConfig, googleAccess, googleLinked, inspectorLinkUrl, randomKey, setConfig } from "../_shared/settings.ts";

const FUNCTIONS = (Deno.env.get("PUBLIC_FUNCTIONS_URL") ?? `${Deno.env.get("SUPABASE_URL")}/functions/v1`).replace(/\/+$/, "");
const SELF = `${FUNCTIONS}/integrations`;
const ADMIN_PAGE = `${SITE}/dashboard.html#admin/setup`;
const MAX_TRIES = 5;

const back = (msg: string) => new Response(null, { status: 302, headers: { Location: `${ADMIN_PAGE}/${encodeURIComponent(msg)}` } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);

  // ---------- Google's answer after Connect ----------
  if (req.method === "GET") {
    const state = url.searchParams.get("state") ?? "";
    if (!state) return json({ ok: true });                         // a plain visit: just say it's alive
    const st = await db.one("oauth_states", "state,user_id,created_at", { state });
    if (!st) return back("google-expired");
    await db.del("oauth_states", { state });
    if (Date.now() - Date.parse(st.created_at) > 15 * 60_000) return back("google-expired");
    if (url.searchParams.get("error")) return back("google-cancelled");
    const code = url.searchParams.get("code") ?? "";
    try {
      const t = await googleExchange(code, SELF);
      const granted = t.scopes.split(/\s+/);
      const missing = REQUIRED_SCOPES.filter((s) => !granted.includes(s));
      if (missing.length) return back("google-missing-permission");
      const old = await db.one("google_link", "email,refresh_token,folder_id", { id: "1" });
      const refresh = t.refresh ?? (old && old.email === t.email ? old.refresh_token : null);
      if (!refresh) return back("google-no-refresh");
      // A fresh folder for a different account; the same folder if it's the same account and still there.
      let folder = old && old.email === t.email ? old.folder_id : null;
      if (!folder || !(await drive.folderOk(t.access, folder))) folder = await drive.makeFolder(t.access, "mamaBARI videos");
      await db.upsert("google_link", {
        id: 1, email: t.email, refresh_token: refresh, folder_id: folder, scopes: t.scopes,
        connected_at: new Date().toISOString(), connected_by: st.user_id,
      });
      await setConfig("functions_url", FUNCTIONS);
      return back("google-ok");
    } catch (e) {
      console.error(e);
      return back("google-failed");
    }
  }
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  // ---------- Telegram: an inspector pressed Start on their link ----------
  const hook = req.headers.get("x-telegram-bot-api-secret-token");
  if (hook !== null) {
    if (!telegramReady() || !safeEqual(hook, await telegramHookSecret())) return json({ ok: false }, 401);
    const u = await req.json().catch(() => ({}));
    const m = u.message;
    if (!m?.chat?.id || m.chat.type !== "private") return json({ ok: true });
    const code = String(m.text ?? "").match(/^\/start\s+([\w-]{10,64})$/)?.[1];
    const c = code ? await db.one("inspector_contacts", "inspector_id", { telegram_code: code }) : null;
    if (c) {
      const name = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ").slice(0, 80) || null;
      // One Telegram chat per inspector: drop this chat from anyone it was linked to before.
      await db.patch(`inspector_contacts?telegram_chat_id=eq.${Number(m.chat.id)}`, { telegram_chat_id: null, telegram_linked_at: null });
      await db.update("inspector_contacts", { inspector_id: c.inspector_id }, {
        telegram_chat_id: m.chat.id, telegram_name: name, telegram_linked_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      });
      await telegram("sendMessage", { chat_id: m.chat.id, text: "Connected to mamaBARI · সংযুক্ত হয়েছে\n\nNew visits will arrive here, with the link to your visits page." });
    } else {
      await telegram("sendMessage", { chat_id: m.chat.id, text: "This bot only sends mamaBARI visit messages. To connect, open your mamaBARI visits page and press the Telegram button there." });
    }
    return json({ ok: true });
  }

  const body = await req.json().catch(() => ({}));

  // ---------- The database asks for the queue to be sent ----------
  const sent = req.headers.get("x-notify-secret");
  if (sent !== null) {
    const secret = await getConfig("notify_secret");
    if (!secret || !safeEqual(sent, secret)) return json({ error: "No" }, 401);
    return json(await sendQueue());
  }

  // ---------- The admin Setup page ----------
  const user = await requestUser(req);
  if (!user) return json({ error: "Please sign in again." }, 401);
  const prof = await db.one("profiles", "is_admin,email", { id: user.id });
  if (!prof?.is_admin) return json({ error: "Admins only" }, 403);
  await setConfig("functions_url", FUNCTIONS);

  switch (body.action) {
    case "status": {
      const g = await googleLinked();
      let googleOk: boolean | string = !!g;
      if (g) { try { await googleAccess(); } catch (e) { googleOk = (e as Error).message; } }
      const bot = await getConfig("telegram_bot");
      return json({
        google: { client_secret_set: googleConfigured(), email: g?.email ?? null, connected_at: g?.connected_at ?? null, ok: googleOk,
                  meet: !!g && String(g.scopes ?? "").split(/\s+/).includes(MEET_SCOPE) },
        telegram: { token_set: telegramReady(), bot },
        redirect_uri: SELF,
        recent: await db.get("notifications?select=id,kind,status,channel,sent_to,attempts,last_error,created_at,sent_at,bookings(ref),inspectors(name)&kind=neq.admin_alert&order=created_at.desc&limit=25"),
      });
    }
    case "google_start": {
      if (!googleConfigured()) return json({ error: "Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the server functions' secrets first." }, 400);
      const state = randomKey(24);
      await db.insert("oauth_states", { state, user_id: user.id });
      return json({ url: googleAuthUrl(SELF, state) });
    }
    case "google_disconnect": {
      await db.del("google_link", { id: "1" });
      return json({ ok: true });
    }
    case "telegram_setup": {
      if (!telegramReady()) return json({ error: "Add TELEGRAM_BOT_TOKEN to the server functions' secrets first." }, 400);
      const me = await telegram("getMe", {});
      await telegram("setWebhook", { url: SELF, secret_token: await telegramHookSecret(), allowed_updates: ["message"], drop_pending_updates: true });
      await setConfig("telegram_bot", me.username);
      return json({ ok: true, bot: me.username });
    }
    case "test_email": {
      const g = await googleAccess();
      if (!g) return json({ error: "Connect the storage Google account first." }, 400);
      await gmailSend(g.token, {
        from: g.row.email, to: prof.email || user.email!, subject: "mamaBARI test email",
        text: "This is a test from your mamaBARI site. Owners' emails will come from this address.",
        html: "<p>This is a test from your mamaBARI site. Owners' emails will come from this address.</p>",
      });
      return json({ ok: true, to: prof.email || user.email });
    }
    case "meet_link": {
      const id = String(body.booking_id ?? "");
      if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "No such booking" }, 404);
      const b = await db.one("bookings", "id,status", { id });
      if (!b) return json({ error: "No such booking" }, 404);
      const g = await googleAccess();
      if (!g) return json({ error: "Connect the storage Google account on this Setup page first.", code: "GOOGLE_OFF" }, 400);
      if (!String(g.row.scopes ?? "").split(/\s+/).includes(MEET_SCOPE)) {
        return json({ error: "Connect the storage Google account again on Admin → Setup and tick the Google Meet box.", code: "MEET_NO_PERMISSION" }, 400);
      }
      try {
        const url = await meetCreate(g.token);
        await db.update("bookings", { id }, { live_link: url });
        return json({ url });
      } catch (e) {
        const code = (e as any).code;
        console.error(e);
        return json({
          code,
          error: code === "MEET_API_OFF" ? "Turn on the Google Meet REST API in Google Cloud for the mamaBARI project, then try again."
            : code === "MEET_NO_PERMISSION" ? "Connect the storage Google account again on Admin → Setup and tick the Google Meet box."
            : (e as Error).message,
        }, 502);
      }
    }
    case "retry": {
      // Puts failed and skipped messages back in the queue, for after something gets set up.
      await db.patch("notifications?status=in.(failed,skipped)", { status: "pending", attempts: 0, last_error: null });
      return json(await sendQueue());
    }
  }
  return json({ error: "Unknown action" }, 400);
});

// ---------- Sending the queue ----------
async function sendQueue() {
  const stale = new Date(Date.now() - 10 * 60_000).toISOString();
  const now = new Date().toISOString();
  // Take everything that's due in one update, so two senders never take the same message.
  const due = await db.patch(
    `notifications?or=(status.eq.pending,and(status.eq.failed,attempts.lt.${MAX_TRIES}),and(status.eq.sending,claimed_at.lt.${stale}))&order=created_at.asc&limit=30`,
    { status: "sending", claimed_at: now });
  const out = { sent: 0, failed: 0, skipped: 0 };
  let google: Awaited<ReturnType<typeof googleAccess>> | undefined;
  for (const n of due) {
    let r: { status: "sent" | "failed" | "skipped"; channel?: string; to?: string; error?: string };
    try {
      if (google === undefined) { try { google = await googleAccess(); } catch (e) { google = null; console.error(e); } }
      r = await sendOne(n, google);
    } catch (e) {
      console.error(e);
      r = { status: "failed", error: String((e as Error).message ?? e).slice(0, 400) };
    }
    await db.update("notifications", { id: n.id }, {
      status: r.status, channel: r.channel ?? null, sent_to: r.to ?? null, last_error: r.error ?? null,
      attempts: n.attempts + 1, sent_at: r.status === "sent" ? new Date().toISOString() : null,
    });
    out[r.status]++;
  }
  return out;
}

async function sendOne(n: any, google: Awaited<ReturnType<typeof googleAccess>>) {
  if (n.kind === "admin_alert") return await sendAdminAlert(n, google);
  if (n.kind === "owner_note") return await sendOwnerNote(n, google);
  const rows = await db.get(`bookings?select=*,properties(label,flat_no,building,address,locality,pincode,city,district),profiles(email,full_name,time_zone)&id=eq.${n.booking_id}`);
  const booking = rows[0];
  if (!booking) return { status: "skipped" as const, error: "The booking is gone." };
  if (booking.status === "cancelled") return { status: "skipped" as const, error: "The booking was cancelled." };
  if (n.kind === "repair_quote") return await sendQuote(n, booking, google);
  const inspector = n.inspector_id ? await db.one("inspectors", "id,name,active", { id: n.inspector_id }) : null;
  const item = { ...n, booking, inspector };

  if (n.kind === "visit_assigned") {
    // Still theirs, and still ahead?
    if (booking.inspector_id !== n.inspector_id) return { status: "skipped" as const, error: "Another sakha has this visit now." };
    const day = booking.visit_at ? Date.parse(booking.visit_at) : Date.parse(booking.visit_date + "T23:59:00+05:30");
    if (day < Date.now()) return { status: "skipped" as const, error: "The visit time has passed." };
    const earlier = await db.get(`notifications?select=id&booking_id=eq.${n.booking_id}&inspector_id=eq.${n.inspector_id}&kind=eq.visit_assigned&status=eq.sent&limit=1`);
    const contact = await db.one("inspector_contacts", "telegram_chat_id,email", { inspector_id: n.inspector_id });
    const link = await inspectorLinkUrl(n.inspector_id);
    const msg = compose(item, { inspectorLink: link, moved: earlier.length > 0 }) as any;
    if (contact?.telegram_chat_id && telegramReady()) {
      await telegram("sendMessage", {
        chat_id: contact.telegram_chat_id, text: msg.text, disable_web_page_preview: true,
        reply_markup: { inline_keyboard: [[{ text: msg.button.text, url: link }]] },
      });
      return { status: "sent" as const, channel: "telegram", to: "Telegram" };
    }
    if (contact?.email && google) {
      await gmailSend(google.token, {
        from: google.row.email, to: contact.email, subject: msg.text.split("\n")[0],
        text: `${msg.text}\n\n${link}`, html: `<p>${msg.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p><p><a href="${link}">Open my visits</a></p>`,
      });
      return { status: "sent" as const, channel: "email", to: contact.email };
    }
    return { status: "skipped" as const, error: telegramReady() ? "The sakha hasn't connected Telegram yet." : "The Telegram bot isn't set up yet." };
  }

  // Owner emails
  const to = booking.profiles?.email;
  if (!to) return { status: "skipped" as const, error: "The owner has no email address." };
  if (!google) return { status: "skipped" as const, error: "The storage Google account isn't connected, so emails can't go out." };
  const msg = compose(item, { ownerEmail: n.kind === "video_ready" ? await sharedAddress(n.booking_id, to) : undefined }) as any;
  if (!msg) return { status: "skipped" as const, error: "Nothing to say for this kind." };
  await gmailSend(google.token, { from: google.row.email, to, subject: msg.subject, text: msg.text, html: msg.html });
  return { status: "sent" as const, channel: "email", to };
}

// A step in the owner's own process (papers received, place verified, visit done, and so on).
async function sendOwnerNote(n: any, google: Awaited<ReturnType<typeof googleAccess>>) {
  if (n.booking_id) {
    const bk = await db.one("bookings", "status", { id: n.booking_id });
    if (!bk) return { status: "skipped" as const, error: "The booking is gone." };
  }
  const prof = n.owner_id ? await db.one("profiles", "email", { id: n.owner_id }) : null;
  const to = prof?.email;
  if (!to || !okAddr(to)) return { status: "skipped" as const, error: "The owner has no email address." };
  if (!google) return { status: "failed" as const, error: "The storage Google account isn't connected, so emails can't go out." };
  const msg = ownerNote(n);
  await gmailSend(google.token, { from: google.row.email, to, subject: msg.subject, text: msg.text, html: msg.html });
  return { status: "sent" as const, channel: "email", to };
}

// A step an owner or sakha took, to every admin's address (turned off on the Setup page).
async function sendAdminAlert(n: any, google: Awaited<ReturnType<typeof googleAccess>>) {
  const on = await db.one("pricing_settings", "admin_alerts", { id: 1 });
  if (on && on.admin_alerts === false) return { status: "skipped" as const, error: "Emails to admins are turned off." };
  const admins = (await db.get("profiles?select=email&is_admin=eq.true")).map((r: any) => r.email).filter(okAddr);
  if (!admins.length) return { status: "skipped" as const, error: "No admin has an email address." };
  if (!google) return { status: "failed" as const, error: "The storage Google account isn't connected, so emails can't go out." };
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const link = `${SITE}/dashboard.html${n.link ? "#" + n.link : ""}`;
  const body = String(n.body || "");
  const subject = ("mamaBARI: " + String(n.subject || "Something happened")).replace(/[\r\n]/g, " ");
  await gmailSend(google.token, {
    from: google.row.email, to: admins.join(", "), subject,
    text: `${body}\n\nOpen it: ${link}\n\nYou get these because you're a mamaBARI admin. Turn them off on Admin > Setup and messages.`,
    html: `<div style="font-family:sans-serif;line-height:1.5"><p>${esc(body).replace(/\n/g, "<br>")}</p><p><a href="${esc(link)}">Open it in mamaBARI</a></p>`
      + `<p style="color:#666;font-size:13px">You get these because you're a mamaBARI admin. Turn them off on Admin &gt; Setup and messages.</p></div>`,
  });
  return { status: "sent" as const, channel: "email", to: admins.join(", ") };
}

// A repair quote request (beta), written by the owner in the pop-up on their report. It goes from
// the business account to the quote address; replies go straight to the owner, who gets a copy.
const okAddr = (s: unknown) => typeof s === "string" && /^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$/.test(s);
async function sendQuote(n: any, booking: any, google: Awaited<ReturnType<typeof googleAccess>>) {
  const q = n.quote_request_id ? await db.one("repair_quote_requests", "id,sent_to,subject,body,reply_to,sent_at", { id: n.quote_request_id }) : null;
  if (!q) return { status: "skipped" as const, error: "The quote request is gone." };
  if (q.sent_at) return { status: "skipped" as const, error: "Already sent." };
  if (!google) return { status: "failed" as const, error: "The storage Google account isn't connected, so emails can't go out." };
  const owner = okAddr(q.reply_to) ? q.reply_to : (okAddr(booking.profiles?.email) ? booking.profiles.email : "");
  const name = String(booking.profiles?.full_name || "").replace(/[\r\n]/g, " ").trim();
  const foot = owner
    ? `Sent through mamaBARI for ${name || "a mamaBARI owner"} (${owner}). Reply to this email to reach them directly.`
    : `Sent through mamaBARI for ${name || "a mamaBARI owner"}.`;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const text = `${q.body}\n\n--\n${foot}`;
  const html = `<div style="font-family:sans-serif;line-height:1.5">${esc(q.body).replace(/\n/g, "<br>")}</div>`
    + `<p style="color:#666;font-size:13px;border-top:1px solid #ddd;padding-top:8px">${esc(foot)}</p>`;
  await gmailSend(google.token, {
    from: google.row.email, to: q.sent_to, subject: String(q.subject || "mamaBARI repair quote request: " + booking.ref).replace(/[\r\n]/g, " "),
    text, html, cc: owner || undefined, replyTo: owner || undefined,
  });
  await db.update("repair_quote_requests", { id: q.id }, { sent_at: new Date().toISOString() });
  return { status: "sent" as const, channel: "email", to: owner ? `${q.sent_to}, copy to ${owner}` : q.sent_to };
}

// Drive videos play only for the Google address they're shared with.
async function sharedAddress(bookingId: string, fallback: string) {
  const v = await db.get(`visit_videos?select=shared_with,storage&booking_id=eq.${bookingId}&status=eq.ready&order=completed_at.desc&limit=1`);
  if (!v[0] || v[0].storage !== "drive") return undefined;
  return v[0].shared_with || fallback;
}
