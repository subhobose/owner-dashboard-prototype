// Sends the message queue (public.notifications): emails to owners from the storage Google
// account, and Telegram messages to inspectors from the business's bot. Both are free.
// Secrets: TELEGRAM_BOT_TOKEN  from Telegram's @BotFather
//          PUBLIC_SITE_URL     where the site lives (has a default)

const TG = {
  token: Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "",
  api: Deno.env.get("TELEGRAM_API_BASE") ?? "https://api.telegram.org",
};
export const telegramReady = () => !!TG.token;
export const SITE = (Deno.env.get("PUBLIC_SITE_URL") ?? "https://subhobose.github.io/owner-dashboard-prototype").replace(/\/+$/, "");

export async function telegram(method: string, body: Record<string, unknown>) {
  const res = await fetch(`${TG.api}/bot${TG.token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.ok) {
    const err = new Error(`Telegram said ${res.status}: ${d.description ?? ""}`);
    (err as any).status = res.status;
    throw err;
  }
  return d.result;
}
// The secret Telegram sends back with each update, so nobody else can pretend to be Telegram.
export async function telegramHookSecret() {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("mamabari-hook:" + TG.token));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}

// ---------- Wording ----------
const htmlEsc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const rupees = (paise: number) => "₹" + Math.round(paise / 100).toLocaleString("en-IN");

function visitWhen(b: any, tz: string) {
  const zone = tz || "Asia/Kolkata";
  if (b.visit_at) {
    const t = new Date(b.visit_at);
    const here = t.toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: zone });
    if (zone === "Asia/Kolkata") return here;
    const kol = t.toLocaleString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
    return `${here} your time (${kol} in Kolkata)`;
  }
  const d = new Date(b.visit_date + "T12:00:00+05:30").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  return `${d}, ${b.time_slot} (Kolkata time)`;
}
const placeName = (p: any) => [p?.label, p?.locality].filter(Boolean).join(", ") || "your place";

export function emailBody(title: string, paras: string[], button?: { text: string; url: string }, why = "you booked a visit to your place") {
  const text = [title, "", ...paras.flatMap((p) => [p, ""]), button ? `${button.text}: ${button.url}` : "", "", "mamaBARI, Kolkata"].join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#1c1c1c">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<p style="font-size:13px;letter-spacing:.08em;margin:0 0 18px"><b>mamaBARI</b></p>
<h1 style="font-size:22px;line-height:1.3;margin:0 0 16px">${htmlEsc(title)}</h1>
${paras.map((p) => `<p style="font-size:15px;line-height:1.55;margin:0 0 14px">${htmlEsc(p)}</p>`).join("")}
${button ? `<p style="margin:22px 0"><a href="${htmlEsc(button.url)}" style="background:#f5c400;color:#111;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px;display:inline-block">${htmlEsc(button.text)}</a></p>` : ""}
<p style="font-size:12px;color:#777;margin-top:28px">mamaBARI, Kolkata. You get this email because ${htmlEsc(why)}.</p>
</div></body></html>`;
  return { text, html };
}

// What to send for one queued item, or why not. `n` comes with its booking, place, owner and
// inspector already read.
// A step-by-step email to an owner (kind owner_note), worded where it was queued.
export function ownerNote(n: any) {
  const link = `${SITE}/dashboard.html#${n.link || "home"}`;
  const paras = String(n.body || "").split(/\n\n+/).map((x) => x.trim()).filter(Boolean);
  const title = String(n.subject || "An update from mamaBARI").replace(/[\r\n]/g, " ");
  return { subject: title, ...emailBody(title, paras, { text: "Open mamaBARI", url: link }, "you have a mamaBARI account") };
}

export function compose(n: any, ctx: { inspectorLink?: string; moved?: boolean; ownerTz?: string; ownerEmail?: string }) {
  const b = n.booking, p = b?.properties, owner = b?.profiles;
  const page = `${SITE}/dashboard.html#booking/${encodeURIComponent(b?.ref ?? "")}`;
  const tz = ctx.ownerTz || owner?.time_zone || "Asia/Kolkata";
  switch (n.kind) {
    case "booking_paid":
      return { to: "owner", subject: `Booking ${b.ref} confirmed`, ...emailBody(`Your booking ${b.ref} is confirmed`, [
        b.free_offer
          ? `Your free first inspection of ${placeName(p)} is booked for ${visitWhen(b, tz)}. There's nothing to pay.`
          : `We've received ${rupees(b.amount_paise)} for the inspection of ${placeName(p)}, on ${visitWhen(b, tz)}.`,
        "We'll email you again when your sakha (property inspector) has been assigned, with the visit code you'll read out to them on a short call at the door.",
      ], { text: "See your booking", url: page }) };
    case "visit_set": {
      const name = n.inspector?.name, who = name ?? "your sakha";
      return { to: "owner", subject: `Your sakha for ${placeName(p)} has been assigned`, ...emailBody("Your sakha (property inspector) has been assigned", [
        `${name ? name + " will visit" : "They'll visit"} ${placeName(p)} on ${visitWhen(b, tz)}.`,
        b.visit_code ? `Your visit code is ${b.visit_code}. On the call at the door, check ${who}'s face and ID card, then read them this code: it unlocks their recording. Only you have it, so keep it to yourself until then.` : "",
        b.live_link ? `Join the short call at the start of the visit. Once you've read out the code, ${who} hangs up and records the walkthrough. Call link (also on your booking page): ${b.live_link}` : "If you can't join a call, reply to this email and we'll check your sakha in for you.",
      ].filter(Boolean), { text: "See your booking", url: page }) };
    }
    case "video_ready":
      return { to: "owner", subject: `The walkthrough video of ${placeName(p)} is ready`, ...emailBody(`Your walkthrough video is ready`, [
        `Your sakha's video of ${placeName(p)} is on your booking page now. Press Play there to watch it in Google Drive. The one-page summary follows within 48 hours.`,
      ].filter(Boolean), { text: "Watch the video", url: page }) };
    case "report_ready":
      return { to: "owner", subject: `Your inspection summary for ${placeName(p)} is ready`, ...emailBody(`Your inspection summary is ready`, [
        `What's fine, what needs watching and what needs fixing at ${placeName(p)}, with the video, is on your booking page.`,
        "If a room was missed, you can ask for a free redo there within 7 days.",
      ], { text: "Read the summary", url: page }) };
    case "visit_assigned": {
      const addr = [p?.label, p?.flat_no, p?.building, p?.address, p?.locality, [p?.city, p?.pincode].filter(Boolean).join(" "), p?.district !== p?.city ? p?.district : null].filter(Boolean).join(", ");
      const keys = [b.key_holder_kind, b.key_contact_name, b.key_contact_phone].filter(Boolean).join(" · ");
      const lines = [
        ctx.moved ? "Visit changed · ভিজিট বদলেছে" : "New visit · নতুন ভিজিট",
        "",
        visitWhen(b, "Asia/Kolkata"),
        addr,
        keys ? `Keys: ${keys}` : "",
        b.live_link ? `Call at the door (Google Meet): ${b.live_link}` : "",
        "At the door, join the call and show the owner your face and ID card. The owner reads you the visit code: type it on your page to unlock recording.",
        "",
        "Open your mamaBARI page to type the code, record the walkthrough and upload it.",
      ].filter((x, i, a) => x !== "" || (i > 0 && a[i - 1] !== ""));
      return { to: "inspector", text: lines.join("\n"), button: ctx.inspectorLink ? { text: "Open my visits · আমার ভিজিট", url: ctx.inspectorLink } : null };
    }
  }
  return null;
}
