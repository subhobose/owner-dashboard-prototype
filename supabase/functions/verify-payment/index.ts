// Called by the dashboard after Razorpay Checkout succeeds. Checks Razorpay's signature
// (HMAC-SHA256 of "order_id|payment_id" with the key secret) and marks the booking paid.
import { cors, db, hmacHex, json, razorpay, requestUser, safeEqual, serve } from "../_shared/common.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const user = await requestUser(req);
  if (!user) return json({ error: "Please sign in again." }, 401);

  let b: Record<string, string>;
  try { b = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const orderId = String(b.razorpay_order_id ?? ""), paymentId = String(b.razorpay_payment_id ?? "");
  const signature = String(b.razorpay_signature ?? "");
  if (!orderId || !paymentId || !signature) return json({ error: "Missing payment details." }, 400);

  const bk = await db.one("bookings", "id,ref,status", { razorpay_order_id: orderId, owner_id: user.id });
  if (!bk) return json({ error: "Booking not found." }, 404);

  const expected = await hmacHex(razorpay.keySecret, `${orderId}|${paymentId}`);
  if (!razorpay.keySecret || !safeEqual(expected, signature)) {
    return json({ error: "We couldn't confirm this payment. If money left your account, it will be refunded." }, 400);
  }

  if (bk.status === "awaiting_payment") {
    await db.update("bookings", { id: bk.id, status: "awaiting_payment" },
      { status: "paid", razorpay_payment_id: paymentId, paid_at: new Date().toISOString() });
  }
  return json({ ok: true, ref: bk.ref });
});
