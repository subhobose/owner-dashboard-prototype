// The dashboard's side of the walkthrough videos. Needs a signed-in user.
// Body: { action, ... }
//   play       → { video_id }      the owner of that visit, or an admin: a link that plays for 3 hours
//   issue_link → { inspector_id }  admins only: makes (or replaces) an inspector's private phone link key
import { cors, db, json, requestUser, serve } from "../_shared/common.ts";
import { presign, s3Ready } from "../_shared/s3.ts";

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);
async function sha256hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const user = await requestUser(req);
  if (!user) return json({ error: "Please sign in again." }, 401);
  const body = await req.json().catch(() => ({}));
  const profile = await db.one("profiles", "id,is_admin", { id: user.id });
  const admin = !!profile?.is_admin;

  if (body.action === "play") {
    if (!isUuid(body.video_id)) return json({ error: "No such video" }, 404);
    const v = await db.one("visit_videos", "id,booking_id,object_key,mime,status", { id: body.video_id });
    if (!v || v.status !== "ready") return json({ error: "No such video" }, 404);
    if (!admin) {
      const b = await db.one("bookings", "owner_id", { id: v.booking_id });
      if (!b || b.owner_id !== user.id) return json({ error: "No such video" }, 404);
    }
    if (!s3Ready()) return json({ error: "Video storage isn't set up yet." }, 503);
    return json({ url: await presign("GET", v.object_key, {}, 3 * 3600), mime: v.mime });
  }

  if (body.action === "issue_link") {
    if (!admin) return json({ error: "Admins only" }, 403);
    if (!isUuid(body.inspector_id)) return json({ error: "No such inspector" }, 404);
    const insp = await db.one("inspectors", "id,active", { id: body.inspector_id });
    if (!insp) return json({ error: "No such inspector" }, 404);
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const key = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const hash = await sha256hex(key);
    // One link per inspector: a new one replaces the old, which stops working at once.
    const had = await db.one("inspector_links", "inspector_id", { inspector_id: insp.id });
    if (had) await db.update("inspector_links", { inspector_id: insp.id }, { key_hash: hash, created_at: new Date().toISOString(), last_used_at: null });
    else await db.insert("inspector_links", { inspector_id: insp.id, key_hash: hash });
    return json({ key });
  }

  return json({ error: "Unknown action" }, 400);
});
