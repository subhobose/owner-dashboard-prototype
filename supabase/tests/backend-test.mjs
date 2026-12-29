// Backend checks against a local Supabase stack (supabase start + functions serve with a mock Razorpay).
// Run from a folder with @supabase/supabase-js installed: ANON=<anon key> SERVICE=<service key> node backend-test.mjs
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
const URL = "http://127.0.0.1:54321";
const ANON = process.env.ANON, SERVICE = process.env.SERVICE;
const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
const ok = (c, m) => console.log((c ? "PASS " : "FAIL ") + m);
const pdf = () => new Blob([new Uint8Array(200)], { type: "application/pdf" });
// An owner uploads the deed, the tax bill and an ID for a place and sends the papers.
async function sendPapers(client, uid, placeId, extra = {}) {
  const paths = {};
  for (const k of ["deed", "tax", "id", "bill", "deednames"]) {
    paths[k] = `${uid}/${placeId}/${Date.now()}-${k}.pdf`;
    const up = await client.storage.from("ownership-docs").upload(paths[k], pdf(), { contentType: "application/pdf" });
    if (up.error) throw up.error;
  }
  return client.rpc("submit_ownership", { p_property: placeId, p_municipality: "kmc", p_municipality_other: null, p_holding: "1101 2345 6789",
    p_bill_path: paths.bill, p_consumer_no: "1234 5678 901", p_supplier: "cesc", p_deed_no: "I-04512", p_deed_year: 2014,
    p_deed_office: "A.D.S.R. Alipore", p_deed_path: paths.deed, p_tax_path: paths.tax, p_id_path: paths.id, p_id_kind: "passport",
    p_extra_path: null, p_declare: true, p_deed_names_path: paths.deednames, ...extra });
}
// The admin records the checks and approves the place. Looking the deed up online is optional now.
async function approve(client, placeId) {
  await client.from("ownership_reviews").upsert({ property_id: placeId, deed_name_match: true, deed_found: false, no_later_sale: false, kmc_match: true, bill_match: true, id_match: true,
    name_on_id: "A Owner", name_on_deed: "A Owner", name_on_tax: "A Owner" }, { onConflict: "property_id" });
  return client.rpc("review_ownership", { p_property: placeId, p_decision: "verified", p_note: null });
}
// The admin fills in an inspector's vetting checklist.
const vetRow = (id, more = {}) => ({ inspector_id: id, met_on: "2026-11-01", aadhaar_checked_on: "2026-11-01", aadhaar_last4: "1234",
  police_status: "applied", ...more });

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
// The ₹750 launch price starts switched off (free first inspections go by code). The older checks below
// switch it on to test it; the code checks at the end switch it off again.
const st0 = (await admin.from("pricing_settings").select("first_offer").eq("id", 1).single()).data;
ok(st0?.first_offer === false, "the ₹750 launch price is switched off to start");
await admin.from("pricing_settings").update({ first_offer: true }).eq("id", 1);
// The introductory price covers 3 inspections now. The checks below were written for 5, so they set 5 to keep testing the same path.
const iv0 = (await admin.from("pricing_settings").select("intro_visits").eq("id", 1).single()).data;
ok(iv0?.intro_visits === 3, "the ₹1,499 introductory price covers each owner's first 3 inspections");
await admin.from("pricing_settings").update({ intro_visits: 5 }).eq("id", 1);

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
const body = { service_id: "inspection", property_id: place.data.id, visit_date: d, time_slot: "12 – 3 pm", key_holder_kind: "Neighbour", key_contact_name: "Bikash", key_contact_phone: "+91 98300 00000", focus: ["Damp or seepage", "Pests and birds", "bogus"], notes: "Check bedroom 2", summary_language: "Bengali", declare_version: "booking-2026-12-29" };
// Booking opens only once the admin has checked the place.
const setSt = async (id, st) => { const r = await admin.from("properties").update({ ownership_status: st }).eq("id", id).select(); if (r.error || !r.data?.length) throw new Error("setSt " + st + ": " + (r.error?.message ?? "no row")); };
const notChecked = await a.functions.invoke("create-order", { body });
let ncMsg = ""; try { ncMsg = (await notChecked.error.context.json()).error; } catch (e) {}
ok(notChecked.error?.context?.status === 400 && /once your place is verified/.test(ncMsg), "a place that isn't verified can't be booked: " + ncMsg);
await setSt(place.data.id, "verified");
const noPromises = await a.functions.invoke("create-order", { body: { ...body, declare_version: undefined } });
let npMsg = ""; try { npMsg = (await noPromises.error.context.json()).error; } catch (e) {}
ok(noPromises.error?.context?.status === 400 && /Tick the three boxes/.test(npMsg), "a booking needs the promises ticked: " + npMsg);
ok((await a.functions.invoke("create-order", { body: { ...body, declare_version: "booking-old" } })).error?.context?.status === 400, "an old version of the promises isn't enough");
const co = await a.functions.invoke("create-order", { body });
ok(co.data?.order_id?.startsWith("order_") && co.data.amount === 75000 && co.data.visit_no === 1 && co.data.key_id === "rzp_test_localmock", "first booking is a ₹750 launch-offer Razorpay order " + JSON.stringify(co.data ?? co.error?.message));
const coRow = (await admin.from("bookings").select("inspector_paise, free_offer, price_detail, declared_version, declared_at").eq("ref", co.data.ref).single()).data;
ok(coRow.declared_version === "booking-2026-12-29" && !!coRow.declared_at, "the booking keeps which promises were ticked, and when");
ok(coRow.inspector_paise === 50000 && coRow.free_offer === false && coRow.price_detail.offer === true, "launch-offer visit: sakha gets the fixed ₹500, not a free booking");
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
ok(bk.data.status === "awaiting_payment" && bk.data.focus.join() === "Damp or seepage,Pests and birds", "booking saved awaiting payment, a new focus item kept, a bad one dropped");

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
ok(b6.data.inspector_paise === 50000 && b6.data.price_detail.formula_paise === 258000, "booking keeps the breakdown and the sakha's fixed ₹500");
const holdQ = await a.rpc("quote_inspection", { p_property: place.data.id });
ok(holdQ.data?.visit_no === 7, "an unpaid booking from the last 2 hours counts toward the visit number");

// Lowest price: a 300 sq ft studio (3 rooms) works out to ₹1,250, so it's charged ₹1,499
const studio = await a.from("properties").insert({ label: "Studio 1A", locality: "Dum Dum", bedrooms: 1, living_rooms: 0, kitchens: 1, bathrooms: 1, carpet_sqft: 300, pincode: "700028" }).select().single();
ok(!studio.error, "owner adds a small studio " + (studio.error?.message ?? ""));
const qs = await a.rpc("quote_inspection", { p_property: studio.data?.id });
ok(qs.data && !qs.data.intro && qs.data.formula_paise === 125000 && qs.data.amount_paise === 149900 && qs.data.floored === true && qs.data.min_price_paise === 149900 && qs.data.after_intro_floored === true,
  "after the first 5, a studio that works out to ₹1,250 is charged the ₹1,499 lowest price " + JSON.stringify(qs.data && [qs.data.formula_paise, qs.data.amount_paise, qs.data.floored] || qs.error?.message));
ok(q6.data?.floored === false && q6.data.min_price_paise === 149900, "a bigger place isn't affected by the lowest price");
const minA = await a.from("pricing_settings").update({ min_price_paise: 100 }).eq("id", 1).select();
ok(minA.data?.length === 0 || !!minA.error, "owner can't lower the lowest price");
await boss.from("pricing_settings").update({ min_price_paise: 120000 }).eq("id", 1);
const qs2 = await a.rpc("quote_inspection", { p_property: studio.data?.id });
ok(qs2.data?.amount_paise === 125000 && qs2.data.floored === false, "admin can change the lowest price: at ₹1,200 the studio costs ₹1,250");
await boss.from("pricing_settings").update({ min_price_paise: 149900 }).eq("id", 1);
await a.from("properties").delete().eq("id", studio.data?.id);

// Admin edits a rate: Salt Lake-style rate for this pin moves it to ×1.5
const rateB = await boss.from("area_rates").upsert({ pincode: "700028", locality: "Dum Dum", rate_per_sqft: 17500 });
ok(!rateB.error, "admin adds an area rate");
const qreq = await a.rpc("quote_inspection", { p_property: place.data.id });
ok(qreq.data?.amount_paise === 322500 && qreq.data.rate_source === "pincode", "new rate changes new quotes: ₹3,225 at ×1.5");
const setB = await boss.from("pricing_settings").update({ base_paise: 60000 }).eq("id", 1).select();
ok(setB.data?.length === 1, "admin changes the base price");
await boss.from("pricing_settings").update({ base_paise: 50000 }).eq("id", 1);
await boss.from("area_rates").delete().eq("pincode", "700028");

// On-site count: the inspector finds 3 bathrooms and 1,000 sq ft on the 6th visit
const own = await a.rpc("apply_onsite_count", { p_booking: b6.data.id, p_bedrooms: 2, p_living: 1, p_kitchens: 1, p_bathrooms: 3, p_sqft: 1000, p_update_place: true });
ok(!!own.error, "owner can't record an on-site count");
const adjS = await boss.rpc("apply_onsite_count", { p_booking: b6.data.id, p_bedrooms: 1, p_living: 0, p_kitchens: 1, p_bathrooms: 1, p_sqft: 300, p_update_place: false });
ok(adjS.data?.adjusted_amount_paise === 149900 && adjS.data.adjustment_paise === -108100, "an on-site count can't take a later visit below ₹1,499 " + JSON.stringify(adjS.data ?? adjS.error?.message));
const adj = await boss.rpc("apply_onsite_count", { p_booking: b6.data.id, p_bedrooms: 2, p_living: 1, p_kitchens: 1, p_bathrooms: 3, p_sqft: 1000, p_update_place: true });
ok(adj.data?.adjusted_amount_paise === 288000 && adj.data.adjustment_paise === 30000 && adj.data.inspector_paise === 50000, "on-site count (7 rooms, 1,000 sq ft) gives ₹2,880: a ₹300 top-up, sakha still ₹500 " + JSON.stringify(adj.data ?? adj.error?.message));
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

// ---------- Visit safeguards ----------
const tz = await a.from("profiles").update({ time_zone: "America/New_York" }).eq("id", aid).select().single();
ok(tz.data?.time_zone === "America/New_York", "owner saves their time zone");
const selfOk = await a.from("properties").update({ ownership_status: "verified" }).eq("id", place.data.id).select();
ok(!!selfOk.error || selfOk.data?.length === 0, "owner can't mark their own proof of ownership as checked");
const selfIns = await a.from("properties").insert({ label: "y", bedrooms: 1, bathrooms: 1, carpet_sqft: 500, pincode: "700001", ownership_status: "verified" });
ok(!!selfIns.error, "owner can't add a place already marked checked");
const codes = await a.from("bookings").select("visit_code");
ok(codes.data.length > 3 && codes.data.every((x) => /^\d{4} \d{4}$/.test(x.visit_code)) && new Set(codes.data.map((x) => x.visit_code)).size === codes.data.length,
  "every booking gets its own 8-digit PIN like " + codes.data[0]?.visit_code);
const setCode = await a.from("bookings").update({ visit_code: "1111 2222", live_link: "https://x.test" }).eq("ref", co.data.ref).select();
ok(!!setCode.error || setCode.data?.length === 0, "owner can't change the visit code or live link");
const fake = await a.functions.invoke("create-order", { body: { ...body, visit_code: "FAKE 00" } });
const fakeB = await admin.from("bookings").select("visit_code").eq("ref", fake.data.ref).single();
ok(fakeB.data.visit_code !== "FAKE 00", "the browser can't choose the visit code");
await admin.from("bookings").update({ status: "cancelled" }).eq("ref", fake.data.ref);
const spare = await a.functions.invoke("create-order", { body: { ...body, key_holder_kind: "mamaBARI holds my spare key", key_contact_name: "", key_contact_phone: "" } });
ok(!!spare.data?.order_id, "with our spare key, no contact at the place is needed");
await admin.from("bookings").update({ status: "cancelled" }).eq("ref", spare.data.ref);
const noContact = await a.functions.invoke("create-order", { body: { ...body, key_contact_name: "" } });
ok(!!noContact.error, "otherwise the key holder's name and phone are needed");
const noKind = await a.functions.invoke("create-order", { body: { ...body, key_holder_kind: "Someone" } });
ok(!!noKind.error, "an unknown key holder type is refused");

// Proof of ownership
const doc = new Blob([new Uint8Array(200)], { type: "application/pdf" });
const bid2 = (await b.auth.getUser()).data.user.id;
const wrongFolder = await b.storage.from("ownership-docs").upload(`${aid}/${place.data.id}/x.pdf`, doc, { contentType: "application/pdf" });
ok(!!wrongFolder.error, "another owner can't upload into someone's folder");
const bPlace = await b.from("properties").insert({ label: "B flat", bedrooms: 1, bathrooms: 1, carpet_sqft: 500, pincode: "700001" }).select().single();
const crossPlace = await a.storage.from("ownership-docs").upload(`${aid}/${bPlace.data.id}/x.pdf`, doc, { contentType: "application/pdf" });
ok(!!crossPlace.error, "an owner can't upload proof for someone else's place");
const docPath = `${aid}/${place.data.id}/${Date.now()}-tax.pdf`;
const upDoc = await a.storage.from("ownership-docs").upload(docPath, doc, { contentType: "application/pdf" });
ok(!upDoc.error, "owner uploads proof of ownership " + (upDoc.error?.message ?? ""));
const badAttach = await a.rpc("attach_ownership_doc", { p_property: place.data.id, p_path: `${aid}/${place.data.id}/missing.pdf` });
ok(!!badAttach.error, "can't attach a file that wasn't uploaded");
const bAttach = await b.rpc("attach_ownership_doc", { p_property: place.data.id, p_path: docPath });
ok(!!bAttach.error, "another owner can't attach proof to someone's place");
const att = await a.rpc("attach_ownership_doc", { p_property: place.data.id, p_path: docPath });
ok(!!att.error, "the old one-file proof is retired");
ok(!!(await b.storage.from("ownership-docs").createSignedUrl(docPath, 60)).error, "another owner can't open it");
ok(!!(await boss.storage.from("ownership-docs").createSignedUrl(docPath, 60)).data?.signedUrl, "admin can open it");

await setSt(place.data.id, "none");   // back to unchecked, for the papers checks below
// The place's papers
const badNo = await sendPapers(a, aid, place.data.id, { p_holding: "12345" });
ok(!!badNo.error, "a KMC assessee number without 12 digits is refused");
ok(!!(await sendPapers(a, aid, place.data.id, { p_municipality: "howrah" })).error, "the municipality has to be one of the choices");
ok(/which municipality/.test((await sendPapers(a, aid, place.data.id, { p_municipality: "other", p_holding: "12/A" })).error?.message || ""), "Other needs the municipality's name");
ok(/consumer number/.test((await sendPapers(a, aid, place.data.id, { p_consumer_no: "12" })).error?.message || ""), "the electricity consumer number is needed");
ok(/electricity bill/.test((await sendPapers(a, aid, place.data.id, { p_bill_path: null })).error?.message || ""), "the electricity bill is needed");
ok(!!(await sendPapers(a, aid, place.data.id, { p_supplier: "tata" })).error, "the electricity supplier has to be one of the choices");
const noDecl = await sendPapers(a, aid, place.data.id, { p_declare: false });
ok(!!noDecl.error, "the declaration has to be ticked");
const bPapers = await sendPapers(a, aid, place.data.id, { p_property: bPlace.data.id });
ok(!!bPapers.error, "an owner can't send papers for someone else's place");
const missing = await sendPapers(a, aid, place.data.id, { p_tax_path: `${aid}/${place.data.id}/missing.pdf` });
ok(!!missing.error, "can't send a file that wasn't uploaded");
const sent = await sendPapers(a, aid, place.data.id);
const pls = (await a.from("properties").select("*").eq("id", place.data.id).single()).data;
ok(pls.municipality === "kmc" && pls.holding_no === "110123456789" && pls.assessment_no === "110123456789" && pls.elec_consumer_no === "12345678901" && pls.elec_supplier === "cesc" && !!pls.elec_bill_path, "the municipality, holding number and electricity bill are saved");
ok(sent.data === "uploaded" && pls.ownership_status === "uploaded" && pls.kmc_assessee_no === "110123456789" && pls.deed_year === 2014 && !!pls.owner_declared_at,
  "owner sends the papers and they wait to be checked " + (sent.error?.message ?? ""));
const selfNo = await a.from("properties").update({ kmc_assessee_no: "999999999999" }).eq("id", place.data.id).select();
ok(!!selfNo.error || selfNo.data?.length === 0, "owner can't change the papers outside the form");
ok(!!(await a.from("ownership_reviews").select("*")).error || (await a.from("ownership_reviews").select("*")).data.length === 0, "owners can't see the admin's checks");
ok(!!(await a.rpc("review_ownership", { p_property: place.data.id, p_decision: "verified" })).error, "owner can't approve their own place");
const tooSoon = await boss.rpc("review_ownership", { p_property: place.data.id, p_decision: "verified" });
ok(!!tooSoon.error, "approving needs the checks ticked first (" + (tooSoon.error?.message ?? "no error") + ")");
const noNote = await boss.rpc("review_ownership", { p_property: place.data.id, p_decision: "rejected", p_note: "" });
ok(!!noNote.error, "asking for more needs a note to the owner");
const more = await boss.rpc("review_ownership", { p_property: place.data.id, p_decision: "rejected", p_note: "Please send the mutation certificate." });
const plm = (await a.from("properties").select("ownership_status, ownership_note").eq("id", place.data.id).single()).data;
ok(more.data === "rejected" && plm.ownership_status === "rejected" && plm.ownership_note === "Please send the mutation certificate.", "admin asks for more and the owner sees the note");
const resent = await sendPapers(a, aid, place.data.id);
ok(resent.data === "uploaded", "owner sends them again");
{
  await boss.from("ownership_reviews").upsert({ property_id: place.data.id, deed_name_match: true, deed_found: true, no_later_sale: true, kmc_match: true, bill_match: false, id_match: true,
    name_on_id: "A Owner", name_on_deed: "A Owner", name_on_tax: "A Owner" }, { onConflict: "property_id" });
  const noBill = await boss.rpc("review_ownership", { p_property: place.data.id, p_decision: "verified", p_note: null });
  ok(/Electricity bill matches/.test(noBill.error?.message || ""), "with an electricity bill sent, approving needs the bill ticked too (" + (noBill.error?.message ?? "no error") + ")");
}
{
  await boss.from("ownership_reviews").upsert({ property_id: place.data.id, deed_name_match: false, deed_found: true, no_later_sale: true, kmc_match: true, bill_match: true, id_match: true,
    name_on_id: "A Owner", name_on_deed: "A Owner", name_on_tax: "A Owner" }, { onConflict: "property_id" });
  const noNameTick = await boss.rpc("review_ownership", { p_property: place.data.id, p_decision: "verified", p_note: null });
  ok(/Deed names the owner/.test(noNameTick.error?.message || ""), "Fully verified needs Deed names the owner ticked, even with the deed found online (" + (noNameTick.error?.message ?? "no error") + ")");
}
const rev = await approve(boss, place.data.id);
const plv = await a.from("properties").select("ownership_status, ownership_note").eq("id", place.data.id).single();
ok(rev.data === "verified" && plv.data.ownership_status === "verified" && !plv.data.ownership_note, "admin ticks the checks and approves the place " + (rev.error?.message ?? ""));
ok(!!(await sendPapers(a, aid, place.data.id)).error, "approved papers can't be swapped by the owner");

// Inspectors
ok(!!(await a.from("inspectors").insert({ name: "Fake" })).error, "owner can't add an inspector");
const ins = await boss.from("inspectors").insert({ name: "R. Das", police_verified_on: "2026-11-02" }).select().single();
ok(!ins.error, "admin adds an inspector");
const photoPath = `${ins.data.id}/face.jpg`;
const ph = await boss.storage.from("inspector-photos").upload(photoPath, new Blob([new Uint8Array(100)], { type: "image/jpeg" }), { contentType: "image/jpeg" });
await boss.from("inspectors").update({ photo_path: photoPath }).eq("id", ins.data.id);
ok(!ph.error, "admin uploads the inspector's photo");
ok((await a.from("inspectors").select("*")).data?.length === 0, "owner sees no inspectors before one is assigned to them");
const paidRef = co2.data.ref;
const unvetted = await boss.from("bookings").update({ inspector_id: ins.data.id }).eq("ref", paidRef).select();
ok(!!unvetted.error, "an inspector can't be assigned before their vetting is done (" + (unvetted.error?.message ?? "no error") + ")");
ok(ins.data.status === "applied", "a new sakha starts as Applied");
ok(!!(await boss.rpc("set_sakha_status", { p_inspector: ins.data.id, p_status: "verified" })).error, "Verified needs the checks saved first");
ok(!!(await a.from("inspector_vetting").insert(vetRow(ins.data.id))).error, "an owner can't fill in vetting");
await boss.from("inspector_vetting").upsert(vetRow(ins.data.id), { onConflict: "inspector_id" });
const stillApplied = await boss.from("bookings").update({ inspector_id: ins.data.id }).eq("ref", paidRef).select();
ok(!!stillApplied.error && /isn't Verified/.test(stillApplied.error.message), "checks saved but still Applied: not assignable (" + (stillApplied.error?.message ?? "no error") + ")");
ok(!!(await a.rpc("set_sakha_status", { p_inspector: ins.data.id, p_status: "verified" })).error, "an owner can't set a sakha's status");
ok(!!(await boss.rpc("set_sakha_status", { p_inspector: ins.data.id, p_status: "provisional" })).error, "there's no Provisional status any more");
const otherPlace = await a.from("properties").insert({ label: "Unchecked", bedrooms: 1, bathrooms: 1, carpet_sqft: 500, pincode: "700028" }).select().single();
const otherCo = { data: (await admin.from("bookings").insert({ ref: "MB-UNCHECKED", owner_id: aid, property_id: otherPlace.data.id, service_id: "inspection", visit_date: "2027-02-01", time_slot: "12 – 3 pm", amount_paise: 149900, status: "paid" }).select().single()).data };
const unchecked = await boss.from("bookings").update({ inspector_id: ins.data.id }).eq("ref", otherCo.data.ref).select();
ok(!!unchecked.error && /papers/.test(unchecked.error.message), "no inspector for a booking whose place isn't approved (" + (unchecked.error?.message ?? "no error") + ")");
const sneak = await admin.from("bookings").update({ inspector_id: ins.data.id }).eq("ref", otherCo.data.ref).select();
ok(!!sneak.error, "the database refuses it even from the server side");
await admin.from("bookings").update({ status: "cancelled" }).eq("ref", otherCo.data.ref);
const ver = await boss.rpc("set_sakha_status", { p_inspector: ins.data.id, p_status: "verified", p_note: "Met them and checked their Aadhaar" });
ok(ver.data?.status === "verified" && (await boss.rpc("inspector_level", { p_inspector: ins.data.id })).data === "solo", "police clearance only applied for: admin can still set them Verified and they can go alone " + (ver.error?.message ?? ""));
const assign = await boss.from("bookings").update({ inspector_id: ins.data.id, supervised_by: null, live_link: "https://meet.google.com/abc-defg-hij", visit_at: "2027-01-10T05:00:00Z", status: "scheduled" }).eq("ref", paidRef).select();
ok(assign.data?.length === 1, "admin assigns the inspector, the exact time and a live link " + (assign.error?.message ?? ""));
const badLink = await boss.from("bookings").update({ live_link: "javascript:alert(1)" }).eq("ref", paidRef);
ok(!!badLink.error, "a live link that isn't https is refused");
const seeIns = await a.from("inspectors").select("name, police_verified_on, status");
ok(seeIns.data?.length === 1 && seeIns.data[0].name === "R. Das" && seeIns.data[0].status === "verified", "owner sees the inspector on their booking, and that they're verified");
ok((await b.from("inspectors").select("*")).data?.length === 0, "another owner doesn't");
ok(!!(await a.storage.from("inspector-photos").createSignedUrl(photoPath, 60)).data?.signedUrl, "owner can see the inspector's photo");
ok(!!(await b.storage.from("inspector-photos").createSignedUrl(photoPath, 60)).error, "another owner can't");
const sched = await a.from("bookings").select("visit_at, live_link").eq("ref", paidRef).single();
ok(sched.data.live_link.startsWith("https://meet.google.com/") && sched.data.visit_at.startsWith("2027-01-10T05:00:00"), "owner sees the time and the live link");

// Inspector phone page and walkthrough videos (functions inspector-api and video-access, local S3)
await admin.storage.createBucket("visit-videos", { public: false }).catch(() => {});
const insApi = (key, action, extra = {}) =>
  fetch(URL + "/functions/v1/inspector-api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, action, ...extra }) })
    .then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
const vidApi = async (client, body) => { const r = await client.functions.invoke("video-access", { body }); return r.error ? { status: r.error.context?.status, data: await r.error.context?.json?.().catch(() => null) } : { status: 200, data: r.data }; };
ok((await vidApi(a, { action: "issue_link", inspector_id: ins.data.id })).status === 403, "an owner can't make an inspector link");
const link1 = await vidApi(boss, { action: "issue_link", inspector_id: ins.data.id });
ok(typeof link1.data?.key === "string" && link1.data.key.length >= 40, "admin makes the inspector's private phone link");
const linkRow = (await admin.from("inspector_links").select("*").eq("inspector_id", ins.data.id).single()).data;
ok(linkRow.key_hash === crypto.createHash("sha256").update(link1.data.key).digest("hex") && linkRow.link_key === link1.data.key, "the key's hash is kept, and the key itself for the inspector's messages");
const peek = [await boss.from("inspector_links").select("*"), await a.from("inspector_links").select("*")];
ok(peek.every((r) => !!r.error || !r.data?.length), "no browser can read inspector links, not even an admin's");
ok(!(await a.from("inspector_links").select("*")).data?.length && !(await boss.from("inspector_links").select("*")).data?.length, "no browser can read the link table, not even the admin's");
const lst = await boss.rpc("inspector_link_status");
ok(lst.data?.length === 1 && lst.data[0].inspector_id === ins.data.id && !("key_hash" in lst.data[0]), "admin sees who has a link, without the key");
ok(!!(await a.rpc("inspector_link_status")).error, "an owner can't");
ok((await insApi("x".repeat(43), "me")).status === 401, "a wrong key is refused");
const me = await insApi(link1.data.key, "me");
const myVisit = me.data?.visits?.find((x) => x.ref === paidRef);
ok(me.status === 200 && me.data.inspector.name === "R. Das" && me.data.inspector.photo && me.data.storage_ready === true, "inspector opens their page: name, photo, storage ready");
ok(myVisit && !("visit_code" in myVisit) && myVisit.door_verified_at === null && myVisit.properties?.label === "Flat 2C" && myVisit.key_contact_name === "Bikash", "they see the assigned visit with its place and key holder, but not the visit code " + JSON.stringify(myVisit && { place: myVisit.properties?.label }));
ok(!me.data.visits.some((x) => x.ref === co.data.ref), "visits not assigned to them aren't listed");
ok(!!(await admin.from("inspector_links").select("last_used_at").eq("inspector_id", ins.data.id).single()).data.last_used_at, "the link's last use is recorded");
const firstBid = (await admin.from("bookings").select("id").eq("ref", co.data.ref).single()).data.id;
const now = new Date().toISOString();
ok((await insApi(link1.data.key, "start", { booking_id: firstBid, mime: "video/mp4", started_at: now })).status === 403, "can't record a visit that isn't theirs");
// The door check: recording unlocks only with the code the owner reads out on the call
const paidCode = (await admin.from("bookings").select("visit_code").eq("ref", paidRef).single()).data.visit_code;
const wrongCode = paidCode.replace(/\d$/, (d) => String((+d + 1) % 10));
ok((await insApi(link1.data.key, "start", { booking_id: myVisit.id, mime: "video/mp4", started_at: now })).data?.error === "NOT_VERIFIED", "recording is refused before the door check");
const w1 = await insApi(link1.data.key, "verify", { booking_id: myVisit.id, code: wrongCode });
ok(w1.status === 400 && w1.data.error === "WRONG_CODE" && w1.data.tries_left === 4, "a wrong code is refused, with tries left " + JSON.stringify(w1.data));
ok((await insApi(link1.data.key, "verify", { booking_id: myVisit.id, code: "12" })).data?.error === "BAD_CODE", "a code that isn't 8 digits is refused");
ok((await insApi(link1.data.key, "verify", { booking_id: firstBid, code: paidCode })).status === 403, "they can't check in to a visit that isn't theirs");
ok(!!(await a.rpc("door_code_check", { p_booking: myVisit.id, p_inspector: ins.data.id, p_code: paidCode })).error, "an owner can't call the code check directly");
const v1 = await insApi(link1.data.key, "verify", { booking_id: myVisit.id, code: paidCode.replace(" ", "") });
ok(v1.status === 200 && v1.data.ok && v1.data.verified_at, "the right code checks them in " + JSON.stringify(v1.data));
const dv = (await admin.from("bookings").select("door_verified_at, door_verified_by, door_verified_how, door_code_tries").eq("ref", paidRef).single()).data;
ok(dv.door_verified_by === ins.data.id && dv.door_verified_how === "owner_code" && dv.door_code_tries === 1, "who checked in, how and when are recorded " + JSON.stringify(dv));
ok((await a.from("bookings").select("door_verified_at").eq("ref", paidRef).single()).data?.door_verified_at, "the owner sees when the inspector checked in");
ok((await insApi(link1.data.key, "verify", { booking_id: myVisit.id, code: paidCode })).data?.ok, "checking again is fine");
{
  const src = (await admin.from("bookings").select("owner_id, property_id").eq("ref", paidRef).single()).data;
  const lk = (await admin.from("bookings").insert({ ref: "MB-DOORLK", ...src, service_id: "inspection", visit_date: "2027-02-01", time_slot: "9 am – 12 pm",
    amount_paise: 0, status: "scheduled", inspector_id: ins.data.id }).select("id, visit_code").single()).data;
  let last;
  for (let i = 0; i < 5; i++) last = await insApi(link1.data.key, "verify", { booking_id: lk.id, code: "0000 0000" });
  ok(last.status === 423 && last.data.error === "LOCKED", "5 wrong codes lock it " + JSON.stringify(last.data));
  ok((await insApi(link1.data.key, "verify", { booking_id: lk.id, code: lk.visit_code })).status === 423, "once locked, even the right code waits for the office");
  ok(!!(await admin.from("bookings").select("door_code_locked_at").eq("id", lk.id).single()).data.door_code_locked_at, "the lock is on the booking for the admin to see");
  ok(!!(await a.rpc("door_code_unlock", { p_booking: lk.id })).error && !!(await a.rpc("door_admin_verify", { p_booking: lk.id })).error, "an owner can't unlock it or check the inspector in");
  ok(!(await boss.rpc("door_code_unlock", { p_booking: lk.id })).error && (await insApi(link1.data.key, "verify", { booking_id: lk.id, code: lk.visit_code })).data?.ok, "the admin unlocks it and the right code then works");
  await admin.from("bookings").update({ visit_date: "2027-02-02" }).eq("id", lk.id);
  ok((await admin.from("bookings").select("door_verified_at, door_code_tries").eq("id", lk.id).single()).data.door_verified_at === null, "moving the visit means checking in again");
  ok(!(await boss.rpc("door_admin_verify", { p_booking: lk.id })).error, "the admin can check the inspector in for the owner");
  const av = (await admin.from("bookings").select("door_verified_how, door_verified_admin, door_verified_by").eq("id", lk.id).single()).data;
  ok(av.door_verified_how === "admin" && av.door_verified_admin && av.door_verified_by === ins.data.id, "and that's recorded as the admin's check " + JSON.stringify(av));
  await admin.from("bookings").delete().eq("id", lk.id);
}
ok((await insApi(link1.data.key, "start", { booking_id: myVisit.id, mime: "text/html", started_at: now })).status === 400, "only video files");
const vs1 = await insApi(link1.data.key, "start", { booking_id: myVisit.id, mime: "video/mp4;codecs=avc1", started_at: now, lat: 22.6, lng: 88.4, accuracy: 12 });
ok(vs1.status === 200 && vs1.data.video_id && vs1.data.part_size === 8 * 1024 * 1024, "upload starts " + JSON.stringify(vs1.data));
ok(!(await a.from("visit_videos").select("*")).data?.length, "the owner doesn't see an unfinished upload");
const sg = await insApi(link1.data.key, "sign", { video_id: vs1.data.video_id, parts: [1, 2] });
ok(sg.data?.urls?.[1] && sg.data.urls[2] && !sg.data.urls[1].includes(link1.data.key), "the page gets signed part links");
const p1 = Buffer.alloc(5 * 1024 * 1024 + 7, 1), p2 = Buffer.alloc(1000, 2);
const put1 = await fetch(sg.data.urls[1], { method: "PUT", body: p1 });
const put2 = await fetch(sg.data.urls[2], { method: "PUT", body: p2 });
ok(put1.ok && put2.ok && put1.headers.get("etag") && put2.headers.get("etag"), "both parts upload straight to storage (" + put1.status + "," + put2.status + ")");
const done = await insApi(link1.data.key, "complete", { video_id: vs1.data.video_id, parts: [{ n: 1, etag: put1.headers.get("etag") }, { n: 2, etag: put2.headers.get("etag") }], duration_s: 61.4, ended_at: new Date(Date.now() + 1000).toISOString(), lat: 22.6001, lng: 88.4001, accuracy: 9 });
ok(done.data?.ok === true, "upload finishes " + JSON.stringify(done.data));
ok((await insApi(link1.data.key, "complete", { video_id: vs1.data.video_id, parts: [] })).data?.already === true, "finishing twice is harmless");
const vrow = (await admin.from("visit_videos").select("*").eq("id", vs1.data.video_id).single()).data;
ok(vrow.status === "ready" && Number(vrow.bytes) === p1.length + p2.length && vrow.duration_s === 61 && vrow.start_lat === 22.6 && vrow.end_accuracy_m === 9 && vrow.completed_at, "the recording is saved with its size, length, places and times");
ok((await admin.from("bookings").select("status").eq("id", myVisit.id).single()).data.status === "visited", "the booking moves to visited");
const ownV = await a.from("visit_videos").select("id, status, duration_s").eq("booking_id", myVisit.id);
ok(ownV.data?.length === 1 && ownV.data[0].status === "ready", "the owner sees the finished recording at once");
ok(!(await b.from("visit_videos").select("*")).data?.length, "another owner doesn't");
const play = await vidApi(a, { action: "play", video_id: vs1.data.video_id });
const got = play.data?.url ? await fetch(play.data.url) : null;
ok(got?.ok && (await got.arrayBuffer()).byteLength === p1.length + p2.length && play.data.mime === "video/mp4", "the owner plays it from storage any time");
ok((await vidApi(b, { action: "play", video_id: vs1.data.video_id })).status === 404, "another owner can't play it");
ok((await vidApi(boss, { action: "play", video_id: vs1.data.video_id })).status === 200, "the admin can");
const vs2 = await insApi(link1.data.key, "start", { booking_id: myVisit.id, mime: "video/webm", started_at: now });
await insApi(link1.data.key, "discard", { video_id: vs2.data.video_id });
ok((await admin.from("visit_videos").select("status").eq("id", vs2.data.video_id).single()).data.status === "discarded", "a recording can be dropped before it finishes");
ok((await insApi(link1.data.key, "sign", { video_id: vs2.data.video_id, parts: [1] })).status === 404, "and then takes no more parts");
const link2 = await vidApi(boss, { action: "issue_link", inspector_id: ins.data.id });
ok((await insApi(link1.data.key, "me")).status === 401 && (await insApi(link2.data.key, "me")).status === 200, "a new link replaces the old one, which stops working");
ok(!!(await boss.rpc("set_sakha_status", { p_inspector: ins.data.id, p_status: "paused" })).error, "pausing a sakha needs a note");
const paused = await boss.rpc("set_sakha_status", { p_inspector: ins.data.id, p_status: "paused", p_note: "On leave" });
ok(paused.data?.status === "paused" && (await insApi(link2.data.key, "me")).status === 401, "a paused sakha's link stops working");
ok(!!(await boss.from("inspectors").update({ active: true }).eq("id", ins.data.id)).error === false
  && (await admin.from("inspectors").select("active").eq("id", ins.data.id).single()).data.active === false, "ticking them active by hand doesn't undo the pause");
await boss.rpc("set_sakha_status", { p_inspector: ins.data.id, p_status: "verified", p_note: "Back from leave" });
ok((await insApi(link2.data.key, "me")).status === 200, "set back to Verified, the link works again");

// Free redo within 7 days of the report
ok(!!(await b.rpc("request_redo", { p_booking: bid, p_note: "x" })).error, "another owner can't ask for a redo");
ok(!!(await a.rpc("request_redo", { p_booking: bid, p_note: " " })).error, "a redo needs a note");
const redo = await a.rpc("request_redo", { p_booking: bid, p_note: "Second balcony not filmed" });
ok(!redo.error, "owner asks for a free redo " + (redo.error?.message ?? ""));
ok(!!(await a.rpc("request_redo", { p_booking: bid, p_note: "again" })).error, "only one redo per booking");
const bid3 = (await admin.from("bookings").select("id").eq("ref", paidRef).single()).data.id;
ok(!!(await a.rpc("request_redo", { p_booking: bid3, p_note: "x" })).error, "no redo before the report is out");
await boss.from("reports").upsert({ booking_id: bid3, headline: "Fine", published_at: new Date(Date.now() - 8 * 864e5).toISOString() });
ok(!!(await a.rpc("request_redo", { p_booking: bid3, p_note: "x" })).error, "no redo more than 7 days after the report");

// ---------- Repairs: interest only, and quote requests by email (beta) ----------
await boss.from("reports").update({ findings: [{ s: "watch", t: "Damp, bedroom 2", u: "soon", k: "waterproofing" }, { s: "ok", t: "Taps fine" }, { s: "bad", t: "Broken latch, balcony door" }] }).eq("booking_id", bid);
const ps = (await a.from("pricing_settings").select("quote_email").eq("id", 1).single()).data;
ok(/^[^@]+\+repairs@/.test(ps?.quote_email ?? ""), "quote requests have a placeholder address: " + ps?.quote_email);
ok(!!(await b.rpc("mark_repair_interest", { p_booking: bid, p_item: 0 })).error, "another owner can't mark interest on this report");
ok(!!(await a.rpc("mark_repair_interest", { p_booking: bid, p_item: 1 })).error, "an item marked fine can't be marked");
ok(!!(await a.rpc("mark_repair_interest", { p_booking: bid, p_item: 9 })).error, "only an item that's on the report");
ok(!(await a.rpc("mark_repair_interest", { p_booking: bid, p_item: 0 })).error, "owner says they'd want us to fix the damp");
ok(!(await a.rpc("mark_repair_interest", { p_booking: bid, p_item: 0 })).error, "tapping again is harmless");
ok(!(await a.rpc("mark_repair_interest", { p_booking: bid, p_item: 2 })).error, "and the latch");
const ri = (await admin.from("repair_interest").select("*").eq("booking_id", bid).order("item_no")).data;
ok(ri.length === 2 && ri[0].trade === "waterproofing" && ri[0].item_text === "Damp, bedroom 2" && ri[1].trade === "locksmith", "interest is saved once per item, with the report's trade or a guess: " + ri.map((x) => x.trade));
ok((await a.from("repair_interest").select("item_no")).data?.length === 2 && !(await b.from("repair_interest").select("item_no")).data?.length, "the owner sees their own taps, another owner doesn't");
ok(!!(await a.from("repair_interest").insert({ booking_id: bid, item_no: 1, property_id: ri[0].property_id, owner_id: ri[0].owner_id, item_level: "bad", item_text: "x", trade: "other" })).error, "the owner can't write interest directly");
ok((await boss.from("repair_interest").select("trade")).data?.length >= 2, "the admin sees every tap");
ok(!!(await a.rpc("send_quote_request", { p_booking: bid, p_items: [], p_body: "x" })).error, "a quote request needs at least one item");
ok(!!(await a.rpc("send_quote_request", { p_booking: bid, p_items: [1], p_body: "x" })).error, "only items to watch or fix");
ok(!!(await b.rpc("send_quote_request", { p_booking: bid, p_items: [0], p_body: "x" })).error, "another owner can't send one for this report");
ok(!!(await a.rpc("send_quote_request", { p_booking: bid3, p_items: [0], p_body: "x" })).error, "not before the report is out");
const qrq = await a.rpc("send_quote_request", { p_booking: bid, p_items: [0, 2], p_body: "Hello, please quote" });
ok(!qrq.error && !!qrq.data, "owner's quote request is noted " + (qrq.error?.message ?? ""));
const qreqRow = (await admin.from("repair_quote_requests").select("*").eq("id", qrq.data).single()).data;
ok(qreqRow.items.length === 2 && qreqRow.items[0].t === "Damp, bedroom 2" && qreqRow.items[0].k === "waterproofing" && qreqRow.items[1].k === "locksmith" && qreqRow.sent_to === ps.quote_email && qreqRow.body === "Hello, please quote", "it keeps the items from the report, the address and the text");
ok(qreqRow.subject === "mamaBARI repair quote request: " + (await admin.from("bookings").select("ref").eq("id", bid).single()).data.ref && qreqRow.reply_to && qreqRow.reply_to.includes("@"), "it keeps the subject with the booking ref, and the owner's address for replies: " + qreqRow.subject + " / " + qreqRow.reply_to);
const qn = (await admin.from("notifications").select("kind,dedupe_key,quote_request_id").eq("quote_request_id", qrq.data)).data;
ok(qn?.length === 1 && qn[0].kind === "repair_quote" && qn[0].dedupe_key === "repair_quote:" + qrq.data, "it's queued to be emailed");
ok(!!(await a.rpc("send_quote_request", { p_booking: bid, p_items: [0], p_body: "   " })).error, "an empty message isn't sent");
const qrq2 = await a.rpc("send_quote_request", { p_booking: bid, p_items: [0], p_body: "again" });
ok(qrq2.data === qrq.data, "a second tap within a minute doesn't send twice");
ok((await admin.from("notifications").select("id").eq("kind", "repair_quote")).data.length === 1, "and isn't queued twice");
await admin.from("repair_quote_requests").update({ created_at: new Date(Date.now() - 3600e3).toISOString() }).eq("owner_id", qreqRow.owner_id);
for (let k = 0; k < 4; k++) { await a.rpc("send_quote_request", { p_booking: bid, p_items: [0], p_body: "more " + k }); await admin.from("repair_quote_requests").update({ created_at: new Date(Date.now() - 3600e3).toISOString() }).eq("owner_id", qreqRow.owner_id); }
const qlim = await a.rpc("send_quote_request", { p_booking: bid, p_items: [0], p_body: "one too many" });
ok(!!qlim.error && /5 quote requests today/.test(qlim.error.message), "five a day at most: " + (qlim.error?.message ?? ""));
await admin.from("notifications").delete().eq("kind", "repair_quote");
await admin.from("repair_quote_requests").delete().eq("owner_id", qreqRow.owner_id).neq("id", qrq.data);
ok(!!(await a.from("pricing_settings").update({ quote_email: "me@example.test" }).eq("id", 1).select()).data?.length === false, "an owner can't change the quote address");
ok(!(await boss.from("pricing_settings").update({ quote_email: "repairs@example.test" }).eq("id", 1)).error, "the admin can");
ok(!!(await boss.from("pricing_settings").update({ quote_email: "not an email" }).eq("id", 1)).error, "it has to be an email address");
await boss.from("pricing_settings").update({ quote_email: ps.quote_email }).eq("id", 1);

// ---------- Launch offer: first-visit price, set by the admin ----------
const anonSt = await anonC.from("pricing_settings").select("first_offer, first_price_paise").eq("id", 1).single();
ok(anonSt.data?.first_offer === true && anonSt.data.first_price_paise === 75000, "landing page can read the offer: on at ₹750 " + JSON.stringify(anonSt.data ?? anonSt.error?.message));
ok(!!(await a.from("pricing_settings").update({ first_price_paise: 100 }).eq("id", 1).select()).data?.length === false, "owner can't change the first-visit price");
const c = await userClient("owner.c@example.test");
const cid = (await c.auth.getUser()).data.user.id;
const cPlace = await c.from("properties").insert({ label: "C flat", bedrooms: 2, bathrooms: 1, carpet_sqft: 800, pincode: "700028" }).select().single();
const cBody = { ...body, property_id: cPlace.data.id };
await boss.from("pricing_settings").update({ first_price_paise: 99900 }).eq("id", 1);
const qc = await c.rpc("quote_inspection", { p_property: cPlace.data.id });
ok(qc.data?.offer === true && qc.data.amount_paise === 99900 && qc.data.intro_left_after === 4, "admin changes the first-visit price and quotes follow it");
await boss.from("pricing_settings").update({ first_offer: false }).eq("id", 1);
const qOff = await c.rpc("quote_inspection", { p_property: cPlace.data.id });
ok(qOff.data?.offer === false && qOff.data.amount_paise === 149900, "offer switched off: the first visit costs the introductory ₹1,499");

// Price ₹0 makes the first visit free, with proof of ownership required
await boss.from("pricing_settings").update({ first_offer: true, first_price_paise: 0 }).eq("id", 1);
const qFree = await c.rpc("quote_inspection", { p_property: cPlace.data.id });
ok(qFree.data?.free === true && qFree.data.amount_paise === 0 && qFree.data.inspector_paise === 50000, "at ₹0 the first visit is free and the inspector still gets ₹500");
const noProof = await c.functions.invoke("create-order", { body: cBody });
ok(noProof.error?.context?.status === 400, "a free visit can't be booked before proof of ownership is uploaded");
const cDoc = `${cid}/${cPlace.data.id}/${Date.now()}-deed.pdf`;
await c.storage.from("ownership-docs").upload(cDoc, doc, { contentType: "application/pdf" });
await sendPapers(c, cid, cPlace.data.id);
const sentOnly = await c.functions.invoke("create-order", { body: cBody });
ok(sentOnly.error?.context?.status === 400, "with papers sent but not yet checked, the free visit can't be booked");
await setSt(cPlace.data.id, "verified");
const freeCo = await c.functions.invoke("create-order", { body: cBody });
ok(freeCo.data?.free === true && freeCo.data.amount === 0 && !freeCo.data.order_id, "with proof uploaded, the free visit is booked with no payment " + JSON.stringify(freeCo.data ?? freeCo.error?.message));
const fb = (await admin.from("bookings").select("*").eq("ref", freeCo.data.ref).single()).data;
ok(fb.status === "paid" && fb.free_offer && fb.amount_paise === 0 && !fb.razorpay_order_id, "free booking is confirmed, marked free, no Razorpay order");
const second = await c.functions.invoke("create-order", { body: cBody });
ok(second.data?.amount === 149900 && second.data.visit_no === 2, "the next booking is the 2nd visit at ₹1,499, not another free one");
// Emails to the owner at each step, and the sign-up promises
const cNotes = (await admin.from("notifications").select("subject").eq("kind", "owner_note").eq("owner_id", cid)).data ?? [];
ok(cNotes.some((n) => n.subject === "We've got your papers for C flat") && cNotes.some((n) => n.subject === "C flat is verified"),
  "the owner is emailed when their papers arrive and when the place is verified: " + cNotes.map((n) => n.subject).join(" | "));
await admin.from("bookings").update({ status: "cancelled" }).eq("ref", second.data.ref);
ok((await admin.from("notifications").select("subject").eq("kind", "owner_note").eq("owner_id", cid).like("subject", "%is cancelled")).data?.length === 1, "and when a booking is cancelled");
const selfTerms = await c.from("profiles").update({ owner_terms_at: new Date().toISOString(), owner_terms_version: "x" }).eq("id", cid).select().single();
ok(!selfTerms.data?.owner_terms_at, "an owner can't mark the sign-up promises ticked by writing them directly");
const acc = await c.rpc("accept_owner_terms", { p_version: "owner-2026-12-29" });
const cProf = (await admin.from("profiles").select("owner_terms_version, owner_terms_at").eq("id", cid).single()).data;
ok(!acc.error && cProf.owner_terms_version === "owner-2026-12-29" && !!cProf.owner_terms_at, "ticking the sign-up promises saves the version and the time " + (acc.error?.message ?? ""));
ok((await admin.from("notifications").select("id").eq("dedupe_key", "owner:welcome:" + cid)).data?.length === 1, "and queues a welcome email");
const dup = await admin.from("bookings").insert({ ref: "MB-DUPFREE", owner_id: cid, property_id: cPlace.data.id, service_id: "inspection", visit_date: "2027-02-01", time_slot: "12 – 3 pm", amount_paise: 0, free_offer: true, status: "paid" });
ok(!!dup.error, "the database refuses a second free visit for the same owner");
await setSt(cPlace.data.id, "uploaded");   // as if the admin set it back to Papers sent after the booking
const early2 = await boss.from("bookings").update({ status: "scheduled" }).eq("id", fb.id).select();
ok(!!early2.error, "admin can't schedule a free visit before checking the proof (" + (early2.error?.message ?? "no error") + ")");
const earlyAt = await boss.from("bookings").update({ visit_at: "2027-02-01T08:00:00Z" }).eq("id", fb.id).select();
ok(!!earlyAt.error, "nor set its visit time");
await approve(boss, cPlace.data.id);
const schedF = await boss.from("bookings").update({ status: "scheduled", visit_at: "2027-02-01T08:00:00Z" }).eq("id", fb.id).select();
ok(!schedF.error && schedF.data?.[0]?.status === "scheduled", "once the proof is checked, the free visit can be scheduled");
const adjF = await boss.rpc("apply_onsite_count", { p_booking: fb.id, p_bedrooms: 4, p_living: 2, p_kitchens: 1, p_bathrooms: 4, p_sqft: 2500, p_update_place: false });
ok(adjF.data?.adjustment_paise === 0 && adjF.data.adjusted_amount_paise === 0, "a free visit stays free after the on-site count");
const adjO = await boss.rpc("apply_onsite_count", { p_booking: coRow && (await admin.from("bookings").select("id").eq("ref", co.data.ref).single()).data.id, p_bedrooms: 4, p_living: 2, p_kitchens: 1, p_bathrooms: 4, p_sqft: 2500, p_update_place: false });
ok(adjO.data?.adjustment_paise === 0, "a ₹750 launch-offer visit keeps its price after the on-site count");
const ownerFree = await c.from("bookings").update({ free_offer: false }).eq("id", fb.id).select();
ok(!ownerFree.data?.length, "owner can't change the free flag");
await boss.from("pricing_settings").update({ first_offer: true, first_price_paise: 75000 }).eq("id", 1);

// ---------- Codes for a free first inspection ----------
await boss.from("pricing_settings").update({ first_offer: false }).eq("id", 1);
const istDay = (n) => new Date(Date.now() + 5.5 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const ownCodes = await a.from("offer_codes").select("*");
ok(!ownCodes.error && ownCodes.data.length === 0, "owners can't see the codes");
ok(!!(await a.from("offer_codes").insert({ code: "MINE1" })).error, "owners can't add a code");
const addCodes = [await boss.from("offer_codes").insert({ code: "FREEFIRST", ends_on: istDay(1), max_uses: 2, note: "test" }),
  await boss.from("offer_codes").insert({ code: "OLDCODE", ends_on: istDay(-1) }),
  await boss.from("offer_codes").insert({ code: "OFFCODE", active: false })].find((r) => r.error) ?? {};
ok(!addCodes.error, "admin adds codes " + (addCodes.error?.message ?? ""));
ok(!!(await boss.from("offer_codes").insert({ code: "bad code!" })).error, "a code has to be letters, numbers or dashes");

async function ownerWithPlace(email, papers, assessee) {
  const cl = await userClient(email);
  const id = (await cl.auth.getUser()).data.user.id;
  const pl = (await cl.from("properties").insert({ label: email, bedrooms: 2, bathrooms: 1, carpet_sqft: 800, pincode: "700028" }).select().single()).data;
  // Each place gets its own KMC number unless one is given (the same number means the same place).
  const kmc = assessee ?? String(100000000000 + Math.floor(Math.random() * 8e11));
  if (papers) await sendPapers(cl, id, pl.id, { p_holding: kmc });
  return { cl, id, pl, kmc, body: { ...body, property_id: pl.id } };
}
const D = await ownerWithPlace("owner.d@example.test", false);
const qD = await D.cl.rpc("quote_inspection", { p_property: D.pl.id });
ok(qD.data?.free === false && qD.data.amount_paise === 149900 && qD.data.visit_no === 1, "without a code the first inspection is ₹1,499");
const chk = await D.cl.rpc("check_offer_code", { p_code: " freefirst ", p_property: D.pl.id });
ok(chk.data?.ok === true && chk.data.code === "FREEFIRST", "a working code checks out, whatever the case and spaces " + JSON.stringify(chk.data ?? chk.error?.message));
ok((await D.cl.rpc("check_offer_code", { p_code: "NOPE", p_property: D.pl.id })).data?.ok === false, "a made-up code doesn't");
ok(/ended/.test((await D.cl.rpc("check_offer_code", { p_code: "OLDCODE", p_property: D.pl.id })).data?.error), "a code past its last day has ended");
ok((await D.cl.rpc("check_offer_code", { p_code: "OFFCODE", p_property: D.pl.id })).data?.ok === false, "a switched-off code doesn't work");
ok(!!(await D.cl.rpc("check_offer_code", { p_code: "FREEFIRST", p_property: cPlace.data.id })).error, "can't check a code against someone else's place");
ok(!!(await D.cl.rpc("offer_code_check", { p_code: "FREEFIRST", p_owner: D.id, p_property: D.pl.id })).error, "owners can't call the inner check");
const dNoPapers = await D.cl.functions.invoke("create-order", { body: { ...D.body, offer_code: "FREEFIRST" } });
ok(dNoPapers.error?.context?.status === 400, "a code booking needs the place's papers first");
await sendPapers(D.cl, D.id, D.pl.id, { p_holding: D.kmc });
ok((await D.cl.functions.invoke("create-order", { body: { ...D.body, offer_code: "FREEFIRST" } })).error?.context?.status === 400, "papers sent isn't enough: the place has to be checked first");
await setSt(D.pl.id, "free_ok");
const dFree = await D.cl.functions.invoke("create-order", { body: { ...D.body, offer_code: "freefirst" } });
ok(dFree.data?.free === true && dFree.data.amount === 0 && !dFree.data.order_id, "with papers sent, the code books the first inspection free " + JSON.stringify(dFree.data ?? dFree.error?.message));
const dRow = (await admin.from("bookings").select("*").eq("ref", dFree.data?.ref).single()).data;
ok(dRow?.status === "paid" && dRow.free_offer && dRow.amount_paise === 0 && dRow.offer_code === "FREEFIRST" && dRow.visit_no === 1
   && dRow.inspector_paise === 50000 && dRow.price_detail.by_code === "FREEFIRST" && dRow.price_detail.list_price_paise === 149900,
   "the booking is free, carries the code, and the inspector still gets their share");
const dAgain = await D.cl.functions.invoke("create-order", { body: { ...D.body, offer_code: "FREEFIRST" } });
let dAgainMsg = ""; try { dAgainMsg = (await dAgain.error.context.json()).error; } catch (e) {}
ok(dAgain.error?.context?.status === 400 && /first inspection only/.test(dAgainMsg), "the same owner can't use a code again: " + dAgainMsg);
ok(!(await D.cl.from("bookings").update({ offer_code: null }).eq("id", dRow.id).select()).data?.length, "owner can't change the code on a booking");

// Paying an unpaid booking with a code
const E = await ownerWithPlace("owner.e@example.test", false);
await setSt(E.pl.id, "verified");
const eCo = await E.cl.functions.invoke("create-order", { body: E.body });
await setSt(E.pl.id, "none");
ok(eCo.data?.amount === 149900 && eCo.data.order_id, "without a code it's a ₹1,499 payment");
const eNo = await E.cl.functions.invoke("create-order", { body: { retry_ref: eCo.data.ref, offer_code: "FREEFIRST" } });
ok(eNo.error?.context?.status === 400, "a code on an unpaid booking also needs the papers");
await sendPapers(E.cl, E.id, E.pl.id, { p_holding: E.kmc });
await setSt(E.pl.id, "free_ok");
const eOld = await E.cl.functions.invoke("create-order", { body: { retry_ref: eCo.data.ref, offer_code: "OLDCODE" } });
ok(eOld.error?.context?.status === 400, "an ended code is refused on an unpaid booking");
const eFree = await E.cl.functions.invoke("create-order", { body: { retry_ref: eCo.data.ref, offer_code: "FREEFIRST" } });
ok(eFree.data?.free === true && eFree.data.ref === eCo.data.ref, "the unpaid booking becomes free with the code " + JSON.stringify(eFree.data ?? eFree.error?.message));
const eRow = (await admin.from("bookings").select("*").eq("ref", eCo.data.ref).single()).data;
ok(eRow.status === "paid" && eRow.offer_code === "FREEFIRST" && eRow.amount_paise === 0 && !eRow.razorpay_order_id, "it's marked free with no Razorpay order");

// Uses run out, and a cancelled booking gives its use back
const F2 = await ownerWithPlace("owner.f@example.test", true, "2202 3456 7890");
await setSt(F2.pl.id, "free_ok");
const fUsed = await F2.cl.functions.invoke("create-order", { body: { ...F2.body, offer_code: "FREEFIRST" } });
let fMsg = ""; try { fMsg = (await fUsed.error.context.json()).error; } catch (e) {}
ok(/used up/.test(fMsg), "after 2 uses the code is used up: " + fMsg);
await admin.from("bookings").update({ status: "cancelled" }).eq("id", dRow.id);
const fOk = await F2.cl.functions.invoke("create-order", { body: { ...F2.body, offer_code: "FREEFIRST" } });
ok(fOk.data?.free === true, "a cancelled booking gives its use back " + JSON.stringify(fOk.data ?? fOk.error?.message));

// A code is once per owner only: another owner with the same place (same KMC number) can still use one
const G = await ownerWithPlace("owner.g@example.test", true, "220234567890");
await boss.from("offer_codes").insert({ code: "SECOND-CODE" });
const gChk = await G.cl.rpc("check_offer_code", { p_code: "SECOND-CODE", p_property: G.pl.id });
ok(gChk.data?.ok === true, "another owner's place with the same KMC number can still use a code " + JSON.stringify(gChk.data));

// The database checks the code again, whatever writes the booking
const gBk = await admin.from("bookings").insert({ ref: "MB-OLDCODE", owner_id: G.id, property_id: G.pl.id, service_id: "inspection", visit_date: "2027-02-01", time_slot: "12 – 3 pm", amount_paise: 0, free_offer: true, status: "paid", offer_code: "OLDCODE" });
ok(!!gBk.error && /ended/.test(gBk.error.message), "the database refuses an ended code even from the server (" + (gBk.error?.message ?? "no error") + ")");
const H = await ownerWithPlace("owner.h@example.test", true, "330345678901");
const hPaid = await admin.from("bookings").insert({ ref: "MB-CODEPAY", owner_id: H.id, property_id: H.pl.id, service_id: "inspection", visit_date: "2027-02-01", time_slot: "12 – 3 pm", amount_paise: 149900, status: "awaiting_payment", offer_code: "SECOND-CODE" });
ok(!!hPaid.error, "a booking with a code has to be free");
// Switching a code off stops it; bookings made with it stay free
await boss.from("offer_codes").update({ active: false }).eq("code", "SECOND-CODE");
ok((await H.cl.rpc("check_offer_code", { p_code: "SECOND-CODE", p_property: H.pl.id })).data?.ok === false, "a code switched off stops working");
ok((await admin.from("bookings").select("amount_paise").eq("id", eRow.id).single()).data.amount_paise === 0, "bookings already made with a code stay free");

// A free booking gets the "booking confirmed" email too
const dNote = (await admin.from("notifications").select("kind").eq("booking_id", eRow.id).eq("kind", "booking_paid")).data;
ok(dNote?.length === 1, "a booking made free with a code queues the booking-confirmed email");

// While payments are on test keys, owners can't start a paid booking unless the admin allows it
await admin.from("pricing_settings").update({ owners_can_pay: false }).eq("id", 1);
const J = await ownerWithPlace("owner.j@example.test", true, "440456789012");
await setSt(J.pl.id, "verified");
const jPaid = await J.cl.functions.invoke("create-order", { body: J.body });
let jMsg = ""; try { jMsg = (await jPaid.error.context.json()).error; } catch (e) {}
ok(jPaid.error?.context?.status === 403 && /open soon/.test(jMsg), "with owner payments off, a paid booking is refused: " + jMsg);
ok(!(await admin.from("bookings").select("id").eq("owner_id", J.id)).data?.length, "and no booking is saved");
await boss.from("offer_codes").insert({ code: "TESTMODE-FREE" });
const jFree = await J.cl.functions.invoke("create-order", { body: { ...J.body, offer_code: "TESTMODE-FREE" } });
ok(jFree.data?.free === true && !jFree.data.order_id, "a code still books the first inspection free " + JSON.stringify(jFree.data ?? jFree.error?.message));
const jSecond = await J.cl.functions.invoke("create-order", { body: J.body });
ok(jSecond.error?.context?.status === 403, "a second, paid inspection is refused too");
const jRetry = await E.cl.functions.invoke("create-order", { body: { retry_ref: "MB-NONE" } });
ok(jRetry.error?.context?.status === 404, "paying an unknown booking still says not found");
const bossPlace = (await boss.from("properties").insert({ label: "Admin test", bedrooms: 1, bathrooms: 1, carpet_sqft: 500, pincode: "700001" }).select().single()).data;
await setSt(bossPlace.id, "verified");
const bossPaid = await boss.functions.invoke("create-order", { body: { ...body, property_id: bossPlace.id } });
ok(!!bossPaid.data?.order_id, "the admin can still start a test payment " + JSON.stringify(bossPaid.data ?? bossPaid.error?.message));
await admin.from("pricing_settings").update({ owners_can_pay: true }).eq("id", 1);
const jOpen = await J.cl.functions.invoke("create-order", { body: J.body });
ok(!!jOpen.data?.order_id, "with owner payments on, the owner can pay again");

// ---------- Statuses the admin sets, and what each allows ----------
const sakhaLog = (await boss.from("status_log").select("*").eq("kind", "sakha").eq("subject_id", ins.data.id).order("changed_at")).data ?? [];
ok(sakhaLog.map((r) => r.new_status).join() === "verified,paused,verified" && sakhaLog[0].changed_by_name === "admin"
  && sakhaLog[0].note === "Met them and checked their Aadhaar" && sakhaLog[1].old_status === "verified", "every sakha status change is logged with who, when and the note " + JSON.stringify(sakhaLog.map((r) => r.new_status)));
ok(((await a.from("status_log").select("*")).data ?? []).length === 0, "owners can't read the status log");
ok(!!(await boss.from("status_log").insert({ kind: "sakha", subject_id: ins.data.id, new_status: "verified" })).error, "the log can't be written by hand");
const sneakSt = await boss.from("inspectors").update({ status: "applied" }).eq("id", ins.data.id).select();
ok(!!sneakSt.error, "a sakha's status can't be changed outside the status buttons");

// No visit for a sakha until the admin sets them Verified; police clearance is optional for now
const K = await ownerWithPlace("owner.k@example.test", true);
await approve(boss, K.pl.id);
const P = (await boss.from("inspectors").insert({ name: "P. Sen", status: "verified" }).select().single()).data;
ok(P.status === "applied", "a sakha can't be added as Verified straight away");
await boss.from("inspector_vetting").upsert(vetRow(P.id), { onConflict: "inspector_id" });
const kb = async (n, more = {}) => (await admin.from("bookings").insert({ ref: "MB-PROV" + n, owner_id: K.id, property_id: K.pl.id, service_id: "inspection",
  visit_date: "2027-03-0" + n, time_slot: "12 – 3 pm", amount_paise: 149900, status: "paid", key_holder_kind: "Neighbour", key_contact_name: "Bikash", key_contact_phone: "+91 98300 00000", ...more }).select().single()).data;
const asg = (bk, who, more = {}) => boss.from("bookings").update({ inspector_id: who, ...more }).eq("id", bk.id).select();
const kSpare = await kb(1, { key_holder_kind: "mamaBARI holds my spare key", key_contact_name: null, key_contact_phone: null });
ok(!(await asg(kSpare, ins.data.id)).error, "a verified sakha can go where we hold the spare key");
const kk = [await kb(2), await kb(3), await kb(4), await kb(5)];
const waiting = await asg(kk[0], P.id, { supervised_by: "Admin" });
ok(!!waiting.error && /isn't Verified/.test(waiting.error.message), "still Applied: no visit, even with someone on the call (" + (waiting.error?.message ?? "no error") + ")");
await boss.from("inspector_vetting").update({ police_status: "not_started" }).eq("inspector_id", P.id);
ok((await boss.rpc("set_sakha_status", { p_inspector: P.id, p_status: "verified", p_note: "Met them and checked their Aadhaar" })).data?.status === "verified", "no police clearance at all: the admin can still set them Verified");
for (const bk of kk.slice(0, 3)) ok(!(await asg(bk, P.id)).error, "visit " + bk.ref + " assigned, with no limit on how many");
ok((await boss.from("inspectors").select("police_verified_on").eq("id", P.id).single()).data?.police_verified_on === null, "a Verified sakha with no police date is allowed");
const pPause = await boss.rpc("set_sakha_status", { p_inspector: P.id, p_status: "paused", p_note: "On leave" });
ok(pPause.data?.upcoming === 3, "pausing tells the admin how many visits they still have: " + JSON.stringify(pPause.data));
const pausedAsg = await asg(kk[3], P.id);
ok(!!pausedAsg.error && /paused/.test(pausedAsg.error.message), "a paused sakha can't be assigned");
ok((await boss.rpc("set_sakha_status", { p_inspector: P.id, p_status: "verified", p_note: "Back on" })).data?.status === "verified", "a pause can be undone");
ok(!(await asg(kk[3], P.id)).error, "and they can be given visits again");

// A place OK for its free visit only
const L = await ownerWithPlace("owner.l@example.test", false);
const noDeed = { p_deed_no: null, p_deed_year: null, p_deed_office: null, p_deed_path: null };
const halfDeed = await sendPapers(L.cl, L.id, L.pl.id, { p_deed_path: null });
ok(!!halfDeed.error, "a deed number without the deed file is refused");
const lNoDeed = await sendPapers(L.cl, L.id, L.pl.id, noDeed);
ok(!!lNoDeed.error && /deed/.test(lNoDeed.error.message), "papers without the deed are refused (" + (lNoDeed.error?.message ?? "no error") + ")");
const lNoNames = await sendPapers(L.cl, L.id, L.pl.id, { p_deed_names_path: null });
ok(!!lNoNames.error && /names the buyers/.test(lNoNames.error.message), "the deed's first page alone is refused: the page naming the buyers is needed too (" + (lNoNames.error?.message ?? "no error") + ")");
ok(!!(await sendPapers(L.cl, L.id, L.pl.id, { p_deed_names_path: `${L.id}/${L.pl.id}/never-uploaded.jpg` })).error, "a names page that was never uploaded is refused");
const lSent = await sendPapers(L.cl, L.id, L.pl.id);
ok(lSent.data === "uploaded", "with the deed's two pages, the papers go in " + (lSent.error?.message ?? ""));
{
  const r1 = (await L.cl.from("properties").select("deed_doc_path, deed_names_path").eq("id", L.pl.id).single()).data;
  ok(/-deed\.pdf$/.test(r1.deed_doc_path || "") && /-deednames\.pdf$/.test(r1.deed_names_path || ""), "both deed pages are kept");
  // A full deed sent before the two photos stays valid: the owner can resend keeping it.
  await admin.from("properties").update({ deed_names_path: null }).eq("id", L.pl.id);
  const keepFull = await sendPapers(L.cl, L.id, L.pl.id, { p_deed_path: r1.deed_doc_path, p_deed_names_path: null });
  ok(keepFull.data === "uploaded", "an owner who sent the full deed earlier can keep it without a second page " + (keepFull.error?.message ?? ""));
  const newFirst = await sendPapers(L.cl, L.id, L.pl.id, { p_deed_names_path: null });
  ok(!!newFirst.error, "but a new first-page photo needs the names page with it");
}
// A place sent in before the deed was required
const lOld = await admin.from("properties").update({ deed_no: null, deed_year: null, deed_office: null, deed_doc_path: null }).eq("id", L.pl.id).select("deed_doc_path");
const lp = (await L.cl.from("properties").select("*").eq("id", L.pl.id).single()).data;
ok(!lOld.error && !lp.deed_doc_path && !lp.deed_no && !!lp.tax_doc_path, "an older place has the ID and tax bill but no deed " + (lOld.error?.message ?? ""));
ok(/deed/.test((await approve(boss, L.pl.id)).error?.message ?? ""), "without the deed, the place can't be fully verified");
const noCall = await boss.rpc("review_ownership", { p_property: L.pl.id, p_decision: "free_ok" });
ok(!!noCall.error && /key holder/.test(noCall.error.message), "OK for free visit needs the call with the key holder ticked (" + (noCall.error?.message ?? "no error") + ")");
await boss.from("ownership_reviews").update({ call_done: true }).eq("property_id", L.pl.id);
const freeOk = await boss.rpc("review_ownership", { p_property: L.pl.id, p_decision: "free_ok", p_note: "Deed needed before a paid visit" });
const lp2 = (await L.cl.from("properties").select("ownership_status").eq("id", L.pl.id).single()).data;
ok(freeOk.data === "free_ok" && lp2.ownership_status === "free_ok", "admin sets the place OK for free visit, and the owner sees it " + (freeOk.error?.message ?? ""));
const lPaid = await L.cl.functions.invoke("create-order", { body: L.body });
let lMsg = ""; try { lMsg = (await lPaid.error.context.json()).error; } catch (e) {}
ok(lPaid.error?.context?.status === 400 && /deed/.test(lMsg), "a paid booking on a place OK for free visit only is refused: " + lMsg);
const lDirect = await admin.from("bookings").insert({ ref: "MB-DEEDFIRST", owner_id: L.id, property_id: L.pl.id, service_id: "inspection", visit_date: "2027-03-01", time_slot: "12 – 3 pm", amount_paise: 149900, status: "awaiting_payment" });
ok(!!lDirect.error && /deed/.test(lDirect.error.message), "the database refuses it too");
await boss.from("offer_codes").insert({ code: "STATUS-FREE" });
const lFree = await L.cl.functions.invoke("create-order", { body: { ...L.body, offer_code: "STATUS-FREE" } });
ok(lFree.data?.free === true, "the free first inspection books fine " + JSON.stringify(lFree.data ?? lFree.error?.message));
const lAsg = await boss.from("bookings").update({ inspector_id: ins.data.id }).eq("ref", lFree.data?.ref).select();
ok(lAsg.data?.length === 1, "and a sakha can be assigned to it " + (lAsg.error?.message ?? ""));
const lSched = await boss.from("bookings").update({ status: "scheduled", visit_at: "2027-03-01T07:00:00Z" }).eq("ref", lFree.data?.ref).select();
ok(lSched.data?.length === 1, "and the free visit can be scheduled " + (lSched.error?.message ?? ""));
const lPaidBk = await kb(6, { property_id: L.pl.id, owner_id: L.id, free_offer: false });
ok(!lPaidBk, "no paid booking can be made for it even from the server");
const lDeed = await sendPapers(L.cl, L.id, L.pl.id);
const lp3 = (await L.cl.from("properties").select("ownership_status, deed_doc_path").eq("id", L.pl.id).single()).data;
ok(lDeed.data === "free_ok" && lp3.ownership_status === "free_ok" && !!lp3.deed_doc_path, "the owner sends the deed later and the place stays OK for free visit " + (lDeed.error?.message ?? ""));
ok((await approve(boss, L.pl.id)).data === "verified", "with the deed checked, the place is fully verified");
ok(!!(await L.cl.functions.invoke("create-order", { body: L.body })).data?.order_id, "and paid bookings open for it");
ok((await boss.rpc("review_ownership", { p_property: L.pl.id, p_decision: "uploaded" })).data === "uploaded", "a place's status can be set back to Papers sent");
const placeLog = (await boss.from("status_log").select("*").eq("kind", "place").eq("subject_id", L.pl.id).order("changed_at")).data ?? [];
ok(placeLog.map((r) => r.new_status).join() === "uploaded,uploaded,free_ok,free_ok,verified,uploaded" && placeLog[0].changed_by_name === "owner.l"
  && placeLog[2].changed_by_name === "admin" && placeLog[2].note === "Deed needed before a paid visit" && /deed/.test(placeLog[3].note),
  "every place status change is logged with who and the note " + JSON.stringify(placeLog.map((r) => [r.new_status, r.changed_by_name, r.note])));

// ---------- Owner feedback on the sakha, and each sakha's visits and stars ----------
const fbBk = (await admin.from("bookings").select("id, inspector_id").eq("ref", lFree.data?.ref).single()).data;
const fbEarly = await L.cl.rpc("submit_sakha_feedback", { p_booking: fbBk.id, p_stars: 5 });
ok(!!fbEarly.error && /visit is done/.test(fbEarly.error.message), "an owner can't rate the sakha before the visit " + (fbEarly.error?.message ?? ""));
const statsBefore = (await boss.rpc("sakha_stats")).data?.find((x) => x.inspector_id === fbBk.inspector_id);
ok((await approve(boss, L.pl.id)).data === "verified", "the place is verified again so its free visit can go ahead");
const fbVis = await admin.from("bookings").update({ status: "visited" }).eq("id", fbBk.id).select("status");
ok(fbVis.data?.[0]?.status === "visited", "the free visit is marked done " + (fbVis.error?.message ?? JSON.stringify(fbVis.data)));
const statsVisited = (await boss.rpc("sakha_stats")).data?.find((x) => x.inspector_id === fbBk.inspector_id);
ok(statsVisited && statsVisited.visits === (statsBefore?.visits ?? 0) + 1, "a visit done counts towards the sakha's visits " + JSON.stringify([statsBefore, statsVisited]));
ok(!!(await L.cl.rpc("submit_sakha_feedback", { p_booking: fbBk.id, p_stars: 0 })).error && !!(await L.cl.rpc("submit_sakha_feedback", { p_booking: fbBk.id, p_stars: 6 })).error, "stars must be 1 to 5");
const stranger = await userClient("owner.fb@example.test");
ok(!!(await stranger.rpc("submit_sakha_feedback", { p_booking: fbBk.id, p_stars: 1 })).error, "another owner can't rate someone else's visit");
ok(!!(await L.cl.from("sakha_feedback").insert({ booking_id: fbBk.id, inspector_id: fbBk.inspector_id, owner_id: L.id, stars: 1 })).error, "an owner can't write feedback rows directly");
const rate = await L.cl.rpc("submit_sakha_feedback", { p_booking: fbBk.id, p_stars: 5, p_liked: ["on_time", "thorough", "made_up"], p_comment: "  Filmed every room.  " });
const fbSaved = (await L.cl.from("sakha_feedback").select("*").eq("booking_id", fbBk.id).single()).data;
ok(!rate.error && fbSaved?.stars === 5 && fbSaved.liked.sort().join() === "on_time,thorough" && fbSaved.comment === "Filmed every room." && !fbSaved.skipped,
  "the owner rates the sakha: stars, what went well (unknown ones dropped) and a note " + (rate.error?.message ?? JSON.stringify(fbSaved)));
await L.cl.rpc("skip_sakha_feedback", { p_booking: fbBk.id });
ok((await L.cl.from("sakha_feedback").select("stars").eq("booking_id", fbBk.id).single()).data?.stars === 5, "closing the pop-up later doesn't wipe a rating");
const ownerStats = (await L.cl.rpc("sakha_stats")).data ?? [];
const os = ownerStats.find((x) => x.inspector_id === fbBk.inspector_id);
ok(ownerStats.length === 1 && os?.ratings === 1 && Number(os.avg_stars) === 5 && os.top_liked.includes("on_time"), "the owner sees their own sakha's stars and visits " + JSON.stringify(ownerStats));
ok(((await stranger.rpc("sakha_stats")).data ?? []).length === 0, "an owner with no visits sees no sakha stats");
ok(((await stranger.from("sakha_feedback").select("*")).data ?? []).length === 0, "an owner can't read other owners' feedback");
ok(((await boss.from("sakha_feedback").select("*").eq("booking_id", fbBk.id)).data ?? []).length === 1, "the admin reads the feedback");
await L.cl.rpc("submit_sakha_feedback", { p_booking: fbBk.id, p_stars: 3, p_liked: [] });
const st3 = (await boss.rpc("sakha_stats")).data?.find((x) => x.inspector_id === fbBk.inspector_id);
ok(st3?.ratings === 1 && Number(st3.avg_stars) === 3, "changing the rating replaces it rather than adding another " + JSON.stringify(st3));
const newSakha = (await boss.from("inspectors").insert({ name: "Fresh Sakha" }).select().single()).data;
const ns = (await boss.rpc("sakha_stats")).data?.find((x) => x.inspector_id === newSakha.id);
ok(ns && ns.visits === 0 && ns.ratings === 0 && ns.avg_stars === null, "a new sakha has no visits and no reviews yet " + JSON.stringify(ns));
await boss.from("inspectors").delete().eq("id", newSakha.id);

// ---------- Owners' notes shown to other owners, and the sakha's Aadhaar card image ----------
ok(fbSaved?.shared === true && fbSaved.hidden_by_admin === false, "a note sent now is marked as shown to other owners");
ok((await L.cl.from("sakha_feedback").select("shared").eq("booking_id", fbBk.id).single()).data?.shared === false, "a rating with no note isn't shared");
await L.cl.rpc("submit_sakha_feedback", { p_booking: fbBk.id, p_stars: 4, p_comment: "Careful and on time." });
const cAdmin = (await boss.rpc("sakha_comments", { p_inspector: fbBk.inspector_id })).data ?? [];
ok(cAdmin.length === 1 && cAdmin[0].comment === "Careful and on time." && cAdmin[0].stars === 4 && /^\d{4}-\d{2}-01$/.test(cAdmin[0].month) && !("owner_id" in cAdmin[0]),
  "notes come back with stars and month, never a name " + JSON.stringify(cAdmin));
ok(((await L.cl.rpc("sakha_comments", { p_inspector: fbBk.inspector_id })).data ?? []).length === 0, "an owner doesn't get their own note back as another owner's");
ok(((await stranger.rpc("sakha_comments", { p_inspector: fbBk.inspector_id })).data ?? []).length === 0, "an owner without that sakha on a booking sees no notes");
ok(!!(await stranger.rpc("admin_hide_feedback", { p_booking: fbBk.id, p_hide: true })).error, "only admins can hide a note");
await boss.rpc("admin_hide_feedback", { p_booking: fbBk.id, p_hide: true });
ok(((await boss.rpc("sakha_comments", { p_inspector: fbBk.inspector_id })).data ?? []).length === 0, "a hidden note isn't shown");
await boss.rpc("admin_hide_feedback", { p_booking: fbBk.id, p_hide: false });
ok(((await boss.rpc("sakha_comments", { p_inspector: fbBk.inspector_id })).data ?? []).length === 1, "an admin can show it again");
await admin.from("sakha_feedback").update({ shared: false }).eq("booking_id", fbBk.id);
ok(((await boss.rpc("sakha_comments", { p_inspector: fbBk.inspector_id })).data ?? []).length === 0, "notes sent before the change stay private");
const card = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" });
const cardPath = fbBk.inspector_id + "/test-aadhaar.jpg";
ok(!!(await L.cl.storage.from("sakha-ids").upload(fbBk.inspector_id + "/owner-try.jpg", card, { contentType: "image/jpeg" })).error, "an owner can't put files in the Aadhaar bucket");
const upCard = await boss.storage.from("sakha-ids").upload(cardPath, card, { contentType: "image/jpeg" });
ok(!upCard.error, "the admin stores a sakha's Aadhaar card image " + (upCard.error?.message ?? ""));
ok(!(await boss.from("inspector_vetting").upsert({ inspector_id: fbBk.inspector_id, aadhaar_card_path: cardPath }, { onConflict: "inspector_id" })).error, "and records where it is");
ok(!!(await L.cl.storage.from("sakha-ids").download(cardPath)).error && !(await L.cl.storage.from("sakha-ids").createSignedUrl(cardPath, 60)).data?.signedUrl,
  "the owner of a visit with that sakha can't read the card image");
ok(((await L.cl.from("inspector_vetting").select("*")).data ?? []).length === 0, "or the sakha's checks");
ok(!(await boss.storage.from("sakha-ids").download(cardPath)).error, "the admin can open it");
ok(!(await boss.storage.from("sakha-ids").remove([cardPath])).error && !(await boss.storage.from("sakha-ids").download(cardPath)).data, "and delete it");
const pdfPath = fbBk.inspector_id + "/test-aadhaar.pdf";
const upPdf = await boss.storage.from("sakha-ids").upload(pdfPath, new Blob(["%PDF-1.4\n%%EOF\n"], { type: "application/pdf" }), { contentType: "application/pdf" });
ok(!upPdf.error, "the card can be a PDF too " + (upPdf.error?.message ?? ""));
ok(!!(await L.cl.storage.from("sakha-ids").download(pdfPath)).error, "an owner can't read a PDF card either");
await boss.storage.from("sakha-ids").remove([pdfPath]);
ok(!!(await boss.storage.from("sakha-ids").upload(fbBk.inspector_id + "/x.txt", new Blob(["hi"], { type: "text/plain" }), { contentType: "text/plain" })).error, "other kinds of file are refused");
await boss.from("inspector_vetting").update({ aadhaar_card_path: null }).eq("inspector_id", fbBk.inspector_id);

// Photos taken while recording: owners see only the ones attached to a published report's findings.
{
  const phs = [];
  for (const cid of ["bph-one", "bph-two"]) {
    const path = `visits/${bid}/${cid}.jpg`;
    await admin.storage.from("visit-photos").upload(path, new Blob([new Uint8Array([0xff, 0xd8, 1])], { type: "image/jpeg" }), { contentType: "image/jpeg" });
    phs.push((await admin.from("visit_photos").insert({ booking_id: bid, client_id: cid, rec_key: "rec-b", room: "Kitchen", at_s: 10, path, bytes: 3 }).select().single()).data.id);
  }
  const photosOf = async (cl, body) => { const r = await cl.functions.invoke("video-access", { body: { action: "photos", ...body } }); return r.error ? { status: r.error.context?.status } : { status: 200, photos: r.data.photos }; };
  ok((await photosOf(a, { booking_id: bid })).photos?.length === 0, "an owner sees no photos that aren't attached to a finding");
  await boss.from("reports").update({ findings: [{ s: "watch", t: "Damp, bedroom 2", p: [phs[0]] }] }).eq("booking_id", bid);
  const seen = (await photosOf(a, { booking_id: bid })).photos || [];
  ok(seen.length === 1 && seen[0].id === phs[0] && seen[0].rec_key === null && /visit-photos/.test(seen[0].url), "once attached and published, the owner sees that photo alone, with a private link");
  const pubAt = (await boss.from("reports").select("published_at").eq("booking_id", bid).single()).data.published_at;
  await boss.from("reports").update({ published_at: null }).eq("booking_id", bid);
  ok((await photosOf(a, { booking_id: bid })).photos?.length === 0, "an unpublished report shows the owner no photos");
  await boss.from("reports").update({ published_at: pubAt }).eq("booking_id", bid);
  ok((await photosOf(b, { booking_id: bid })).status === 404, "another owner can't see them");
  ok((await a.from("visit_photos").select("id")).data?.length === 0, "owners can't read the photo table directly");
  ok((await a.storage.from("visit-photos").createSignedUrl(`visits/${bid}/bph-one.jpg`, 60)).error, "owners can't open the photo files directly");
  const del = await a.functions.invoke("video-access", { body: { action: "photo_delete", photo_id: phs[0] } });
  ok(del.error?.context?.status === 403 && (await admin.from("visit_photos").select("id").eq("id", phs[0])).data.length === 1, "only an admin can delete a photo");
  ok((await photosOf(boss, { booking_id: bid })).photos?.length === 2, "the admin sees every photo of the visit");
  ok((await photosOf(a, { test_id: crypto.randomUUID() })).status === 403, "owners can't see applicants' test photos");
  // An applicant's test takes at most 40 photos; the 41st is refused for good (not "try later").
  const key = crypto.randomBytes(32).toString("base64url");
  const t = (await admin.from("camera_tests").insert({ key_hash: crypto.createHash("sha256").update(key).digest("hex"), name: "Cap Test" }).select().single()).data;
  const send = (cid) => fetch(URL + "/functions/v1/inspector-api", { method: "POST", headers: { "Content-Type": "image/jpeg", "x-mb-key": key, "x-mb-photo": encodeURIComponent(JSON.stringify({ test: true, client_id: cid, room: "Room 1" })) }, body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7]) });
  const first = await send("captest-0000");
  ok(first.ok && (await admin.from("visit_photos").select("room").eq("test_id", t.id)).data?.[0]?.room === "Room 1", "a test photo is kept with the test " + first.status);
  await admin.from("visit_photos").insert(Array.from({ length: 39 }, (_, i) => ({ test_id: t.id, client_id: "capfill-" + i + "-xx", path: `tests/${t.id}/f${i}.jpg`, bytes: 1 })));
  const over = await send("captest-9999");
  ok(over.status === 409 && (await over.json()).error === "TOO_MANY", "the 41st test photo is refused for good");
  await admin.from("camera_tests").delete().eq("id", t.id);
  await admin.from("visit_photos").delete().in("id", phs);
}
// Other municipalities: an assessment number (optional, read off the bill if left out) and a holding number (if the bill has one), not KMC's 12 digits.
{
  const noAs = await sendPapers(b, bid2, bPlace.data.id, { p_municipality: "rajpur_sonarpur", p_holding: "ward 12/ 345a" });
  ok(!noAs.error && (await admin.from("properties").select("assessment_no").eq("id", bPlace.data.id).single()).data.assessment_no === null, "the assessment number can be left out: the team reads it off the bill " + (noAs.error?.message ?? ""));
  ok(/assessment number/.test((await sendPapers(b, bid2, bPlace.data.id, { p_municipality: "rajpur_sonarpur", p_assessment: "?" })).error?.message || ""), "a typed assessment number that isn't one is refused");
  const rs = await sendPapers(b, bid2, bPlace.data.id, { p_municipality: "rajpur_sonarpur", p_assessment: "as-1203/ 45", p_holding: "ward 12/ 345a" });
  const row = (await admin.from("properties").select("municipality, holding_no, assessment_no, kmc_assessee_no").eq("id", bPlace.data.id).single()).data;
  ok(!rs.error && row.municipality === "rajpur_sonarpur" && row.assessment_no === "AS-1203/ 45" && row.holding_no === "WARD 12/ 345A" && row.kmc_assessee_no === null,
    "a Rajpur Sonarpur place keeps its assessment and holding numbers as written " + (rs.error?.message ?? JSON.stringify(row)));
  const ot = await sendPapers(b, bid2, bPlace.data.id, { p_municipality: "other", p_municipality_other: "Baranagar Municipality", p_assessment: "7-B", p_holding: "" });
  const row2 = (await admin.from("properties").select("municipality, municipality_other, holding_no, assessment_no").eq("id", bPlace.data.id).single()).data;
  ok(!ot.error && row2.municipality === "other" && row2.municipality_other === "Baranagar Municipality" && row2.assessment_no === "7-B" && row2.holding_no === null,
    "Other keeps the municipality's name, and the holding number can be left out " + (ot.error?.message ?? ""));
  ok(!!(await sendPapers(b, bid2, bPlace.data.id, { p_municipality: "bidhannagar", p_assessment: "AB12", p_holding: "?" })).error, "a holding number that isn't one is refused");
}
// Only the tax bill, no numbers: the admin adds them from the bill.
{
  const only = await sendPapers(b, bid2, bPlace.data.id, { p_municipality: "kmc", p_holding: "", p_assessment: "" });
  const r0 = (await admin.from("properties").select("assessment_no, holding_no, kmc_assessee_no, tax_doc_path").eq("id", bPlace.data.id).single()).data;
  ok(!only.error && r0.assessment_no === null && r0.holding_no === null && r0.kmc_assessee_no === null && !!r0.tax_doc_path, "an owner can send the tax bill without typing its number " + (only.error?.message ?? JSON.stringify(r0)));
  ok(!!(await sendPapers(b, bid2, bPlace.data.id, { p_municipality: "kmc", p_holding: "", p_tax_path: null })).error, "the tax bill itself is still needed");
  ok(!!(await b.rpc("set_tax_numbers", { p_property: bPlace.data.id, p_assessment: "110123456789" })).error, "an owner can't use the admin's tax number fix");
  ok(!!(await boss.rpc("set_tax_numbers", { p_property: bPlace.data.id, p_assessment: "1234" })).error, "the admin's KMC number still needs 12 digits");
  const fixT = await boss.rpc("set_tax_numbers", { p_property: bPlace.data.id, p_assessment: "1101 2345 6789" });
  const r1 = (await admin.from("properties").select("assessment_no, holding_no, kmc_assessee_no").eq("id", bPlace.data.id).single()).data;
  ok(!fixT.error && r1.assessment_no === "110123456789" && r1.holding_no === "110123456789" && r1.kmc_assessee_no === "110123456789", "the admin adds the number read off the bill " + (fixT.error?.message ?? JSON.stringify(r1)));
}
// City or town and district on a place.
{
  const bad = await b.from("properties").update({ district: "Narnia" }).eq("id", bPlace.data.id).select();
  ok(!!bad.error, "the district has to be a West Bengal district");
  const good = await b.from("properties").update({ city: "Sonarpur", district: "South 24 Parganas" }).eq("id", bPlace.data.id).select("city, district").single();
  ok(!good.error && good.data.city === "Sonarpur" && good.data.district === "South 24 Parganas", "an owner can set the city and district " + (good.error?.message ?? ""));
  ok(!!(await b.rpc("set_place_area", { p_property: bPlace.data.id, p_city: "Kolkata", p_district: "Kolkata" })).error, "only an admin uses the admin's city and district fix");
  const fix = await boss.rpc("set_place_area", { p_property: bPlace.data.id, p_city: "Garia", p_district: "Kolkata" });
  const r3 = (await admin.from("properties").select("city, district").eq("id", bPlace.data.id).single()).data;
  ok(!fix.error && r3.city === "Garia" && r3.district === "Kolkata", "an admin can fill in the city and district for an older place " + (fix.error?.message ?? ""));
}
// The admin's tick beside the meter reading photo.
{
  const bk = (await admin.from("bookings").select("id, owner_id").limit(1).single()).data;
  ok(!!(await a.rpc("set_meter_match", { p_booking: bk.id, p_match: true })).error, "an owner can't tick the meter check");
  ok(!(await boss.rpc("set_meter_match", { p_booking: bk.id, p_match: true })).error, "the admin ticks that the meter matches the bill");
  const m = (await admin.from("bookings").select("meter_match, meter_checked_at, meter_checked_by").eq("id", bk.id).single()).data;
  ok(m.meter_match === true && !!m.meter_checked_at && !!m.meter_checked_by, "the tick is saved with when and by whom");
  await boss.rpc("set_meter_match", { p_booking: bk.id, p_match: false });
  ok((await admin.from("bookings").select("meter_match").eq("id", bk.id).single()).data.meter_match === false, "and can be taken off");
}
// Deleting a sakha.
{
  const fresh = (await boss.from("inspectors").insert({ name: "Throwaway Sakha" }).select().single()).data;
  const fLink = await vidApi(boss, { action: "issue_link", inspector_id: fresh.id });
  await boss.from("inspector_contacts").upsert({ inspector_id: fresh.id, whatsapp: "98300 12345" }, { onConflict: "inspector_id" });
  await boss.from("inspector_vetting").upsert({ inspector_id: fresh.id, aadhaar_last4: "1234", aadhaar_card_path: fresh.id + "/c.jpg" }, { onConflict: "inspector_id" });
  ok((await insApi(fLink.data.key, "me")).status === 200, "the throwaway sakha's phone link works before");
  ok(!!(await a.rpc("delete_sakha", { p_inspector: fresh.id, p_name: "Throwaway Sakha" })).error, "an owner can't delete a sakha");
  const wrong = await boss.rpc("delete_sakha", { p_inspector: fresh.id, p_name: "Throwaway" });
  ok(!!wrong.error && /Type their name/.test(wrong.error.message), "the admin has to type the name exactly " + (wrong.error?.message ?? ""));
  const del = await boss.rpc("delete_sakha", { p_inspector: fresh.id, p_name: " throwaway sakha " });
  ok(!del.error && del.data?.kept_history === false && del.data.card_path === fresh.id + "/c.jpg", "a sakha with no visits is deleted, and the page is told which files to delete " + (del.error?.message ?? JSON.stringify(del.data)));
  ok(!(await admin.from("inspectors").select("id").eq("id", fresh.id)).data?.length && !(await admin.from("inspector_links").select("inspector_id").eq("inspector_id", fresh.id)).data?.length
    && !(await admin.from("inspector_contacts").select("inspector_id").eq("inspector_id", fresh.id)).data?.length && !(await admin.from("inspector_vetting").select("inspector_id").eq("inspector_id", fresh.id)).data?.length
    && !(await admin.from("status_log").select("id").eq("subject_id", fresh.id)).data?.length, "their row, link, contact details, checks and status history are gone");
  ok((await insApi(fLink.data.key, "me")).status !== 200, "their old phone link stops working");
  // A sakha with a visit coming up can't be deleted.
  const busy = (await admin.from("bookings").select("inspector_id, inspectors(name)").in("status", ["paid", "scheduled"]).not("inspector_id", "is", null).limit(1).maybeSingle()).data;
  if (busy) {
    const blk = await boss.rpc("delete_sakha", { p_inspector: busy.inspector_id, p_name: busy.inspectors.name });
    ok(!!blk.error && /coming up/.test(blk.error.message) && !!(await admin.from("inspectors").select("id").eq("id", busy.inspector_id).single()).data, "a sakha with a visit coming up isn't deleted " + (blk.error?.message ?? ""));
  }
  // A sakha with past visits keeps their name on them (a copy of a done visit, given to a new test sakha).
  const old = (await admin.from("inspectors").insert({ name: "Former Test Sakha", photo_path: "x/old.jpg", police_verified_on: "2026-12-01" }).select().single()).data;
  await admin.from("inspector_vetting").upsert({ inspector_id: old.id, met_on: "2026-12-01", aadhaar_checked_on: "2026-12-01", police_status: "clear" }, { onConflict: "inspector_id" });
  const vOk = await boss.rpc("set_sakha_status", { p_inspector: old.id, p_status: "verified" });
  ok(!vOk.error, "the test sakha is set to Verified " + (vOk.error?.message ?? ""));
  const src = (await admin.from("bookings").select("*").in("status", ["visited", "report_ready"]).limit(1).single()).data;
  const copy = { ...src }; for (const k of ["id", "ref", "created_at", "updated_at", "razorpay_order_id", "razorpay_payment_id"]) delete copy[k];
  const pastB = await admin.from("bookings").insert({ ...copy, ref: "MB-DELTEST", inspector_id: old.id, status: "visited" }).select("id").single();
  ok(!pastB.error, "a done visit for the test sakha " + (pastB.error?.message ?? ""));
  const past = { id: pastB.data.id, inspector_id: old.id, inspectors: { name: old.name } };
  const kd = await boss.rpc("delete_sakha", { p_inspector: past.inspector_id, p_name: past.inspectors.name });
  const after = (await admin.from("inspectors").select("name, status, deleted_at, photo_path, active").eq("id", past.inspector_id).single()).data;
  ok(!kd.error && kd.data.kept_history === true && kd.data.photo_path === "x/old.jpg" && after.name === past.inspectors.name && after.status === "removed" && !!after.deleted_at && after.photo_path === null && after.active === false,
    "a sakha with past visits is marked deleted, with their name kept and photo taken off " + (kd.error?.message ?? JSON.stringify(after)));
  ok((await admin.from("bookings").select("inspector_id").eq("id", past.id).single()).data.inspector_id === past.inspector_id, "their past visits still name them");
  ok(!!(await boss.rpc("delete_sakha", { p_inspector: past.inspector_id, p_name: past.inspectors.name })).error, "a deleted sakha can't be deleted twice");
  await admin.from("bookings").delete().eq("id", past.id); await admin.from("inspectors").delete().eq("id", old.id);
}

// Emails to the admins about every step: what got queued while this test ran.
{
  await new Promise((r) => setTimeout(r, 500));
  const al = (await admin.from("notifications").select("subject, body, link, dedupe_key").eq("kind", "admin_alert")).data ?? [];
  const has = (re) => al.some((r) => re.test(r.subject));
  ok(has(/^New sign-up: /), "the admin is told about sign-ups");
  ok(has(/^New place added: /) && has(/^Papers sent: /), "about new places and papers sent");
  ok(has(/^New booking MB-/) && al.some((r) => /^admin\/MB-/.test(r.link || "")), "about new bookings, with a link to each");
  ok(has(/: (OK for free visit|Fully verified|Needs more)$/), "about each place check");
  ok(has(/^Sakha .* set for MB-/) && has(/^Visit done: /), "about sakhas set and visits done");
  ok(has(/^Owner rated .* of 5$/), "about owners' ratings");
  ok(has(/^New sakha added: /) && has(/^Sakha deleted: /), "about sakhas added and deleted");
  ok(has(/^Recording started: /) || has(/^Walkthrough video in: /), "about recordings");
  ok(al.every((r) => !/undefined|null/.test(r.subject)), "no subject has a gap in it");
  ok(new Set(al.map((r) => r.dedupe_key)).size === al.length, "no step is emailed twice");
}
