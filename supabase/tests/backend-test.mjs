// Backend checks against a local Supabase stack (supabase start + functions serve with a mock Razorpay).
// Run from a folder with @supabase/supabase-js installed: ANON=<anon key> SERVICE=<service key> node backend-test.mjs
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
const URL = "http://127.0.0.1:54321";
const ANON = process.env.ANON, SERVICE = process.env.SERVICE;
const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
const ok = (c, m) => console.log((c ? "PASS " : "FAIL ") + m);

async function userClient(email) {
  await admin.auth.admin.createUser({ email, password: "Test-pass-12345", email_confirm: true, user_metadata: { full_name: email.split("@")[0] } });
  const c = createClient(URL, ANON, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: "Test-pass-12345" });
  if (error) throw error;
  return c;
}
const a = await userClient("owner.a@example.test");
const b = await userClient("owner.b@example.test");
const boss = await userClient("admin@example.test");
await admin.from("profiles").update({ is_admin: true }).eq("email", "admin@example.test");

// Profiles
const pa = await a.from("profiles").select("*");
ok(pa.data?.length === 1 && pa.data[0].full_name === "owner.a", "owner sees only own profile, name filled from signup");
const selfAdmin = await a.from("profiles").update({ is_admin: true }).eq("email", "owner.a@example.test");
ok(!!selfAdmin.error, "owner can't make themselves admin (" + (selfAdmin.error?.code ?? "no error") + ")");
const nm = await a.from("profiles").update({ phone: "+1 555 0100", lives_in: "New Jersey" }).eq("email", "owner.a@example.test").select();
ok(nm.data?.[0]?.phone === "+1 555 0100", "owner can edit own phone and lives_in");

// Places
const place = await a.from("properties").insert({ label: "Flat 2C", locality: "Salt Lake", key_holder: "Caretaker" }).select().single();
ok(!place.error, "owner adds a place");
const bSees = await b.from("properties").select("*");
ok(bSees.data?.length === 0, "another owner can't see it");
const bHijack = await b.from("properties").insert({ label: "x", owner_id: (await a.auth.getUser()).data.user.id });
ok(!!bHijack.error, "can't add a place for someone else");

// Direct booking insert must fail
const direct = await a.from("bookings").insert({ ref: "X1", owner_id: (await a.auth.getUser()).data.user.id, property_id: place.data.id, service_id: "inspection", visit_date: "2027-01-10", time_slot: "12 – 3 pm", amount_paise: 100 });
ok(!!direct.error, "owner can't insert a booking with their own price");

// create-order
const d = new Date(Date.now() + 5.5 * 3600e3 + 3 * 86400e3).toISOString().slice(0, 10);
const body = { service_id: "inspection", property_id: place.data.id, visit_date: d, time_slot: "12 – 3 pm", key_holder_kind: "Neighbour", key_contact_name: "Bikash", key_contact_phone: "+91 98300 00000", focus: ["Damp or seepage", "bogus"], notes: "Check bedroom 2", summary_language: "Bengali" };
const co = await a.functions.invoke("create-order", { body });
ok(co.data?.order_id?.startsWith("order_") && co.data.amount === 199900 && co.data.key_id === "rzp_test_localmock", "create-order returns a ₹1,999 Razorpay order " + JSON.stringify(co.data ?? co.error?.message));
const early = await a.functions.invoke("create-order", { body: { ...body, visit_date: new Date().toISOString().slice(0, 10) } });
ok(early.error && (await early.error.context.json()).error.includes("two days"), "rejects a visit date too soon");
const other = await b.functions.invoke("create-order", { body });
ok(!!other.error, "another owner can't book someone else's place");
const soon = await a.functions.invoke("create-order", { body: { ...body, service_id: "tenant" } });
ok(!!soon.error, "coming-soon service can't be booked");
const anonC = createClient(URL, ANON, { auth: { persistSession: false } });
const noauth = await anonC.functions.invoke("create-order", { body });
ok(noauth.error && noauth.response?.status === 401, "signed-out call is refused");

const bk = await a.from("bookings").select("*").eq("ref", co.data.ref).single();
ok(bk.data.status === "awaiting_payment" && bk.data.focus.length === 1, "booking saved awaiting payment, bad focus item dropped");

// retry returns same order
const retry = await a.functions.invoke("create-order", { body: { retry_ref: co.data.ref } });
ok(retry.data?.order_id === co.data.order_id, "pay-again reuses the same order");

// verify-payment: bad signature
const badv = await a.functions.invoke("verify-payment", { body: { razorpay_order_id: co.data.order_id, razorpay_payment_id: "pay_123", razorpay_signature: "deadbeef" } });
ok(!!badv.error, "wrong signature is refused");
const sig = crypto.createHmac("sha256", "local_mock_secret").update(co.data.order_id + "|pay_123").digest("hex");
const bv = await b.functions.invoke("verify-payment", { body: { razorpay_order_id: co.data.order_id, razorpay_payment_id: "pay_123", razorpay_signature: sig } });
ok(!!bv.error, "another owner can't confirm someone's payment");
const v = await a.functions.invoke("verify-payment", { body: { razorpay_order_id: co.data.order_id, razorpay_payment_id: "pay_123", razorpay_signature: sig } });
ok(v.data?.ok, "correct signature marks it paid");
const bk2 = await a.from("bookings").select("status, razorpay_payment_id").eq("ref", co.data.ref).single();
ok(bk2.data.status === "paid" && bk2.data.razorpay_payment_id === "pay_123", "status is now paid");
const retry2 = await a.functions.invoke("create-order", { body: { retry_ref: co.data.ref } });
ok(!!retry2.error, "can't pay twice");

// webhook
const co2 = await a.functions.invoke("create-order", { body });
const evt = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_hook", order_id: co2.data.order_id } } } });
const wsBad = await fetch(URL + "/functions/v1/razorpay-webhook", { method: "POST", headers: { "X-Razorpay-Signature": "nope" }, body: evt });
ok(wsBad.status === 400, "webhook with wrong signature refused");
const ws = await fetch(URL + "/functions/v1/razorpay-webhook", { method: "POST", headers: { "X-Razorpay-Signature": crypto.createHmac("sha256", "local_webhook_secret").update(evt).digest("hex") }, body: evt });
const bk3 = await a.from("bookings").select("status").eq("ref", co2.data.ref).single();
ok(ws.status === 200 && bk3.data.status === "paid", "webhook marks the second booking paid");

// Owner can't change booking status
const st = await a.from("bookings").update({ status: "report_ready" }).eq("ref", co.data.ref).select();
ok(st.data?.length === 0 || !!st.error, "owner can't change booking status");

// Admin: sees all, writes report draft, owner can't see draft, publish, owner sees, status flips
const all = await boss.from("bookings").select("id, ref, owner_id");
ok(all.data?.length === 2, "admin sees every booking");
const bid = bk.data.id;
const rep = await boss.from("reports").upsert({ booking_id: bid, headline: "Mostly fine", summary: "One damp patch.", findings: [{ s: "watch", t: "Damp, bedroom 2" }] }).select();
ok(!rep.error, "admin saves a draft report");
const draft = await a.from("reports").select("*");
ok(draft.data?.length === 0, "owner can't see the draft");
const up = await boss.storage.from("inspection-videos").upload(`${bid}/walkthrough.mp4`, new Blob([new Uint8Array(1000)], { type: "video/mp4" }), { contentType: "video/mp4" });
ok(!up.error, "admin uploads a video " + (up.error?.message ?? ""));
const ownerEarly = await a.storage.from("inspection-videos").createSignedUrl(`${bid}/walkthrough.mp4`, 600);
ok(!!ownerEarly.error, "owner can't open the video before publishing");
await boss.from("reports").update({ video_path: `${bid}/walkthrough.mp4`, published_at: new Date().toISOString() }).eq("booking_id", bid);
const pub = await a.from("reports").select("*");
ok(pub.data?.length === 1 && pub.data[0].headline === "Mostly fine", "owner sees the published report");
const sv = await a.storage.from("inspection-videos").createSignedUrl(`${bid}/walkthrough.mp4`, 600);
ok(!!sv.data?.signedUrl, "owner gets a link to their own video");
const bv2 = await b.storage.from("inspection-videos").createSignedUrl(`${bid}/walkthrough.mp4`, 600);
ok(!!bv2.error, "another owner can't open it");
const bk4 = await a.from("bookings").select("status").eq("ref", co.data.ref).single();
ok(bk4.data.status === "report_ready", "booking moves to report ready");
const aUp = await a.storage.from("inspection-videos").upload(`${bid}/x.mp4`, new Blob([new Uint8Array(10)]), { contentType: "video/mp4" });
ok(!!aUp.error, "owner can't upload videos");
const wl = await a.from("waitlist").insert({ service_id: "tenant" });
ok(!wl.error, "owner joins a waitlist");
