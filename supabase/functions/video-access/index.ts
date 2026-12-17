// The dashboard's side of the walkthrough videos. Needs a signed-in user.
// Body: { action, ... }
//   play       → { video_id }      the owner of that visit, or an admin: a link that plays for 3 hours
//   issue_link → { inspector_id }  admins only: makes (or replaces) an inspector's private phone link key
//   share      → { video_id }      admins only: share a Drive video with the owner again (after
//                                    they sign in with a Google address, say)
//   test_link  →                   admins only: a one-time phone test link for a sakha applicant (48 hours, one video)
//   test_share → { reset? }        admins only: the one shared phone test link for every applicant
//   test_play  → { test_id }       admins only: plays that test's video
//   test_delete → { test_id }      admins only: deletes that test, its video file (Drive or S3) and its photos for good
//   photos     → { booking_id } or { test_id }  photos taken during the recording, with links that work
//                for 3 hours. Admins get every photo; the owner only those attached to a finding in
//                their published report.
//   photo_delete → { photo_id }    admins only: deletes one photo
// GET ?v=&e=&s=  a signed 3-hour address from "play": streams a Drive video through the storage
//                account, so it plays in the site's own player with no Google sign-in on the viewer's side.
import { cors, db, hmacHex, json, requestUser, safeEqual, serve, storageLink, storageRemove } from "../_shared/common.ts";
import { presign, s3, s3Ready } from "../_shared/s3.ts";
import { drive } from "../_shared/google.ts";
import { googleAccess, issueInspectorKey, randomKey, sha256hex } from "../_shared/settings.ts";

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);

const FUNCTIONS = (Deno.env.get("PUBLIC_FUNCTIONS_URL") ?? `${Deno.env.get("SUPABASE_URL")}/functions/v1`).replace(/\/+$/, "");
const SIGN_KEY = "video-stream:" + (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY") ?? "");
const STREAM_HOURS = 3;
async function streamUrl(id: string) {
  const e = Math.floor(Date.now() / 1000) + STREAM_HOURS * 3600;
  return `${FUNCTIONS}/video-access?v=${id}&e=${e}&s=${await hmacHex(SIGN_KEY, `${id}.${e}`)}`;
}
const vcors = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges" };
const plain = (msg: string, status: number) => new Response(msg, { status, headers: { ...vcors, "Content-Type": "text/plain; charset=utf-8" } });

async function stream(req: Request) {
  const u = new URL(req.url);
  const id = u.searchParams.get("v"), e = Number(u.searchParams.get("e")), sig = u.searchParams.get("s") ?? "";
  if (!isUuid(id) || !e || !sig) return plain("No such video.", 404);
  if (!safeEqual(sig, await hmacHex(SIGN_KEY, `${id}.${e}`))) return plain("No such video.", 404);
  if (e * 1000 < Date.now()) return plain("This video link has run out. Go back to your dashboard and press Play again.", 403);
  // A visit video, or an applicant's phone test.
  const v = await db.one("visit_videos", "id,status,storage,drive_file_id,mime", { id }) ?? await db.one("camera_tests", "id,status,storage,drive_file_id,mime", { id });
  if (!v || v.status !== "ready" || v.storage !== "drive" || !v.drive_file_id) return plain("No such video.", 404);
  const g = await googleAccess();
  if (!g) return plain("The video can't be reached right now.", 503);
  const r = await drive.media(g.token, v.drive_file_id, req.headers.get("range"));
  if (!r.ok) { await r.body?.cancel(); return plain(r.status === 416 ? "Range not available." : "The video can't be reached right now.", r.status === 416 ? 416 : 502); }
  const h = new Headers({ ...vcors, "Accept-Ranges": "bytes", "Content-Type": (v.mime || r.headers.get("content-type") || "video/mp4").split(";")[0],
    "Cache-Control": "private, max-age=3600", "Content-Disposition": "inline" });
  for (const k of ["content-length", "content-range"]) { const x = r.headers.get(k); if (x) h.set(k, x); }
  if (req.method === "HEAD") { await r.body?.cancel(); return new Response(null, { status: r.status, headers: h }); }
  return new Response(r.body, { status: r.status, headers: h });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET" || req.method === "HEAD") return await stream(req);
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
      kind: "drive", url: await streamUrl(v.id), embed: `https://drive.google.com/file/d/${v.drive_file_id}/preview`,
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

  if (body.action === "test_link") {
    if (!admin) return json({ error: "Admins only" }, 403);
    // The applicant types their own name on the test page.
    const key = randomKey();
    const row = await db.insert("camera_tests", { key_hash: await sha256hex(key), created_by: user.id });
    const id = Array.isArray(row) ? row[0]?.id : row?.id;
    return json({ key, id: id ?? null });
  }

  if (body.action === "test_share") {
    if (!admin) return json({ error: "Admins only" }, 403);
    // The one shared phone-test link. reset: true makes a new one, and the old one stops working at once.
    let row = await db.one("camera_test_share", "key,created_at", { id: "1" });
    if (!row || body.reset === true) row = await db.upsert("camera_test_share", { id: 1, key: randomKey(24), created_by: user.id, created_at: new Date().toISOString() });
    return json({ key: row.key, created_at: row.created_at });
  }

  if (body.action === "test_play") {
    if (!admin) return json({ error: "Admins only" }, 403);
    if (!isUuid(body.test_id)) return json({ error: "No such video" }, 404);
    const v = await db.one("camera_tests", "id,object_key,mime,status,storage,drive_file_id", { id: body.test_id });
    if (!v || v.status !== "ready") return json({ error: "No such video" }, 404);
    if (v.storage === "drive") return json({
      kind: "drive", url: await streamUrl(v.id), embed: `https://drive.google.com/file/d/${v.drive_file_id}/preview`,
      open: `https://drive.google.com/file/d/${v.drive_file_id}/view`, mime: v.mime,
    });
    if (!s3Ready()) return json({ error: "Video storage isn't set up yet." }, 503);
    return json({ url: await presign("GET", v.object_key, {}, 3 * 3600), mime: v.mime });
  }

  if (body.action === "test_delete") {
    if (!admin) return json({ error: "Admins only" }, 403);
    if (!isUuid(body.test_id)) return json({ error: "No such test" }, 404);
    const v = await db.one("camera_tests", "id,storage,drive_file_id,object_key", { id: body.test_id });
    if (!v) return json({ ok: true, gone: true });
    // The file first, so a test row is never removed while its video stays behind.
    if (v.storage === "drive" && v.drive_file_id) {
      const g = await googleAccess();
      if (!g) return json({ error: "The storage Google account isn't connected, so the video can't be deleted from Drive." }, 503);
      const err = await drive.deleteFile(g.token, v.drive_file_id);
      if (err) return json({ error: `Couldn't delete the video from Drive: ${err}` }, 502);
    } else if (v.storage === "s3" && v.object_key && s3Ready()) {
      const r = await s3("DELETE", v.object_key).catch(() => null);
      await r?.body?.cancel().catch(() => {});
      if (!r || (!r.ok && r.status !== 404)) return json({ error: "Couldn't delete the video from storage." }, 502);
    }
    const shots = await db.get(`visit_photos?select=path&test_id=eq.${v.id}`);
    if (shots.length && !(await storageRemove("visit-photos", shots.map((x: any) => x.path)))) return json({ error: "Couldn't delete the test's photos." }, 502);
    await db.del("camera_tests", { id: v.id });
    return json({ ok: true });
  }

  if (body.action === "photos") {
    const cols = "id,booking_id,test_id,rec_key,kind,room,at_s,taken_at,path,width,height,note,created_at";
    let rows: any[] = [];
    if (isUuid(body.test_id)) {
      if (!admin) return json({ error: "Admins only" }, 403);
      rows = await db.get(`visit_photos?select=${cols}&test_id=eq.${body.test_id}&order=created_at`);
    } else if (isUuid(body.booking_id)) {
      rows = await db.get(`visit_photos?select=${cols}&booking_id=eq.${body.booking_id}&order=created_at`);
      if (!admin) {
        const b = await db.one("bookings", "owner_id", { id: body.booking_id });
        if (!b || b.owner_id !== user.id) return json({ error: "No such visit" }, 404);
        const rep = await db.one("reports", "findings,published_at", { booking_id: body.booking_id });
        const shown = new Set<string>();
        if (rep?.published_at && Array.isArray(rep.findings)) for (const f of rep.findings) for (const id of (Array.isArray(f?.p) ? f.p : [])) shown.add(String(id));
        rows = rows.filter((x) => shown.has(x.id)).map((x) => ({ ...x, rec_key: null }));
      }
    } else return json({ error: "No such visit" }, 404);
    const photos = [];
    for (const x of rows) photos.push({ ...x, path: undefined, url: await storageLink("visit-photos", x.path, 3 * 3600) });
    return json({ photos });
  }

  if (body.action === "photo_delete") {
    if (!admin) return json({ error: "Admins only" }, 403);
    if (!isUuid(body.photo_id)) return json({ ok: true, gone: true });
    const p = await db.one("visit_photos", "id,path", { id: body.photo_id });
    if (!p) return json({ ok: true, gone: true });
    if (!(await storageRemove("visit-photos", [p.path]))) return json({ error: "Couldn't delete the photo." }, 502);
    await db.del("visit_photos", { id: p.id });
    return json({ ok: true });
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
