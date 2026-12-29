// Checks the automatic side: connecting the storage Google account, the Telegram bot, the message
// queue, and video uploads to Google Drive. Runs against the local stack with the functions served
// against a stand-in for Google and Telegram (supabase/tests/mock-google-telegram.js on port 9998).
// Run after backend-test.mjs (it uses the owners, admin and inspector that test makes):
//   ANON=<anon key> SERVICE=<service key> node automation-test.mjs
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";

const URL = "http://127.0.0.1:54321";
const FN = `${URL}/functions/v1`;
const MOCK = "http://127.0.0.1:9998";
const BOT_TOKEN = "123456:test-token";
const admin = createClient(URL, process.env.SERVICE, { auth: { persistSession: false } });
const ok = (c, m) => console.log((c ? "PASS " : "FAIL ") + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { for (let i = 0; i < ms / 200; i++) { const v = await fn().catch(() => null); if (v) return v; await sleep(200); } return null; };
const mockLog = async () => (await fetch(`${MOCK}/_log`)).json();
await fetch(`${MOCK}/_reset`); await fetch(`${MOCK}/_set?meetScope=0&meetMode=ok`);

async function signIn(email) {
  const c = createClient(URL, process.env.ANON, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: "Test-pass-12345" });
  if (error) throw error;
  return c;
}
const boss = await signIn("admin@example.test");
const owner = await signIn("owner.a@example.test");
const call = async (client, body) => {
  const r = await client.functions.invoke("integrations", { body });
  return r.error ? { status: r.error.context?.status, data: await r.error.context?.json?.().catch(() => null) } : { status: 200, data: r.data };
};
const insp = async (body) => {
  const r = await fetch(`${FN}/inspector-api`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
};

// ---------- Setup page ----------
ok((await call(owner, { action: "status" })).status === 403, "an owner can't open the setup actions");
let st = await call(boss, { action: "status" });
ok(st.status === 200 && st.data.google.email === null && st.data.telegram.token_set === true && st.data.telegram.bot === null, "status: Google not connected, bot token present, bot not set up");

const tg = await call(boss, { action: "telegram_setup" });
ok(tg.data?.bot === "mamabari_test_bot", "admin sets up the Telegram bot");
let log = await mockLog();
const hook = log.find((e) => e.t === "tg" && e.method === "setWebhook");
const hookSecret = crypto.createHash("sha256").update("mamabari-hook:" + BOT_TOKEN).digest("hex").slice(0, 48);
ok(hook && hook.body.url.endsWith("/functions/v1/integrations") && hook.body.secret_token === hookSecret, "Telegram is told where to send updates, with a secret");

ok((await call(boss, { action: "test_email" })).status === 400, "test email refused before Google is connected");
const gs = await call(boss, { action: "google_start" });
const authUrl = new globalThis.URL(gs.data.url);
ok(authUrl.searchParams.get("access_type") === "offline" && /drive\.file/.test(authUrl.searchParams.get("scope")) && /gmail\.send/.test(authUrl.searchParams.get("scope")),
  "Connect asks Google for offline access with drive.file and gmail.send only");
ok(!/auth\/drive(\s|$)/.test(authUrl.searchParams.get("scope")), "it never asks for the whole Drive");
const state = authUrl.searchParams.get("state");
const bad = await fetch(`${FN}/integrations?code=x&state=not-a-real-state`, { redirect: "manual" });
ok(bad.status === 302 && /google-expired/.test(bad.headers.get("location")), "a made-up state is turned away");
const cb = await fetch(`${FN}/integrations?code=abc&state=${state}`, { redirect: "manual" });
ok(cb.status === 302 && /#admin\/setup\/google-ok$/.test(cb.headers.get("location")), "Google's answer connects the storage account and goes back to Setup");
const again = await fetch(`${FN}/integrations?code=abc&state=${state}`, { redirect: "manual" });
ok(/google-expired/.test(again.headers.get("location")), "the same answer can't be used twice");
const gl = (await admin.from("google_link").select("*").single()).data;
ok(gl?.email === "store@example.test" && gl.refresh_token === "rt1" && /^folder/.test(gl.folder_id), "storage account, its refresh token and a new folder are saved");
const peekG = await boss.from("google_link").select("*");
ok(!!peekG.error || peekG.data?.length === 0, "no browser can read the Google connection, not even an admin's");
st = await call(boss, { action: "status" });
ok(st.data.google.email === "store@example.test" && st.data.google.ok === true, "status shows the account connected and working");
const te = await call(boss, { action: "test_email" });
log = await mockLog();
ok(te.status === 200 && log.some((e) => e.t === "email" && e.to === "admin@example.test" && e.auth === "Bearer at2"), "test email goes to the admin, sent with a refreshed token");

// ---------- An inspector connects Telegram ----------
const ins = (await admin.from("inspectors").select("id").eq("name", "R. Das").order("created_at").limit(1).single()).data;
const link = await boss.functions.invoke("video-access", { body: { action: "issue_link", inspector_id: ins.id } });
const KEY = link.data.key;
const me1 = await insp({ key: KEY, action: "me" });
ok(me1.data.storage === "drive" && me1.data.storage_ready === true && me1.data.telegram.ready === true && me1.data.telegram.linked === false,
  "inspector page: Drive is the storage, Telegram is ready but not linked");
const tl = await insp({ key: KEY, action: "telegram" });
const code = tl.data?.url?.match(/^https:\/\/t\.me\/mamabari_test_bot\?start=([\w-]+)$/)?.[1];
ok(!!code, "inspector gets their one-time Telegram link");
ok((await insp({ key: KEY, action: "telegram" })).data.url === tl.data.url, "asking again gives the same link");
const update = (secret, text, chat = 777) => fetch(`${FN}/integrations`, {
  method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret },
  body: JSON.stringify({ update_id: 1, message: { message_id: 1, chat: { id: chat, type: "private" }, from: { first_name: "Rakesh" }, text } }),
});
ok((await update("wrong", `/start ${code}`)).status === 401, "an update without Telegram's secret is turned away");
ok((await update(hookSecret, `/start ${code}`)).status === 200, "Telegram update accepted");
const contact = (await admin.from("inspector_contacts").select("*").eq("inspector_id", ins.id).single()).data;
ok(contact?.telegram_chat_id === 777 && contact.telegram_name === "Rakesh", "inspector's Telegram chat is saved");
log = await mockLog();
ok(log.some((e) => e.t === "tg" && e.method === "sendMessage" && e.body.chat_id === 777 && /Connected to mamaBARI/.test(e.body.text)), "the bot tells them they're connected");
await update(hookSecret, "/start nonsense-code-123", 888);
ok((await admin.from("inspector_contacts").select("inspector_id").eq("telegram_chat_id", 888)).data.length === 0, "a wrong code links nobody");
ok((await owner.from("inspector_contacts").select("*")).data?.length === 0, "owners can't see inspectors' contacts");

// ---------- A paid booking is assigned: messages go out by themselves ----------
await fetch(`${MOCK}/_reset`);
const place = (await admin.from("properties").select("id, owner_id").eq("label", "Flat 2C").single()).data;
const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
const bk = (await admin.from("bookings").insert({ ref: "MB-AUTO1", owner_id: place.owner_id, property_id: place.id, service_id: "inspection",
  visit_date: day, time_slot: "12 – 3 pm", amount_paise: 75000, status: "paid", paid_at: new Date().toISOString(),
  key_holder_kind: "Neighbour", key_contact_name: "Bikash", key_contact_phone: "+91 98300 00000" }).select().single()).data;
// The paid email goes out at once, before the later steps clear the stand-in's log, so catch it now.
const paidMail = await until(async () => (await mockLog()).find((e) => e.t === "email" && /MB-AUTO1 confirmed/.test(e.subject)));
const bossMail = await until(async () => (await mockLog()).find((e) => e.t === "email" && /^mamaBARI: New booking MB-AUTO1/.test(e.subject)));
ok(!!bossMail && /admin@example\.test/.test(JSON.stringify(bossMail)) && /Owner: /.test(JSON.stringify(bossMail)) && /dashboard\.html#admin\/MB-AUTO1/.test(JSON.stringify(bossMail)),
  "the admin gets an email about the new booking, with a link to it: " + JSON.stringify(bossMail || {}).slice(0, 300));
const offRes = await admin.from("pricing_settings").update({ admin_alerts: false }).eq("id", 1);
await admin.from("bookings").update({ status: "scheduled" }).eq("id", bk.id);
await sleep(1500);
ok(!offRes.error && !(await admin.from("notifications").select("id").eq("dedupe_key", "admin:bkst:" + bk.id + ":scheduled")).data?.length, "with admin emails turned off, nothing is queued");
await admin.from("bookings").update({ status: "paid" }).eq("id", bk.id);
await admin.from("pricing_settings").update({ admin_alerts: true }).eq("id", 1);

// ---------- A Google Meet link for the call at the door ----------
ok((await call(owner, { action: "meet_link", booking_id: bk.id })).status === 403, "an owner can't make a Meet link");
st = await call(boss, { action: "status" });
ok(st.data.google.meet === false, "an account connected before Meet shows Meet links as off");
let mk = await call(boss, { action: "meet_link", booking_id: bk.id });
ok(mk.status === 400 && mk.data.code === "MEET_NO_PERMISSION" && /Connect the storage Google account again/.test(mk.data.error), "without the Meet permission it says to connect again");
ok(/meetings\.space\.created/.test(new globalThis.URL((await call(boss, { action: "google_start" })).data.url).searchParams.get("scope")),
  "Connect asks for the Meet permission (rooms it creates only)");
await fetch(`${MOCK}/_set?meetScope=1&meetMode=off`);
const st2 = new globalThis.URL((await call(boss, { action: "google_start" })).data.url).searchParams.get("state");
const cb2 = await fetch(`${FN}/integrations?code=abc&state=${st2}`, { redirect: "manual" });
ok(/google-ok$/.test(cb2.headers.get("location")) && (await call(boss, { action: "status" })).data.google.meet === true, "connecting again with the Meet box ticked turns Meet links on");
mk = await call(boss, { action: "meet_link", booking_id: bk.id });
ok(mk.status === 502 && mk.data.code === "MEET_API_OFF" && /Turn on the Google Meet REST API/.test(mk.data.error), "if the Meet API is off in Google Cloud it says to turn it on");
await fetch(`${MOCK}/_set?meetMode=noopen`); await fetch(`${MOCK}/_reset`);
mk = await call(boss, { action: "meet_link", booking_id: bk.id });
log = await mockLog();
ok(mk.status === 200 && /^https:\/\/meet\.google\.com\//.test(mk.data.url) && log.filter((e) => e.t === "meet").length === 2, "if open access is refused it makes a room with Google's default");
await fetch(`${MOCK}/_set?meetMode=ok`); await fetch(`${MOCK}/_reset`);
mk = await call(boss, { action: "meet_link", booking_id: bk.id });
log = await mockLog();
const meetCall = log.find((e) => e.t === "meet");
const saved = (await admin.from("bookings").select("live_link").eq("id", bk.id).single()).data.live_link;
ok(mk.status === 200 && meetCall?.body?.config?.accessType === "OPEN" && meetCall.auth === "Bearer at2" && saved === mk.data.url,
  "a Meet room with open access is made by the storage account and saved on the booking: " + mk.data.url);
const MEET = mk.data.url;
await fetch(`${MOCK}/_reset`);

await admin.from("bookings").update({ inspector_id: ins.id, status: "scheduled" }).eq("id", bk.id);
const sentAll = await until(async () => {
  const r = (await admin.from("notifications").select("kind,status,channel,sent_to,last_error").eq("booking_id", bk.id).neq("kind", "admin_alert")).data;
  return r.length === 3 && r.every((x) => x.status !== "pending" && x.status !== "sending") ? r : null;
});
const by = (k) => sentAll?.find((x) => x.kind === k);
ok(by("booking_paid")?.status === "sent" && by("booking_paid").sent_to === "owner.a@example.test", "owner is emailed when the booking is paid");
ok(by("visit_set")?.status === "sent", "owner is emailed when the inspector is set");
ok(by("visit_assigned")?.status === "sent" && by("visit_assigned").channel === "telegram", "inspector gets the visit on Telegram");
log = await mockLog();
const tgMsg = log.find((e) => e.t === "tg" && e.method === "sendMessage" && e.body.chat_id === 777);
const btn = tgMsg?.body.reply_markup?.inline_keyboard?.[0]?.[0];
ok(/New visit/.test(tgMsg?.body.text) && /Flat 2C/.test(tgMsg.body.text) && /Bikash/.test(tgMsg.body.text) && btn?.url === `http://127.0.0.1:8000/inspect.html#k=${KEY}`,
  "Telegram message has the visit, the place, the key holder and a button with their own link");

ok(paidMail?.to === "owner.a@example.test" && /₹750/.test(paidMail.text) && /dashboard\.html#booking\/MB-AUTO1/.test(paidMail.text), "booking email has the amount and a link to the booking");
const setMail = log.find((e) => e.t === "email" && /Your sakha for .* has been assigned/.test(e.subject));
ok(/Your sakha \(property inspector\) has been assigned/.test(setMail?.text) && /R\. Das will visit/.test(setMail?.text) && new RegExp(bk.visit_code).test(setMail.text), "inspector-set email names the inspector and gives the visit code");
ok(setMail?.text.includes("On the call at the door, check R. Das") && setMail.text.includes("Join the short call at the start of the visit") && setMail.text.includes(MEET), "the email gives the call at the door and its Meet link");
ok(tgMsg?.body.text.includes("Call at the door (Google Meet): " + MEET), "the inspector's Telegram message has the call at the door");
const meMeet = await insp({ key: KEY, action: "me" });
ok(meMeet.data.visits.find((v) => v.id === bk.id)?.live_link === MEET, "the inspector page gets the Meet link");

// Moving the visit sends the inspector a "changed" message; the same change twice sends nothing new.
await fetch(`${MOCK}/_reset`);
const day2 = new Date(Date.now() + 4 * 864e5).toISOString().slice(0, 10);
await admin.from("bookings").update({ visit_date: day2 }).eq("id", bk.id);
await admin.from("bookings").update({ notes: "Ring twice" }).eq("id", bk.id);
const moved = await until(async () => { const l = await mockLog(); return l.find((e) => e.t === "tg" && e.method === "sendMessage") ? l : null; });
ok(/Visit changed/.test(moved?.find((e) => e.t === "tg")?.body.text), "moving the visit tells the inspector it changed");
await sleep(1500);
const count = (await admin.from("notifications").select("id").eq("booking_id", bk.id).neq("kind", "admin_alert")).data.length;
ok(count === 5, "an unrelated edit queues nothing new (" + count + " messages)");

// ---------- Video upload to Google Drive ----------
const ver = await insp({ key: KEY, action: "verify", booking_id: bk.id, code: bk.visit_code });
ok(ver.status === 200 && ver.data.ok, "the inspector checks in with the owner's code " + JSON.stringify(ver.data));
const PART = 8 * 1024 * 1024;
const video = crypto.randomBytes(PART + 1024 * 1024);           // 9 MB: one piece straight to Google, one through the server
const st0 = await insp({ key: KEY, action: "start", booking_id: bk.id, mime: "video/webm", started_at: new Date().toISOString(), lat: 22.57, lng: 88.36 });
ok(st0.status === 400 && st0.data.error === "NO_SIZE", "Drive upload needs the recording's size");
const s1 = await insp({ key: KEY, action: "start", booking_id: bk.id, mime: "video/webm", started_at: new Date().toISOString(), lat: 22.57, lng: 88.36, bytes: video.length });
ok(s1.data?.mode === "drive" && /\/session\//.test(s1.data.upload_url), "start gives a Google upload address");
log = await mockLog();
ok(log.find((e) => e.t === "start")?.origin === "https://subhobose.github.io" && log.find((e) => e.t === "start").meta.parents[0] === gl.folder_id,
  "upload is started for the site's origin, into the mamaBARI folder");
ok((await admin.from("drive_uploads").select("video_id").eq("video_id", s1.data.video_id)).data.length === 1, "the upload address is kept server-side");
ok((await owner.from("visit_videos").select("id").eq("id", s1.data.video_id)).data.length === 0, "owner can't see an unfinished video");
const put1 = await fetch(s1.data.upload_url, { method: "PUT", headers: { "Content-Range": `bytes 0-${PART - 1}/${video.length}` }, body: video.subarray(0, PART) });
ok(put1.status === 308, "first piece goes straight to Google");
const ds = await insp({ key: KEY, action: "drive_state", video_id: s1.data.video_id });
ok(ds.data.offset === PART && ds.data.done === false, "server reports how much Google has");
const early = await insp({ key: KEY, action: "complete", video_id: s1.data.video_id });
ok(early.status === 409 && early.data.error === "NOT_FINISHED", "can't finish before every byte is there");
const other = await insp({ key: "x".repeat(43), action: "drive_state", video_id: s1.data.video_id });
ok(other.status === 401, "another link can't touch the upload");
const piece = await fetch(`${FN}/inspector-api`, { method: "POST",
  headers: { "Content-Type": "application/octet-stream", "x-mb-key": KEY, "x-mb-video": s1.data.video_id, "x-mb-offset": String(PART) }, body: video.subarray(PART) });
const pj = await piece.json();
ok(piece.status === 200 && pj.done === true && pj.offset === video.length, "last piece goes through the server for phones that can't reach Google");
await fetch(`${MOCK}/_reset`);
const done = await insp({ key: KEY, action: "complete", video_id: s1.data.video_id, duration_s: 610, ended_at: new Date().toISOString(), lat: 22.57, lng: 88.36 });
ok(done.data?.ok === true, "upload finishes");
const vrow = (await admin.from("visit_videos").select("*").eq("id", s1.data.video_id).single()).data;
ok(vrow.status === "ready" && vrow.storage === "drive" && /^f/.test(vrow.drive_file_id) && vrow.bytes === video.length && vrow.shared_with === "owner.a@example.test",
  "video is ready, on Drive, the right size and shared with the owner");
ok((await admin.from("drive_uploads").select("video_id").eq("video_id", vrow.id)).data.length === 0, "the upload address is dropped once done");
log = await mockLog();
const shares = log.filter((e) => e.t === "share").map((e) => e.email);
ok(shares.includes("owner.a@example.test") && shares.includes("admin@example.test") && log.filter((e) => e.t === "share").every((e) => e.notify === "false"),
  "shared view-only with the owner and the admin, with no email from Google");
const vmail = await until(async () => (await mockLog()).find((e) => e.t === "email" && /walkthrough video/.test(e.subject)));
ok(/Your sakha's video of .* is on your booking page now\. Press Play there to watch it in Google Drive/.test(vmail?.text ?? ""), "owner is emailed that their sakha's video is ready on the booking page, to watch in Google Drive");
ok((await admin.from("bookings").select("status").eq("id", bk.id).single()).data.status === "visited", "booking moves to visited");
const doneMail = await until(async () => (await mockLog()).find((e) => e.t === "email" && /^Your sakha has finished at Flat 2C/.test(e.subject)));
ok(doneMail?.to === "owner.a@example.test" && /dashboard\.html#booking\/MB-AUTO1/.test(doneMail.text) && /video is ready/.test(doneMail.text),
  "the owner is emailed when the sakha finishes the visit, with a link to the booking");
const play = await owner.functions.invoke("video-access", { body: { action: "play", video_id: vrow.id } });
ok(play.data?.kind === "drive" && play.data.embed === `https://drive.google.com/file/d/${vrow.drive_file_id}/preview`, "owner's play gives Drive's player for that file");
ok(play.data.open === `https://drive.google.com/file/d/${vrow.drive_file_id}/view` && !play.data.url && play.data.as === "owner.a@example.test",
  "owner's play opens the file in Google Drive, for the address it's shared with, with no stream through our server");
{
  const media0 = (await mockLog()).filter((e) => e.t === "media").length;
  const old = await fetch(FN + "/video-access?v=" + vrow.id + "&e=9999999999&s=x", { headers: { Range: "bytes=0-99" } });
  ok(old.status === 410 && (await mockLog()).filter((e) => e.t === "media").length === media0, "the old stream address is retired and nothing is fetched from Drive");
}
const b2 = await signIn("owner.b@example.test");
const steal = await b2.functions.invoke("video-access", { body: { action: "play", video_id: vrow.id } });
ok(!!steal.error, "another owner can't play it");

// Sharing fails for an address with no Google account: recorded, and the admin can share again.
await admin.from("profiles").update({ email: "owner.a+nogoogle@example.test" }).eq("email", "owner.a@example.test");
const s2 = await insp({ key: KEY, action: "start", booking_id: bk.id, mime: "video/webm", started_at: new Date().toISOString(), bytes: 1000 });
await fetch(s2.data.upload_url, { method: "PUT", headers: { "Content-Range": "bytes 0-999/1000" }, body: crypto.randomBytes(1000) });
await insp({ key: KEY, action: "complete", video_id: s2.data.video_id });
const v2 = (await admin.from("visit_videos").select("*").eq("id", s2.data.video_id).single()).data;
ok(v2.status === "ready" && v2.shared_with === null && /No Google account/.test(v2.share_error), "a failed share is recorded, and the video is still kept");
const reshare = await boss.functions.invoke("video-access", { body: { action: "share", video_id: v2.id, email: "owner.a@example.test" } });
const v2b = (await admin.from("visit_videos").select("shared_with,share_error").eq("id", v2.id).single()).data;
ok(reshare.data?.shared_with === "owner.a@example.test" && v2b.shared_with === "owner.a@example.test" && v2b.share_error === null, "admin shares it again with another address");
await admin.from("profiles").update({ email: "owner.a@example.test" }).eq("email", "owner.a+nogoogle@example.test");

// Discard cancels the Drive upload.
const s3 = await insp({ key: KEY, action: "start", booking_id: bk.id, mime: "video/webm", started_at: new Date().toISOString(), bytes: 5000 });
await insp({ key: KEY, action: "discard", video_id: s3.data.video_id });
ok((await admin.from("visit_videos").select("status").eq("id", s3.data.video_id).single()).data.status === "discarded"
  && (await insp({ key: KEY, action: "drive_state", video_id: s3.data.video_id })).status === 404, "discard drops the Drive upload");

// ---------- A repair quote request (beta) goes from the business account, replies to the owner ----------
const ownerRow = (await admin.from("profiles").select("id,email").eq("email", "owner.a@example.test").single()).data;
const qins = await admin.from("repair_quote_requests").insert({ booking_id: bk.id, property_id: bk.property_id, owner_id: ownerRow.id,
  items: [{ t: "Damp wall", s: "watch", k: "waterproofing" }], sent_to: "repairs@example.test", body: "Hello,\nPlease quote <for> this.",
  subject: "mamaBARI repair quote request: " + bk.ref, reply_to: ownerRow.email }).select().single();
await admin.from("notifications").insert({ kind: "repair_quote", booking_id: bk.id, quote_request_id: qins.data.id, dedupe_key: "repair_quote:" + qins.data.id });
const qmail = await until(async () => (await mockLog()).find((e) => e.t === "email" && /repair quote request/.test(e.subject)));
ok(qmail?.to === "repairs@example.test" && qmail.cc === "owner.a@example.test" && qmail.replyTo === "owner.a@example.test" && qmail.subject === "mamaBARI repair quote request: " + bk.ref,
  "a quote request goes to the repairs address, with the owner as Reply-To and on copy: " + JSON.stringify(qmail && { to: qmail.to, cc: qmail.cc, replyTo: qmail.replyTo }));
ok(/Please quote <for> this\./.test(qmail?.text ?? "") && /Reply to this email to reach them directly/.test(qmail.text), "it carries the owner's text and says how to reach them");
ok(!!(await until(async () => (await admin.from("repair_quote_requests").select("sent_at").eq("id", qins.data.id).single()).data.sent_at)), "the request is marked sent");

// ---------- Retry, and disconnecting ----------
const rec = await call(boss, { action: "status" });
ok(Array.isArray(rec.data.recent) && rec.data.recent.some((r) => r.kind === "visit_assigned" && r.inspectors?.name === "R. Das"), "Setup lists recent messages");
await call(boss, { action: "google_disconnect" });
ok((await admin.from("google_link").select("id")).data.length === 0, "admin disconnects the storage account");
const me2 = await insp({ key: KEY, action: "me" });
ok(me2.data.storage === "s3", "new recordings fall back to the other storage when Drive is disconnected");
await admin.from("bookings").update({ status: "report_ready" }).eq("id", bk.id);
const skipped = await until(async () => (await admin.from("notifications").select("status,last_error").eq("kind", "report_ready").eq("booking_id", bk.id).neq("status", "pending").neq("status", "sending")).data[0]);
ok(skipped?.status === "skipped" && /isn't connected/.test(skipped.last_error), "with no Google account, owner emails are skipped with a reason");
