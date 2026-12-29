// Creates a booking for the signed-in owner and a Razorpay order for it.
// The price is worked out in the database (quote_place), never taken from the browser.
// The visit code is made by the database when the booking is saved.
// Body: { service_id, property_id, visit_date, time_slot, key_holder_kind, key_contact_name,
//         key_contact_phone, focus[], notes, summary_language, offer_code? }
//       or  { retry_ref, offer_code? } to pay an unpaid booking.
// Free first inspection codes: with a working offer_code (see offer_codes in the database), the
// owner's first inspection is free. The code is checked here and again by a database trigger.
// Launch offer: an owner's first inspection has its own price (pricing_settings.first_price_paise).
// If that price is set to ₹0, the booking needs no payment, but the place's proof of ownership must be
// uploaded first, the visit is set up only once an admin has checked it, and each owner account gets
// one free inspection.
import { cors, db, json, razorpay, requestUser , serve } from "../_shared/common.ts";

const SLOTS = ["9 am – 12 pm", "12 – 3 pm", "3 – 6 pm"];
const LANGS = ["English", "Bengali", "Hindi"];
const SPARE_KEY = "mamaBARI holds my spare key";
const KEY_KINDS = ["Building caretaker", "Neighbour", "Relative or friend", "Society office", SPARE_KEY];
// What an owner can ask the sakha to look closely at. "General cleanliness" is the older name for "Dust and cleanliness".
const FOCUS = ["Damp or seepage", "Taps and drains", "Electricals and meter", "AC", "Geyser", "Appliances", "Water pump and tank", "Gas, look only", "Doors and locks", "Windows and balcony", "Pests and birds", "Dust and cleanliness", "General cleanliness"];

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function newRef() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return "MB-" + [...bytes].map((b) => abc[b % abc.length]).join("");
}

// Earliest bookable day: two days from today in Kolkata.
function earliestDate() {
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
  ist.setUTCDate(ist.getUTCDate() + 2);
  return ist.toISOString().slice(0, 10);
}

async function makeOrder(amount: number, ref: string, bookingId: string) {
  const res = await fetch(`${razorpay.base}/v1/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Basic " + btoa(`${razorpay.keyId}:${razorpay.keySecret}`),
    },
    body: JSON.stringify({ amount, currency: "INR", receipt: ref, notes: { booking_id: bookingId, ref } }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.id) throw new Error(body?.error?.description ?? `Razorpay said ${res.status}`);
  return body.id as string;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const user = await requestUser(req);
  if (!user) return json({ error: "Please sign in again." }, 401);
  const paymentsReady = !!(razorpay.keyId && razorpay.keySecret);
  const noPayments = () => json({ error: "Payments aren't set up yet." }, 503);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400); }

  const profile = await db.one("profiles", "full_name,email,phone,is_admin", { id: user.id });
  // On Razorpay test keys, owners can't start a paid booking (a test checkout takes no real money)
  // unless the admin has ticked "Owners can pay" (pricing_settings.owners_can_pay). Free first
  // inspections with a code still work, and the admin can always try a test payment.
  const settings = await db.one("pricing_settings", "owners_can_pay", { id: "1" });
  const paidClosed = razorpay.keyId.startsWith("rzp_test_") && !profile?.is_admin && settings?.owners_can_pay !== true;
  const PAID_CLOSED = "Paid inspections open soon. With a launch code, your first inspection is free.";
  const checkout = (booking: { ref: string; amount_paise: number; razorpay_order_id: string; visit_no?: number; repriced?: boolean }) => json({
    key_id: razorpay.keyId,
    order_id: booking.razorpay_order_id,
    amount: booking.amount_paise,
    currency: "INR",
    ref: booking.ref,
    visit_no: booking.visit_no ?? null,
    repriced: booking.repriced ?? false,
    prefill: { name: profile?.full_name ?? "", email: profile?.email ?? user.email ?? "", contact: profile?.phone ?? "" },
  });

  // Booking opens once the admin has checked the place: OK for free visit (the free first
  // inspection only) or Fully verified.
  const proofReady = async (propertyId: string) => {
    const pl = await db.one("properties", "ownership_status", { id: propertyId, owner_id: user.id });
    return pl && ["free_ok", "verified"].includes(pl.ownership_status);
  };
  // A place that's only OK for its free visit takes no paid booking until its deed is checked.
  const DEED_FIRST = "We still need to check the deed for this place. You can book a paid inspection once it's fully verified.";
  const NEED_PROOF = "You can book an inspection once your place is verified. Send its papers, and we'll email you as soon as we've checked them.";
  // The promises the owner ticks on the booking form; their wording is in assets/live.js (BOOKING_PROMISES).
  const BOOKING_PROMISES = "booking-2026-12-29";
  const NEED_PROMISES = "Tick the three boxes at the end of the form first.";
  const DECLINED = "We couldn't confirm this place is yours, so it can't be booked. Write to us if you think that's wrong.";
  const USED_FREE = "You've already booked your free first inspection.";
  const isDuplicate = (e: unknown) => /23505|bookings_one_free_per_owner/.test(String((e as Error)?.message ?? e));
  const freeDone = (booking: { ref: string; visit_no?: number }) =>
    json({ free: true, ref: booking.ref, amount: 0, visit_no: booking.visit_no ?? 1 });
  const codeError = (e: unknown) => {
    const m = String((e as Error)?.message ?? e);
    const known = ["That code", "This code", "already had your free", "already had a free"].find((t) => m.includes(t));
    if (known) { const hit = m.match(/"message":"([^"]+)"/); return hit ? hit[1] : "That code can't be used now."; }
    if (/bookings_one_free_per_place/.test(m)) return "This place has already had a free inspection.";
    return null;
  };
  // A code the owner typed, checked against their account and place. Returns the code or an error.
  const offerCode = str(b.offer_code, 40).toUpperCase().replace(/\s+/g, "");
  const checkCode = async (propertyId: string, exclude?: string) => {
    const r = await db.rpc("offer_code_check", { p_code: offerCode, p_owner: user.id, p_property: propertyId, p_exclude: exclude ?? null });
    return r?.ok ? { code: r.code as string } : { error: (r?.error as string) ?? "That code doesn't work." };
  };
  // The price record for a code booking: the usual first-visit quote, marked free with the code.
  const codeQuote = (quote: Record<string, unknown>, code: string) =>
    ({ ...quote, free: true, by_code: code, list_price_paise: quote.amount_paise, amount_paise: 0, visit_no: 1 });

  // Paying for a booking that was started but not paid. The price is checked again, since the
  // owner may have paid for other inspections since (which changes which visit this is).
  if (b.retry_ref) {
    const bk = await db.one("bookings", "id,ref,amount_paise,status,razorpay_order_id,property_id", { ref: str(b.retry_ref, 20), owner_id: user.id });
    if (!bk) return json({ error: "Booking not found." }, 404);
    if (bk.status !== "awaiting_payment") return json({ error: "This booking is already paid." }, 409);
    const bkPlace = await db.one("properties", "ownership_status", { id: bk.property_id });
    if (bkPlace?.ownership_status === "declined") return json({ error: DECLINED }, 400);
    const quote = await db.rpc("quote_place", { p_property: bk.property_id, p_exclude: bk.id });
    if (offerCode) {
      const c = await checkCode(bk.property_id, bk.id);
      if (c.error) return json({ error: c.error }, 400);
      if (!(await proofReady(bk.property_id))) return json({ error: NEED_PROOF }, 400);
      try {
        await db.update("bookings", { id: bk.id, status: "awaiting_payment" }, {
          amount_paise: 0, visit_no: 1, inspector_paise: quote.inspector_paise, price_detail: codeQuote(quote, c.code!),
          free_offer: true, offer_code: c.code, status: "paid", razorpay_order_id: null,
        });
      } catch (e) {
        const m = codeError(e) ?? (isDuplicate(e) ? USED_FREE : null);
        if (m) return json({ error: m }, 409);
        throw e;
      }
      return freeDone({ ref: bk.ref, visit_no: 1 });
    }
    if (quote.free) {
      // It has become this owner's first inspection, so it's free.
      if (!(await proofReady(bk.property_id))) return json({ error: NEED_PROOF }, 400);
      try {
        await db.update("bookings", { id: bk.id, status: "awaiting_payment" }, {
          amount_paise: 0, visit_no: quote.visit_no, inspector_paise: quote.inspector_paise, price_detail: quote,
          free_offer: true, status: "paid", razorpay_order_id: null,
        });
      } catch (e) { if (isDuplicate(e)) return json({ error: codeError(e) ?? USED_FREE }, 409); throw e; }
      return freeDone({ ref: bk.ref, visit_no: quote.visit_no });
    }
    if (!paymentsReady) return noPayments();
    if (paidClosed) return json({ error: PAID_CLOSED }, 403);
    if (bkPlace?.ownership_status === "free_ok") return json({ error: DEED_FIRST }, 400);
    if (bkPlace?.ownership_status !== "verified") return json({ error: NEED_PROOF }, 400);
    const repriced = quote.amount_paise !== bk.amount_paise;
    if (repriced) { bk.amount_paise = quote.amount_paise; bk.razorpay_order_id = null; }
    await db.update("bookings", { id: bk.id }, {
      amount_paise: quote.amount_paise, visit_no: quote.visit_no, inspector_paise: quote.inspector_paise,
      price_detail: quote, ...(repriced ? { razorpay_order_id: null } : {}),
    });
    bk.visit_no = quote.visit_no;
    if (!bk.razorpay_order_id) {
      try { bk.razorpay_order_id = await makeOrder(bk.amount_paise, bk.ref, bk.id); }
      catch (e) { return json({ error: "Couldn't start the payment: " + (e as Error).message }, 502); }
      await db.update("bookings", { id: bk.id }, { razorpay_order_id: bk.razorpay_order_id });
    }
    return checkout({ ...bk, repriced });
  }

  // A new booking.
  const serviceId = str(b.service_id, 40);
  const service = serviceId ? await db.one("services", "id,bookable", { id: serviceId }) : null;
  if (!service?.bookable || service.id !== "inspection") return json({ error: "That service can't be booked yet." }, 400);

  if (str(b.declare_version, 40) !== BOOKING_PROMISES) return json({ error: NEED_PROMISES }, 400);

  const propertyId = str(b.property_id, 40);
  const place = /^[0-9a-f-]{36}$/.test(propertyId) ? await db.one("properties", "id,ownership_status", { id: propertyId, owner_id: user.id }) : null;
  if (!place) return json({ error: "Pick one of your places." }, 400);
  if (place.ownership_status === "declined") return json({ error: DECLINED }, 400);

  const visitDate = str(b.visit_date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(visitDate) || visitDate < earliestDate()) {
    return json({ error: "Pick a visit date at least two days from today." }, 400);
  }
  const slot = str(b.time_slot, 30);
  if (!SLOTS.includes(slot)) return json({ error: "Pick a time slot." }, 400);
  const kind = KEY_KINDS.includes(str(b.key_holder_kind, 40)) ? str(b.key_holder_kind, 40) : null;
  if (!kind) return json({ error: "Say who holds the key." }, 400);
  const contactName = str(b.key_contact_name, 80), contactPhone = str(b.key_contact_phone, 20);
  // With a spare key we hold, a contact at the place is optional; otherwise we need who opens the door.
  const needContact = kind !== SPARE_KEY;
  if ((needContact || contactName || contactPhone) && (!contactName || !/^[+0-9 ()-]{7,20}$/.test(contactPhone))) {
    return json({ error: "Add the key holder's name and phone number." }, 400);
  }
  const focus = Array.isArray(b.focus) ? (b.focus as unknown[]).filter((f): f is string => typeof f === "string" && FOCUS.includes(f)) : [];
  const lang = LANGS.includes(str(b.summary_language, 20)) ? str(b.summary_language, 20) : "English";

  let quote = await db.rpc("quote_place", { p_property: place.id });
  let code: string | null = null;
  if (offerCode) {
    const c = await checkCode(place.id);
    if (c.error) return json({ error: c.error }, 400);
    code = c.code!;
    quote = codeQuote(quote, code);
  }
  const free = quote.free === true;
  if (free && !(await proofReady(place.id))) return json({ error: NEED_PROOF }, 400);
  if (!free && !paymentsReady) return noPayments();
  if (!free && paidClosed) return json({ error: PAID_CLOSED }, 403);
  if (!free && place.ownership_status === "free_ok") return json({ error: DEED_FIRST }, 400);
  if (!free && place.ownership_status !== "verified") return json({ error: NEED_PROOF }, 400);

  let ref = newRef();
  for (let i = 0; i < 3; i++) {
    if (!(await db.one("bookings", "id", { ref }))) break;
    ref = newRef();
  }

  let booking;
  try {
    booking = await db.insert("bookings", {
      ref, owner_id: user.id, property_id: place.id, service_id: service.id,
      visit_date: visitDate, time_slot: slot, key_holder_kind: kind,
      key_contact_name: contactName || null, key_contact_phone: contactPhone || null,
      focus, notes: str(b.notes, 1000) || null, summary_language: lang,
      amount_paise: quote.amount_paise, visit_no: quote.visit_no,
      inspector_paise: quote.inspector_paise, price_detail: quote,
      declared_version: BOOKING_PROMISES, declared_at: new Date().toISOString(),
      ...(free ? { free_offer: true, status: "paid" } : {}),
      ...(code ? { offer_code: code } : {}),
    });
  } catch (e) {
    const m = code ? codeError(e) : null;
    if (m) return json({ error: m }, 409);
    if (free && isDuplicate(e)) return json({ error: codeError(e) ?? USED_FREE }, 409);
    console.error(e); return json({ error: "Couldn't save the booking." }, 500);
  }
  if (free) return freeDone(booking);

  let orderId: string;
  try { orderId = await makeOrder(booking.amount_paise, booking.ref, booking.id); }
  catch (e) { return json({ error: "Couldn't start the payment: " + (e as Error).message, ref: booking.ref }, 502); }
  await db.update("bookings", { id: booking.id }, { razorpay_order_id: orderId });

  return checkout({ ...booking, razorpay_order_id: orderId });
});
