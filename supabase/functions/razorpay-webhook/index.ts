// Razorpay webhook: a backstop that marks bookings paid even if the owner closed the
// page before the dashboard could confirm. Subscribe to "payment.captured" and "order.paid".
import { db, hmacHex, safeEqual, serve } from "../_shared/common.ts";

serve(async (req) => {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  const secret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET") ?? "";
  const raw = await req.text();
  const given = req.headers.get("X-Razorpay-Signature") ?? "";
  if (!secret || !safeEqual(await hmacHex(secret, raw), given)) return new Response("Bad signature", { status: 400 });

  let evt: any;
  try { evt = JSON.parse(raw); } catch { return new Response("Bad body", { status: 400 }); }
  const payment = evt?.payload?.payment?.entity;
  const order = evt?.payload?.order?.entity;
  const orderId: string | undefined = payment?.order_id ?? order?.id;

  if ((evt.event === "payment.captured" || evt.event === "order.paid") && orderId) {
    await db.update("bookings", { razorpay_order_id: orderId, status: "awaiting_payment" },
      { status: "paid", razorpay_payment_id: payment?.id ?? null, paid_at: new Date().toISOString() });
  }
  return new Response("ok");
});
