// The inspector's phone page (inspect.html) talks only to this function. There's no sign-in:
// each inspector has a private link with a long random key, and only its hash is stored.
// Body: { key, action, ... }
//   me        → the inspector and their visits (today and the next two weeks, and the last 3 days)
//   start     → { booking_id, mime, started_at, lat, lng, accuracy } starts an upload; returns video_id
//   sign      → { video_id, parts: [1, 2, ...] } signed URLs to PUT those parts straight to storage
//   complete  → { video_id, parts: [{ n, etag }], bytes, duration_s, ended_at, lat, lng, accuracy }
//   discard   → { video_id } drops an upload that won't be finished
import { cors, db, json, serve, storageLink } from "../_shared/common.ts";
import { multipart, s3Ready } from "../_shared/s3.ts";

const PART = 8 * 1024 * 1024;   // 8 MB parts: small enough to re-send quickly on a weak connection
const MAX_PARTS = 250;          // up to about 2 GB per recording
const MIMES: Record<string, string> = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
const DAY = 864e5;

const num = (v: unknown, lo: number, hi: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
const when = (v: unknown) => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  // The phone's clock: accept anything within 30 days back (a phone left offline) and a day ahead of ours.
  return Number.isFinite(t) && t > Date.now() - 30 * DAY && t < Date.now() + DAY ? new Date(t).toISOString() : null;
};
async function sha256hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const body = await req.json().catch(() => ({}));
  const key = typeof body.key === "string" ? body.key : "";
  if (key.length < 30 || key.length > 100) return json({ error: "BAD_LINK" }, 401);

  const link = await db.one("inspector_links", "inspector_id", { key_hash: await sha256hex(key) });
  if (!link) return json({ error: "BAD_LINK" }, 401);
  const me = await db.one("inspectors", "id,name,photo_path,active", { id: link.inspector_id });
  if (!me || !me.active) return json({ error: "BAD_LINK" }, 401);

  // A visit this inspector may record: assigned to them, set up, and not finished.
  const visit = async (id: unknown) => {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) return null;
    const b = await db.one("bookings", "id,status,inspector_id", { id });
    return b && b.inspector_id === me.id && ["scheduled", "visited"].includes(b.status) ? b : null;
  };
  const video = async (id: unknown) => {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) return null;
    const v = await db.one("visit_videos", "*", { id });
    return v && v.inspector_id === me.id ? v : null;
  };

  switch (body.action) {
    case "me": {
      await db.update("inspector_links", { inspector_id: me.id }, { last_used_at: new Date().toISOString() });
      const from = new Date(Date.now() - 3 * DAY).toISOString().slice(0, 10);
      const to = new Date(Date.now() + 14 * DAY).toISOString().slice(0, 10);
      const rows = await db.get(
        "bookings?select=id,ref,status,visit_date,time_slot,visit_at,visit_code,key_holder_kind,key_contact_name,key_contact_phone,notes,focus," +
        "properties(label,kind,address,locality,pincode,floor_no,floors,bedrooms,living_rooms,kitchens,bathrooms,has_terrace,has_garden,occupancy)," +
        "visit_videos(id,status,bytes,duration_s,started_at,completed_at)" +
        `&inspector_id=eq.${me.id}&status=in.(scheduled,visited)&visit_date=gte.${from}&visit_date=lte.${to}&order=visit_date.asc,visit_at.asc`);
      const photo = me.photo_path ? await storageLink("inspector-photos", me.photo_path, 86400) : null;
      return json({
        inspector: { name: me.name, photo }, storage_ready: s3Ready(), part_size: PART,
        visits: rows.map((b: any) => ({ ...b, videos: (b.visit_videos || []).filter((v: any) => v.status !== "discarded"), visit_videos: undefined })),
      });
    }

    case "start": {
      if (!s3Ready()) return json({ error: "NO_STORAGE" }, 503);
      const b = await visit(body.booking_id);
      if (!b) return json({ error: "NOT_YOUR_VISIT" }, 403);
      const mime = String(body.mime || "").split(";")[0].trim().toLowerCase();
      if (!MIMES[mime]) return json({ error: "BAD_TYPE" }, 400);
      const started = when(body.started_at);
      if (!started) return json({ error: "BAD_TIME" }, 400);
      const id = crypto.randomUUID();
      const objectKey = `visits/${b.id}/${started.slice(0, 10)}-${id}.${MIMES[mime]}`;
      const uploadId = await multipart.create(objectKey, mime);
      await db.insert("visit_videos", {
        id, booking_id: b.id, inspector_id: me.id, object_key: objectKey, mime, upload_id: uploadId, started_at: started,
        start_lat: num(body.lat, -90, 90), start_lng: num(body.lng, -180, 180), start_accuracy_m: num(body.accuracy, 0, 1e6),
      });
      return json({ video_id: id, part_size: PART });
    }

    case "sign": {
      const v = await video(body.video_id);
      if (!v || v.status !== "uploading") return json({ error: "NO_UPLOAD" }, 404);
      const parts = Array.isArray(body.parts) ? body.parts.filter((n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_PARTS).slice(0, 20) : [];
      if (!parts.length) return json({ error: "NO_PARTS" }, 400);
      const urls: Record<number, string> = {};
      for (const n of parts) urls[n] = await multipart.partUrl(v.object_key, v.upload_id, n);
      return json({ urls });
    }

    case "complete": {
      const v = await video(body.video_id);
      if (!v) return json({ error: "NO_UPLOAD" }, 404);
      if (v.status === "ready") return json({ ok: true, already: true });
      if (v.status !== "uploading") return json({ error: "NO_UPLOAD" }, 404);
      const parts = Array.isArray(body.parts) ? body.parts : [];
      const clean = parts
        .filter((p: any) => p && Number.isInteger(p.n) && p.n >= 1 && p.n <= MAX_PARTS && typeof p.etag === "string" && /^"?[\w-]{1,100}"?$/.test(p.etag))
        .map((p: any) => ({ n: p.n, etag: p.etag }));
      if (!clean.length || clean.length !== parts.length) return json({ error: "NO_PARTS" }, 400);
      const done = await multipart.complete(v.object_key, v.upload_id, clean);
      // A retry after a dropped answer: the file may already be finished.
      if (!done.ok && !(await multipart.head(v.object_key))) {
        console.error("complete failed", done);
        return json({ error: "STORAGE_REFUSED", code: done.code }, 502);
      }
      const size = await multipart.head(v.object_key);
      await db.update("visit_videos", { id: v.id }, {
        status: "ready", upload_id: null, completed_at: new Date().toISOString(),
        bytes: size ?? num(body.bytes, 0, 1e11), duration_s: num(body.duration_s, 0, 86400) === null ? null : Math.round(body.duration_s),
        ended_at: when(body.ended_at),
        end_lat: num(body.lat, -90, 90), end_lng: num(body.lng, -180, 180), end_accuracy_m: num(body.accuracy, 0, 1e6),
      });
      const b = await db.one("bookings", "id,status", { id: v.booking_id });
      if (b && b.status === "scheduled") await db.update("bookings", { id: b.id }, { status: "visited" });
      return json({ ok: true });
    }

    case "discard": {
      const v = await video(body.video_id);
      if (!v || v.status !== "uploading") return json({ ok: true });
      await multipart.abort(v.object_key, v.upload_id);
      await db.update("visit_videos", { id: v.id }, { status: "discarded", upload_id: null });
      return json({ ok: true });
    }
  }
  return json({ error: "Unknown action" }, 400);
});
