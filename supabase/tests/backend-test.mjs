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
// 2 BHK with 2 bathrooms (6 rooms), 900 sq ft, a pin code with no listed rate (citywide ₹6,950)
const place = await a.from("properties").insert({ label: "Flat 2C", locality: "Dum Dum", key_holder: "Caretaker", bedrooms: 2, bathrooms: 2, carpet_sqft: 900, pincode: "700028", floor_no: 3 }).select().single();
ok(!place.error, "owner adds a place");
const bSees = await b.from("properties").select("*");
ok(bSees.data?.length === 0, "another owner can't see it");
const bHijack = await b.from("properties").insert({ label: "x", bedrooms: 1, bathrooms: 1, carpet_sqft: 500, pincode: "700001", owner_id: (await a.auth.getUser()).data.user.id });
ok(!!bHijack.error, "can't add a place for someone else");

// Direct booking insert must fail
const direct = await a.from("bookings").insert({ ref: "X1", owner_id: (await a.auth.getUser()).data.user.id, property_id: place.data.id, service_id: "inspection", visit_date: "2027-01-10", time_slot: "12 – 3 pm", amount_paise: 100 });
ok(!!direct.error, "owner can't insert a booking with their own price");

// create-order
const d = new Date(Date.now() + 5.5 * 3600e3 + 3 * 86400e3).toISOString().slice(0, 10);
const body = { service_id: "inspection", property_id: place.data.id, visit_date: d, time_slot: "12 – 3 pm", key_holder_kind: "Neighbour", key_contact_name: "Bikash", key_contact_phone: "+91 98300 00000", focus: ["Damp or seepage", "bogus"], notes: "Check bedroom 2", summary_language: "Bengali" };
const co = await a.functions.invoke("create-order", { body });
ok(co.data?.order_id?.startsWith("order_") && co.data.amount === 149900 && co.data.visit_no === 1 && co.data.key_id === "rzp_test_localmock", "first booking is a ₹1,499 introductory Razorpay order " + JSON.stringify(co.data ?? co.error?.message));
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

// ---------- Pricing ----------
const aid = (await a.auth.getUser()).data.user.id;
const q1 = await a.rpc("quote_inspection", { p_property: place.data.id });
ok(q1.data?.visit_no === 3 && q1.data.intro && q1.data.amount_paise === 149900 && q1.data.intro_left_after === 2, "quote: 3rd inspection, ₹1,499, 2 introductory left after " + JSON.stringify(q1.data && [q1.data.visit_no, q1.data.amount_paise, q1.data.intro_left_after] || q1.error?.message));
ok(q1.data?.after_intro_paise === 258000 && q1.data.rooms === 6 && Number(q1.data.multiplier) === 1.2 && q1.data.rate_source === "citywide", "after the first 5 this place costs ₹2,580 (6 rooms, 900 sq ft, ×1.2 citywide)");
const qb = await b.rpc("quote_inspection", { p_property: place.data.id });
ok(!!qb.error, "another owner can't get a quote for someone's place");
const nv = await a.rpc("next_visit_no", { p_owner: aid });
ok(!!nv.error, "owners can't call the internal visit counter");
const qp = await a.rpc("quote_place", { p_property: place.data.id });
ok(!!qp.error, "owners can't call the server-only quote");
const setA = await a.from("pricing_settings").update({ intro_price_paise: 100 }).eq("id", 1).select();
ok(setA.data?.length === 0 || !!setA.error, "owner can't change prices");
const rateA = await a.from("area_rates").insert({ pincode: "700028", rate_per_sqft: 600 });
ok(!!rateA.error, "owner can't add an area rate");

// Use up the introductory visits: bookings 1 and 2 are paid; add three more and mark them paid.
for (let i = 0; i < 3; i++) {
  const r = await a.functions.invoke("create-order", { body });
  await admin.from("bookings").update({ status: "paid" }).eq("ref", r.data.ref);
}
const q6 = await a.rpc("quote_inspection", { p_property: place.data.id });
ok(q6.data?.visit_no === 6 && !q6.data.intro && q6.data.amount_paise === 258000, "6th inspection is priced by size and value: ₹2,580");
const co6 = await a.functions.invoke("create-order", { body });
ok(co6.data?.amount === 258000 && co6.data.visit_no === 6, "create-order charges ₹2,580 for the 6th");
const b6 = await admin.from("bookings").select("*").eq("ref", co6.data.ref).single();
ok(b6.data.inspector_paise === 77400 && b6.data.price_detail.formula_paise === 258000, "booking keeps the breakdown and the inspector's 30% (₹774)");
const holdQ = await a.rpc("quote_inspection", { p_property: place.data.id });
ok(holdQ.data?.visit_no === 7, "an unpaid booking from the last 2 hours counts toward the visit number");

// Admin edits a rate: Salt Lake-style rate for this pin moves it to ×1.5
const rateB = await boss.from("area_rates").upsert({ pincode: "700028", locality: "Dum Dum", rate_per_sqft: 17500 });
ok(!rateB.error, "admin adds an area rate");
const qr = await a.rpc("quote_inspection", { p_property: place.data.id });
ok(qr.data?.amount_paise === 322500 && qr.data.rate_source === "pincode", "new rate changes new quotes: ₹3,225 at ×1.5");
const setB = await boss.from("pricing_settings").update({ base_paise: 60000 }).eq("id", 1).select();
ok(setB.data?.length === 1, "admin changes the base price");
await boss.from("pricing_settings").update({ base_paise: 50000 }).eq("id", 1);
await boss.from("area_rates").delete().eq("pincode", "700028");

// On-site count: the inspector finds 3 bathrooms and 1,000 sq ft on the 6th visit
const own = await a.rpc("apply_onsite_count", { p_booking: b6.data.id, p_bedrooms: 2, p_living: 1, p_kitchens: 1, p_bathrooms: 3, p_sqft: 1000, p_update_place: true });
ok(!!own.error, "owner can't record an on-site count");
const adj = await boss.rpc("apply_onsite_count", { p_booking: b6.data.id, p_bedrooms: 2, p_living: 1, p_kitchens: 1, p_bathrooms: 3, p_sqft: 1000, p_update_place: true });
ok(adj.data?.adjusted_amount_paise === 288000 && adj.data.adjustment_paise === 30000 && adj.data.inspector_paise === 86400, "on-site count (7 rooms, 1,000 sq ft) gives ₹2,880: a ₹300 top-up, inspector ₹864 " + JSON.stringify(adj.data ?? adj.error?.message));
const pl2 = await a.from("properties").select("rooms, carpet_sqft").eq("id", place.data.id).single();
ok(pl2.data.rooms === 7 && pl2.data.carpet_sqft === 1000, "the owner's place is corrected");
const ob = await a.from("bookings").select("adjustment_paise, onsite_detail").eq("id", b6.data.id).single();
ok(ob.data.adjustment_paise === 30000 && ob.data.onsite_detail.bathrooms === 3, "owner sees the top-up on their booking");
// An introductory visit keeps its flat price whatever the count
const intro = await admin.from("bookings").select("id").eq("ref", co.data.ref).single();
const adjI = await boss.rpc("apply_onsite_count", { p_booking: intro.data.id, p_bedrooms: 4, p_living: 1, p_kitchens: 1, p_bathrooms: 4, p_sqft: 2000, p_update_place: false });
ok(adjI.data?.adjustment_paise === 0, "an introductory visit has no top-up");

// Retry after the visit number changed: an old unpaid booking is repriced
const co7 = await a.functions.invoke("create-order", { body });
await admin.from("bookings").update({ created_at: new Date(Date.now() - 3 * 3600e3).toISOString() }).eq("ref", co7.data.ref);
await admin.from("bookings").update({ status: "cancelled" }).eq("ref", co6.data.ref);
const before = await admin.from("bookings").select("amount_paise, visit_no").eq("ref", co7.data.ref).single();
const rt = await a.functions.invoke("create-order", { body: { retry_ref: co7.data.ref } });
ok(before.data.visit_no === 7 && rt.data?.visit_no === 6 && rt.data.repriced === false, "pay-again works out the visit number again (7th became 6th)");
