// The dashboard's side of the walkthrough videos. Needs a signed-in user.
// Body: { action, ... }
//   play       → { video_id }      the owner of that visit, or an admin: a link that plays for 3 hours
//   issue_link → { inspector_id }  admins only: makes (or replaces) an inspector's private phone link key
//   share      → { video_id }      admins only: share a Drive video with the owner again (after
//                                    they sign in with a Google address, say)
import { cors, db, json, requestUser, serve } from "../_shared/common.ts";
import { presign, s3Ready } from "../_shared/s3.ts";
import { drive } from "../_shared/google.ts";
import { googleAccess, issueInspectorKey } from "../_shared/settings.ts";

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);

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
    const v = await db.one("visit_videos", "id,booking_id,object_key,mime,status,storage,drive_file_id,shared_with,share_error", { id: body.video_id });
    if (!v || v.status !== "ready") return json({ error: "No such video" }, 404);
    if (!admin) {
      const b = await db.one("bookings", "owner_id", { id: v.booking_id });
      if (!b || b.owner_id !== user.id) return json({ error: "No such video" }, 404);
    }
    // Drive videos play in Drive's own player, for the Google address they're shared with.
    if (v.storage === "drive") return json({
      kind: "drive", embed: `https://drive.google.com/file/d/${v.drive_file_id}/preview`,
      open: `https://drive.google.com/file/d/${v.drive_file_id}/view`,
      shared_with: admin ? v.shared_with : v.shared_with, share_error: admin ? v.share_error : null, mime: v.mime,
    });
    if (!s3Ready()) return json({ error: "Video storage isn't set up yet." }, 503);
    return json({ url: await presign("GET", v.object_key, {}, 3 * 3600), mime: v.mime });
  }

  if (body.action === "issue_link") {
    if (!admin) return json({ error: "Admins only" }, 403);
    if (!isUuid(body.inspector_id)) return json({ error: "No such inspector" }, 404);
    const insp = await db.one("inspectors", "id,active", { id: body.inspector_id });
    if (!insp) return json({ error: "No such inspector" }, 404);
    // One link per inspector: a new one replaces the old, which stops working at once.
    return json({ key: await issueInspectorKey(insp.id) });
  }

  if (body.action === "share") {
    if (!admin) return json({ error: "Admins only" }, 403);
    if (!isUuid(body.video_id)) return json({ error: "No such video" }, 404);
    const v = await db.one("visit_videos", "id,booking_id,storage,drive_file_id", { id: body.video_id });
    if (!v || v.storage !== "drive" || !v.drive_file_id) return json({ error: "No such video" }, 404);
    const g = await googleAccess();
    if (!g) return json({ error: "The storage Google account isn't connected." }, 503);
    const b = (await db.get(`bookings?select=profiles(email)&id=eq.${v.booking_id}`))[0];
    const to = typeof body.email === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email) ? body.email.trim() : b?.profiles?.email;
    if (!to) return json({ error: "The owner has no email address." }, 400);
    const err = await drive.shareWith(g.token, v.drive_file_id, to);
    await db.update("visit_videos", { id: v.id }, err ? { share_error: err } : { shared_with: to, share_error: null });
    return err ? json({ error: err }, 502) : json({ ok: true, shared_with: to });
  }

  return json({ error: "Unknown action" }, 400);
});
