// The inspector's phone page (inspect.html) talks only to this function. There's no sign-in:
// each inspector has a private link with a long random key, and only its hash is stored.
// Body: { key, action, ... }
//   me        → the inspector and their visits (today and the next two weeks, and the last 3 days)
//   verify    → { booking_id, code } the visit code the owner reads out on the call at the door;
//               the right one unlocks recording for that visit (5 wrong tries lock it)
//   start     → { booking_id, mime, started_at, lat, lng, accuracy } starts an upload; returns video_id
//   sign      → { video_id, parts: [1, 2, ...] } signed URLs to PUT those parts straight to storage
//   complete  → { video_id, parts: [{ n, etag }], bytes, duration_s, ended_at, lat, lng, accuracy }
//   discard   → { video_id } drops an upload that won't be finished
//   discarded → { booking_id, rec_key, mime, started_at, duration_s, bytes, lat, lng, accuracy } notes a recording
//               the sakha deleted on the phone to record again (nothing of it was sent), for the office to see
//   telegram  → the inspector's one-time link to the mamaBARI Telegram bot, for visit messages
//   photo       → raw JPEG bytes, with x-mb-key and x-mb-photo (URL-encoded JSON: client_id, booking_id,
//                 rec_key, room, kind, at_s, taken_at, width, height, note) headers: a photo taken during
//                 the recording. Sending the same client_id again is fine. The phone test sends test: true.
//   photo_note   → { client_id, note } a word on a photo, from the review screen after recording
//   photo_remove → { client_id } takes back a photo the sakha didn't mean to take
// With Google Drive as the storage (an admin connected the storage Google account), "start" answers
// with an upload address on Google and these take over from "sign":
//   drive_state → { video_id } how many bytes Google has, or that the file is finished
//   drive_piece → raw bytes, with x-mb-key, x-mb-video and x-mb-offset headers: a piece sent through
//                 here, for phones whose browser can't send it to Google directly
import { cors, db, json, serve, storageLink, storagePut, storageRemove } from "../_shared/common.ts";
import { multipart, s3Ready } from "../_shared/s3.ts";
import { drive } from "../_shared/google.ts";
import { telegramReady } from "../_shared/notify.ts";
import { getConfig, googleAccess, googleLinked, randomKey, sha256hex } from "../_shared/settings.ts";

const PART = 8 * 1024 * 1024;   // 8 MB parts: small enough to re-send quickly on a weak connection
const MAX_PARTS = 250;          // up to about 2 GB per recording
const MIMES: Record<string, string> = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
const DAY = 864e5;

// The sakha's dust rating for each room: [{ room, level 1 to 3 }], one per room, at most 40.
const cleanDust = (v: unknown) => {
  const out: { room: string; level: number }[] = [];
  for (const x of Array.isArray(v) ? v.slice(0, 40) : []) {
    const room = typeof x?.room === "string" ? x.room.trim().replace(/\s+/g, " ").slice(0, 40) : "";
    const level = Number(x?.level);
    if (room && [1, 2, 3].includes(level) && !out.some((o) => o.room === room)) out.push({ room, level });
  }
  return out;
};
const num = (v: unknown, lo: number, hi: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
const when = (v: unknown) => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  // The phone's clock: accept anything within 30 days back (a phone left offline) and a day ahead of ours.
  return Number.isFinite(t) && t > Date.now() - 30 * DAY && t < Date.now() + DAY ? new Date(t).toISOString() : null;
};
const UPLOAD_ORIGIN = Deno.env.get("SITE_ORIGIN") && Deno.env.get("SITE_ORIGIN") !== "*" ? Deno.env.get("SITE_ORIGIN")! : "https://subhobose.github.io";

// Where new recordings go: the connected Google Drive first, then S3-compatible storage.
async function storageMode(): Promise<"drive" | "s3" | null> {
  const g = await googleLinked().catch(() => null);
  if (g?.folder_id) return "drive";
  return s3Ready() ? "s3" : null;
}

// Gives the videos of a visit to its owner and the admins, view only. Returns what happened.
async function shareVideo(token: string, fileId: string, bookingId: string) {
  const b = (await db.get(`bookings?select=owner_id,profiles(email)&id=eq.${bookingId}`))[0];
  const ownerEmail = b?.profiles?.email ?? null;
  let error: string | null = ownerEmail ? await drive.shareWith(token, fileId, ownerEmail) : "The owner has no email address.";
  const admins = await db.get("profiles?select=email&is_admin=eq.true");
  for (const a of admins) if (a.email && a.email !== ownerEmail) await drive.shareWith(token, fileId, a.email);
  return { shared_with: error ? null : ownerEmail, share_error: error };
}

// ---------- Phone tests for sakha applicants (phone-test.html) ----------
// A one-time link an admin makes on the Sakhas page. Body: { key, test: true, action, ... }
//   test_me   → the test's state: whether it can still record, and the storage
//   start     → { name, mime, started_at, bytes, width, height, frame_rate, device, camera } starts the upload
//   drive_state, drive_piece, sign, complete, discard: as for a visit video, with video_id the test's id
const TEST_GRACE = DAY;   // an upload started before the link ran out may finish within a day after
// ---------- Photos taken during a recording ----------
const PHOTO_MAX = 8 * 1024 * 1024;
const PHOTOS_PER_VISIT = 200, PHOTOS_PER_TEST = 40;
const clip = (v: unknown, n: number) => typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n) : "";
const CLIENT_ID = /^[\w-]{8,64}$/;
async function savePhoto(req: Request, meta: any, owner: { booking_id?: string; test_id?: string; inspector_id?: string }) {
  if (!meta || !CLIENT_ID.test(String(meta.client_id || ""))) return json({ error: "BAD_PHOTO" }, 400);
  const had = await db.one("visit_photos", "id,booking_id,test_id", { client_id: meta.client_id });
  if (had) {
    // A photo sent again after a dropped answer.
    const same = owner.booking_id ? had.booking_id === owner.booking_id : had.test_id === owner.test_id;
    if (!same) return json({ error: "BAD_PHOTO" }, 400);
    if (typeof meta.note === "string") await db.update("visit_photos", { id: had.id }, { note: clip(meta.note, 300) || null });
    return json({ ok: true, id: had.id, already: true });
  }
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (!bytes.length || bytes.length > PHOTO_MAX) return json({ error: "BAD_SIZE" }, 413);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return json({ error: "BAD_TYPE" }, 400);   // JPEG only
  const col = owner.booking_id ? "booking_id" : "test_id";
  const ownerId = (owner.booking_id ?? owner.test_id)!;
  const count = await db.get(`visit_photos?select=id&${col}=eq.${ownerId}&limit=${PHOTOS_PER_VISIT}`);
  if (count.length >= (owner.booking_id ? PHOTOS_PER_VISIT : PHOTOS_PER_TEST)) return json({ error: "TOO_MANY" }, 409);   // not 429: the phone sets these aside instead of retrying
  const path = `${owner.booking_id ? "visits/" + owner.booking_id : "tests/" + owner.test_id}/${meta.client_id}.jpg`;
  if (!(await storagePut("visit-photos", path, bytes, "image/jpeg"))) return json({ error: "STORAGE_REFUSED" }, 502);
  const row = await db.insert("visit_photos", {
    ...owner, client_id: meta.client_id, rec_key: clip(meta.rec_key, 64) || null,
    kind: meta.kind === "meter" ? "meter" : "photo", room: clip(meta.room, 40) || "Other",
    at_s: num(meta.at_s, 0, 86400) === null ? null : Math.round(meta.at_s), taken_at: when(meta.taken_at),
    path, bytes: bytes.length, width: num(meta.width, 1, 20000), height: num(meta.height, 1, 20000), note: clip(meta.note, 300) || null,
  });
  return json({ ok: true, id: row?.id ?? null });
}
async function photoOf(clientId: unknown, owner: { booking_id?: string; test_id?: string }) {
  if (!CLIENT_ID.test(String(clientId || ""))) return null;
  const p = await db.one("visit_photos", "id,booking_id,test_id,path", { client_id: String(clientId) });
  if (!p) return null;
  return (owner.booking_id ? p.booking_id === owner.booking_id : p.test_id === owner.test_id) ? p : null;
}
async function notePhoto(body: any, owner: { booking_id?: string; test_id?: string }) {
  const p = await photoOf(body.client_id, owner);
  if (!p) return json({ error: "NO_PHOTO" }, 404);
  await db.update("visit_photos", { id: p.id }, { note: clip(body.note, 300) || null });
  return json({ ok: true });
}
async function removePhoto(body: any, owner: { booking_id?: string; test_id?: string }) {
  const p = await photoOf(body.client_id, owner);
  if (!p) return json({ ok: true, gone: true });
  await storageRemove("visit-photos", [p.path]);
  await db.del("visit_photos", { id: p.id });
  return json({ ok: true });
}
// Rooms the sakha tapped while recording: [{ r: "Kitchen", s: 95 }, ...]
const roomMarks = (v: unknown) => Array.isArray(v)
  ? v.slice(0, 100).map((m: any) => ({ r: clip(m?.r, 40), s: num(m?.s, 0, 86400) === null ? null : Math.round(m.s) })).filter((m) => m.r && m.s !== null)
  : null;

async function cameraTest(req: Request, body: any, key: string) {
  const t = await db.one("camera_tests", "*", { key_hash: await sha256hex(key) });
  if (!t) return json({ error: "BAD_LINK" }, 401);
  const expired = Date.parse(t.expires_at) < Date.now();
  const short = (v: unknown, n: number) => typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null;
  const mine = (id: unknown) => id === t.id;
  switch (body.action) {
    case "photo":
    case "photo_note":
    case "photo_remove": {
      if (Date.parse(t.expires_at) + TEST_GRACE < Date.now()) return json({ error: "EXPIRED" }, 410);
      if (body.action === "photo") return await savePhoto(req, body.meta, { test_id: t.id });
      return body.action === "photo_note" ? await notePhoto(body, { test_id: t.id }) : await removePhoto(body, { test_id: t.id });
    }
    case "test_me": {
      if (!t.opened_at) await db.update("camera_tests", { id: t.id }, { opened_at: new Date().toISOString() });
      const mode = await storageMode();
      return json({
        name: t.name, status: t.status, expires_at: t.expires_at, storage_ready: !!mode, part_size: PART,
        can_record: t.status === "waiting" && !expired, expired: expired && t.status !== "ready",
      });
    }
    case "start": {
      if (t.status === "ready") return json({ error: "DONE" }, 409);
      if (expired) return json({ error: "EXPIRED" }, 410);
      const mode = await storageMode();
      if (!mode) return json({ error: "NO_STORAGE" }, 503);
      const mime = String(body.mime || "").split(";")[0].trim().toLowerCase();
      if (!MIMES[mime]) return json({ error: "BAD_TYPE" }, 400);
      const started = when(body.started_at);
      if (!started) return json({ error: "BAD_TIME" }, 400);
      // The applicant types their own name on the page before recording.
      const name = short(body.name, 80);
      if (!name || name.length < 2) return json({ error: "NO_NAME" }, 400);
      // A fresh start replaces an upload that never finished.
      const old = await db.one("camera_test_uploads", "session_url,upload_id", { test_id: t.id });
      if (old?.session_url) await fetch(old.session_url, { method: "DELETE" }).then((r) => r.body?.cancel()).catch(() => {});
      else if (old?.upload_id && t.object_key) await multipart.abort(t.object_key, old.upload_id).catch(() => {});
      await db.del("camera_test_uploads", { test_id: t.id });
      const objectKey = `phone-tests/${started.slice(0, 10)}-${t.id}.${MIMES[mime]}`;
      const info = {
        status: "uploading", name, mime, started_at: started, completed_at: null, drive_file_id: null,
        width: num(body.width, 1, 10000), height: num(body.height, 1, 10000), frame_rate: num(body.frame_rate, 0, 1000),
        device: short(body.device, 120), camera: short(body.camera, 120),
      };
      if (mode === "drive") {
        const bytes = num(body.bytes, 1, 1e11);
        if (!bytes) return json({ error: "NO_SIZE" }, 400);
        const g = (await googleAccess())!;
        const label = (name.replace(/[^\p{L}\p{N} .-]/gu, "").slice(0, 40) + " phone test").trim();
        const session = await drive.startUpload(g.token, {
          name: `${label} ${started.slice(0, 16).replace("T", " ")} UTC.${MIMES[mime]}`, folder: g.row.folder_id, mime, bytes, origin: UPLOAD_ORIGIN,
        });
        await db.update("camera_tests", { id: t.id }, { ...info, storage: "drive", object_key: "drive/" + objectKey, bytes });
        await db.insert("camera_test_uploads", { test_id: t.id, session_url: session, total_bytes: bytes });
        return json({ video_id: t.id, mode: "drive", upload_url: session, part_size: PART });
      }
      const uploadId = await multipart.create(objectKey, mime);
      await db.update("camera_tests", { id: t.id }, { ...info, storage: "s3", object_key: objectKey, bytes: null });
      await db.insert("camera_test_uploads", { test_id: t.id, upload_id: uploadId });
      return json({ video_id: t.id, mode: "s3", part_size: PART });
    }
    case "drive_state":
    case "drive_piece": {
      const up = await db.one("camera_test_uploads", "session_url,total_bytes", { test_id: t.id });
      if (!mine(body.video_id) || t.status !== "uploading" || t.storage !== "drive" || !up?.session_url) return json({ error: "NO_UPLOAD" }, 404);
      if (Date.parse(t.expires_at) + TEST_GRACE < Date.now()) return json({ error: "EXPIRED" }, 410);
      let st;
      if (body.action === "drive_piece") {
        const piece = new Uint8Array(await req.arrayBuffer());
        const offset = Number(body.offset);
        if (!piece.length || piece.length > PART || !Number.isInteger(offset) || offset < 0 || offset + piece.length > up.total_bytes)
          return json({ error: "BAD_PIECE" }, 400);
        st = await drive.putPiece(up.session_url, piece, offset, up.total_bytes);
      } else st = await drive.uploadState(up.session_url, up.total_bytes);
      if (st.gone) return json({ error: "NO_UPLOAD" }, 404);
      return json({ offset: st.done ? up.total_bytes : st.offset, done: st.done, total: up.total_bytes });
    }
    case "sign": {
      const up = await db.one("camera_test_uploads", "upload_id", { test_id: t.id });
      if (!mine(body.video_id) || t.status !== "uploading" || t.storage !== "s3" || !up?.upload_id) return json({ error: "NO_UPLOAD" }, 404);
      const parts = Array.isArray(body.parts) ? body.parts.filter((n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_PARTS).slice(0, 20) : [];
      if (!parts.length) return json({ error: "NO_PARTS" }, 400);
      const urls: Record<number, string> = {};
      for (const n of parts) urls[n] = await multipart.partUrl(t.object_key, up.upload_id, n);
      return json({ urls });
    }
    case "complete": {
      if (!mine(body.video_id)) return json({ error: "NO_UPLOAD" }, 404);
      if (t.status === "ready") return json({ ok: true, already: true });
      if (t.status !== "uploading") return json({ error: "NO_UPLOAD" }, 404);
      const finish = { completed_at: new Date().toISOString(), status: "ready", duration_s: num(body.duration_s, 0, 86400) === null ? null : Math.round(body.duration_s), room_marks: roomMarks(body.rooms) };
      if (t.storage === "drive") {
        const up = await db.one("camera_test_uploads", "session_url,total_bytes", { test_id: t.id });
        if (!up?.session_url) return json({ error: "NO_UPLOAD" }, 404);
        const st = await drive.uploadState(up.session_url, up.total_bytes);
        if (st.gone) return json({ error: "NO_UPLOAD" }, 404);
        if (!st.done) return json({ error: "NOT_FINISHED", offset: st.offset }, 409);
        const g = (await googleAccess())!;
        const f = await drive.file(g.token, st.file.id);
        if (Number(f.size) !== Number(up.total_bytes)) return json({ error: "STORAGE_REFUSED", code: "SIZE" }, 502);
        const admins = await db.get("profiles?select=email&is_admin=eq.true");
        for (const a of admins) if (a.email) await drive.shareWith(g.token, f.id, a.email);
        await db.update("camera_tests", { id: t.id }, { ...finish, drive_file_id: f.id, bytes: Number(f.size) });
        await db.del("camera_test_uploads", { test_id: t.id });
        return json({ ok: true });
      }
      const up = await db.one("camera_test_uploads", "upload_id", { test_id: t.id });
      const parts = Array.isArray(body.parts) ? body.parts : [];
      const clean = parts
        .filter((p: any) => p && Number.isInteger(p.n) && p.n >= 1 && p.n <= MAX_PARTS && typeof p.etag === "string" && /^"?[\w-]{1,100}"?$/.test(p.etag))
        .map((p: any) => ({ n: p.n, etag: p.etag }));
      if (!up?.upload_id || !clean.length || clean.length !== parts.length) return json({ error: "NO_PARTS" }, 400);
      const done = await multipart.complete(t.object_key, up.upload_id, clean);
      if (!done.ok && !(await multipart.head(t.object_key))) return json({ error: "STORAGE_REFUSED", code: done.code }, 502);
      const size = await multipart.head(t.object_key);
      await db.update("camera_tests", { id: t.id }, { ...finish, bytes: size ?? num(body.bytes, 0, 1e11) });
      await db.del("camera_test_uploads", { test_id: t.id });
      return json({ ok: true });
    }
    case "discard": {
      if (!mine(body.video_id) || t.status !== "uploading") return json({ ok: true });
      const up = await db.one("camera_test_uploads", "session_url,upload_id", { test_id: t.id });
      if (up?.session_url) await fetch(up.session_url, { method: "DELETE" }).then((r) => r.body?.cancel()).catch(() => {});
      else if (up?.upload_id) await multipart.abort(t.object_key, up.upload_id).catch(() => {});
      await db.del("camera_test_uploads", { test_id: t.id });
      await db.update("camera_tests", { id: t.id }, { status: "waiting" });
      return json({ ok: true });
    }
  }
  return json({ error: "Unknown action" }, 400);
}

// The one shared test link (phone-test.html#s=...). Body: { key, test: true, shared: true, action }
//   shared_me  → whether the link works and storage is ready
//   shared_new → { name } makes this person's own test and returns its key; the page then goes on as above
const SHARED_PER_DAY = 100;   // new tests a day through the shared link, so a leaked link can't fill the storage
async function sharedTest(body: any, key: string) {
  const s = await db.one("camera_test_share", "key", { key });
  if (!s) return json({ error: "BAD_LINK" }, 401);
  if (body.action === "shared_me") return json({ ok: true, storage_ready: !!(await storageMode()) });
  if (body.action === "shared_new") {
    const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ").slice(0, 80) : "";
    if (name.length < 2) return json({ error: "NO_NAME" }, 400);
    const since = new Date(Date.now() - DAY).toISOString();
    const recent = await db.get(`camera_tests?select=id&via_shared=eq.true&created_at=gte.${encodeURIComponent(since)}&limit=${SHARED_PER_DAY}`);
    if (recent.length >= SHARED_PER_DAY) return json({ error: "BUSY" }, 429);
    const own = randomKey();
    await db.insert("camera_tests", { key_hash: await sha256hex(own), name, via_shared: true, opened_at: new Date().toISOString() });
    return json({ key: own });
  }
  return json({ error: "Unknown action" }, 400);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  // A piece of video sent through here comes as raw bytes, with what we need in its headers.
  const ctype = req.headers.get("content-type") ?? "";
  const raw = ctype.startsWith("application/octet-stream");
  let photoMeta: any = null;
  if (ctype.startsWith("image/jpeg")) { try { photoMeta = JSON.parse(decodeURIComponent(req.headers.get("x-mb-photo") ?? "")); } catch { photoMeta = {}; } }
  const body = photoMeta ? { key: req.headers.get("x-mb-key"), action: "photo", meta: photoMeta, test: photoMeta.test === true }
    : raw
    ? { key: req.headers.get("x-mb-key"), action: "drive_piece", video_id: req.headers.get("x-mb-video"), offset: Number(req.headers.get("x-mb-offset")),
        test: req.headers.get("x-mb-test") === "1" }
    : await req.json().catch(() => ({}));
  const key = typeof body.key === "string" ? body.key : "";
  if (key.length < 30 || key.length > 100) return json({ error: "BAD_LINK" }, 401);
  if (body.test === true && body.shared === true) return await sharedTest(body, key);
  if (body.test === true) return await cameraTest(req, body, key);

  const link = await db.one("inspector_links", "inspector_id", { key_hash: await sha256hex(key) });
  if (!link) return json({ error: "BAD_LINK" }, 401);
  const me = await db.one("inspectors", "id,name,photo_path,active", { id: link.inspector_id });
  if (!me || !me.active) return json({ error: "BAD_LINK" }, 401);

  // A visit this inspector may record: assigned to them, set up, and not finished.
  const visit = async (id: unknown) => {
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) return null;
    const b = await db.one("bookings", "id,status,inspector_id,door_verified_at", { id });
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
        "bookings?select=id,ref,status,visit_date,time_slot,visit_at,live_link,door_verified_at,door_code_tries,door_code_locked_at,key_holder_kind,key_contact_name,key_contact_phone,notes,focus," +
        "properties(label,kind,flat_no,building,address,locality,pincode,city,district,floor_no,floors,bedrooms,living_rooms,kitchens,bathrooms,has_terrace,has_garden,occupancy)," +
        "visit_videos(id,status,bytes,duration_s,started_at,completed_at)" +
        `&inspector_id=eq.${me.id}&status=in.(scheduled,visited)&visit_date=gte.${from}&visit_date=lte.${to}&order=visit_date.asc,visit_at.asc`);
      const photo = me.photo_path ? await storageLink("inspector-photos", me.photo_path, 86400) : null;
      const mode = await storageMode();
      const contact = await db.one("inspector_contacts", "telegram_chat_id", { inspector_id: me.id });
      return json({
        inspector: { name: me.name, photo }, storage_ready: !!mode, storage: mode, part_size: PART,
        telegram: { ready: telegramReady() && !!(await getConfig("telegram_bot")), linked: !!contact?.telegram_chat_id },
        visits: rows.map((b: any) => ({ ...b, videos: (b.visit_videos || []).filter((v: any) => v.status !== "discarded"), visit_videos: undefined })),
      });
    }

    case "verify": {
      if (typeof body.booking_id !== "string" || !/^[0-9a-f-]{36}$/.test(body.booking_id)) return json({ error: "NOT_YOUR_VISIT" }, 403);
      const code = String(body.code ?? "").replace(/\D/g, "");
      if (code.length !== 8) return json({ error: "BAD_CODE", message: "The code has 8 digits." }, 400);
      const r = String(await db.rpc("door_code_check", { p_booking: body.booking_id, p_inspector: me.id, p_code: code }));
      if (r === "ok" || r === "already") return json({ ok: true, verified_at: (await db.one("bookings", "door_verified_at", { id: body.booking_id }))?.door_verified_at });
      if (r === "locked") return json({ error: "LOCKED" }, 423);
      if (r.startsWith("wrong:")) return json({ error: "WRONG_CODE", tries_left: Number(r.slice(6)) }, 400);
      return json({ error: "NOT_YOUR_VISIT" }, 403);
    }

    case "start": {
      const mode = await storageMode();
      if (!mode) return json({ error: "NO_STORAGE" }, 503);
      const b = await visit(body.booking_id);
      if (!b) return json({ error: "NOT_YOUR_VISIT" }, 403);
      if (!b.door_verified_at) return json({ error: "NOT_VERIFIED" }, 403);
      const mime = String(body.mime || "").split(";")[0].trim().toLowerCase();
      if (!MIMES[mime]) return json({ error: "BAD_TYPE" }, 400);
      const started = when(body.started_at);
      if (!started) return json({ error: "BAD_TIME" }, 400);
      const id = crypto.randomUUID();
      const objectKey = `visits/${b.id}/${started.slice(0, 10)}-${id}.${MIMES[mime]}`;
      const where = {
        start_lat: num(body.lat, -90, 90), start_lng: num(body.lng, -180, 180), start_accuracy_m: num(body.accuracy, 0, 1e6),
        rec_key: clip(body.rec_key, 64) || null,
      };
      if (mode === "drive") {
        const bytes = num(body.bytes, 1, 1e11);
        if (!bytes) return json({ error: "NO_SIZE" }, 400);
        const g = (await googleAccess())!;
        const ref = (await db.one("bookings", "ref", { id: b.id }))?.ref ?? b.id;
        const session = await drive.startUpload(g.token, {
          name: `${ref} ${started.slice(0, 16).replace("T", " ")} UTC.${MIMES[mime]}`, folder: g.row.folder_id, mime, bytes, origin: UPLOAD_ORIGIN,
        });
        await db.insert("visit_videos", {
          id, booking_id: b.id, inspector_id: me.id, object_key: "drive/" + objectKey, mime, storage: "drive", started_at: started, bytes, ...where,
        });
        await db.insert("drive_uploads", { video_id: id, session_url: session, total_bytes: bytes });
        return json({ video_id: id, mode: "drive", upload_url: session, part_size: PART });
      }
      const uploadId = await multipart.create(objectKey, mime);
      await db.insert("visit_videos", {
        id, booking_id: b.id, inspector_id: me.id, object_key: objectKey, mime, upload_id: uploadId, started_at: started, ...where,
      });
      return json({ video_id: id, mode: "s3", part_size: PART });
    }

    case "photo": {
      const b = await visit(body.meta?.booking_id);
      if (!b) return json({ error: "NOT_YOUR_VISIT" }, 403);
      if (!b.door_verified_at) return json({ error: "NOT_VERIFIED" }, 403);
      return await savePhoto(req, body.meta, { booking_id: b.id, inspector_id: me.id });
    }
    case "discarded": {
      const b = await visit(body.booking_id);
      if (!b) return json({ error: "NOT_YOUR_VISIT" }, 403);
      const mime = String(body.mime || "").split(";")[0].trim().toLowerCase();
      const started = when(body.started_at);
      if (!started) return json({ error: "BAD_TIME" }, 400);
      const id = crypto.randomUUID();
      await db.insert("visit_videos", {
        id, booking_id: b.id, inspector_id: me.id, object_key: "discarded/" + id, mime: MIMES[mime] ? mime : "video/mp4", status: "discarded",
        started_at: started, ended_at: new Date().toISOString(), duration_s: num(body.duration_s, 0, 86400), bytes: num(body.bytes, 0, 1e11),
        start_lat: num(body.lat, -90, 90), start_lng: num(body.lng, -180, 180), start_accuracy_m: num(body.accuracy, 0, 1e6), rec_key: clip(body.rec_key, 64) || null,
      });
      return json({ ok: true });
    }
    case "dust": {
      const b = await visit(body.booking_id);
      if (!b) return json({ error: "NOT_YOUR_VISIT" }, 403);
      if (!b.door_verified_at) return json({ error: "NOT_VERIFIED" }, 403);
      const dust = cleanDust(body.dust);
      await db.update("bookings", { id: b.id }, { sakha_dust: dust });
      return json({ ok: true, dust });
    }
    case "photo_note":
    case "photo_remove": {
      const b = await visit(body.booking_id);
      if (!b) return json({ error: "NOT_YOUR_VISIT" }, 403);
      return body.action === "photo_note" ? await notePhoto(body, { booking_id: b.id }) : await removePhoto(body, { booking_id: b.id });
    }

    case "drive_state":
    case "drive_piece": {
      const v = await video(body.video_id);
      if (!v || v.status !== "uploading" || v.storage !== "drive") return json({ error: "NO_UPLOAD" }, 404);
      const up = await db.one("drive_uploads", "session_url,total_bytes", { video_id: v.id });
      if (!up) return json({ error: "NO_UPLOAD" }, 404);
      let st;
      if (body.action === "drive_piece") {
        const piece = new Uint8Array(await req.arrayBuffer());
        const offset = Number(body.offset);
        if (!piece.length || piece.length > PART || !Number.isInteger(offset) || offset < 0 || offset + piece.length > up.total_bytes)
          return json({ error: "BAD_PIECE" }, 400);
        st = await drive.putPiece(up.session_url, piece, offset, up.total_bytes);
      } else st = await drive.uploadState(up.session_url, up.total_bytes);
      if (st.gone) return json({ error: "NO_UPLOAD" }, 404);
      return json({ offset: st.done ? up.total_bytes : st.offset, done: st.done, total: up.total_bytes });
    }

    case "sign": {
      const v = await video(body.video_id);
      if (!v || v.status !== "uploading" || v.storage === "drive") return json({ error: "NO_UPLOAD" }, 404);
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
      const finish = {
        completed_at: new Date().toISOString(), upload_id: null,
        duration_s: num(body.duration_s, 0, 86400) === null ? null : Math.round(body.duration_s),
        ended_at: when(body.ended_at),
        end_lat: num(body.lat, -90, 90), end_lng: num(body.lng, -180, 180), end_accuracy_m: num(body.accuracy, 0, 1e6),
        room_marks: roomMarks(body.rooms),
      };
      if (v.storage === "drive") {
        const up = await db.one("drive_uploads", "session_url,total_bytes", { video_id: v.id });
        if (!up) return json({ error: "NO_UPLOAD" }, 404);
        const st = await drive.uploadState(up.session_url, up.total_bytes);
        if (st.gone) return json({ error: "NO_UPLOAD" }, 404);
        if (!st.done) return json({ error: "NOT_FINISHED", offset: st.offset }, 409);
        const g = (await googleAccess())!;
        const f = await drive.file(g.token, st.file.id);
        if (Number(f.size) !== Number(up.total_bytes)) {
          console.error("drive size mismatch", f.size, up.total_bytes);
          return json({ error: "STORAGE_REFUSED", code: "SIZE" }, 502);
        }
        const share = await shareVideo(g.token, f.id, v.booking_id);
        await db.update("visit_videos", { id: v.id }, { ...finish, status: "ready", drive_file_id: f.id, bytes: Number(f.size), ...share });
        await db.del("drive_uploads", { video_id: v.id });
        const bd = await db.one("bookings", "id,status", { id: v.booking_id });
        if (bd && bd.status === "scheduled") await db.update("bookings", { id: bd.id }, { status: "visited" });
        return json({ ok: true });
      }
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
      await db.update("visit_videos", { id: v.id }, { ...finish, status: "ready", bytes: size ?? num(body.bytes, 0, 1e11) });
      const b = await db.one("bookings", "id,status", { id: v.booking_id });
      if (b && b.status === "scheduled") await db.update("bookings", { id: b.id }, { status: "visited" });
      return json({ ok: true });
    }

    case "discard": {
      const v = await video(body.video_id);
      if (!v || v.status !== "uploading") return json({ ok: true });
      if (v.storage === "drive") {
        const up = await db.one("drive_uploads", "session_url", { video_id: v.id });
        if (up) await fetch(up.session_url, { method: "DELETE" }).then((r) => r.body?.cancel()).catch(() => {});
        await db.del("drive_uploads", { video_id: v.id });
      } else await multipart.abort(v.object_key, v.upload_id);
      await db.update("visit_videos", { id: v.id }, { status: "discarded", upload_id: null });
      return json({ ok: true });
    }

    case "telegram": {
      const bot = await getConfig("telegram_bot");
      if (!telegramReady() || !bot) return json({ ready: false });
      let c = await db.one("inspector_contacts", "telegram_code,telegram_chat_id", { inspector_id: me.id });
      if (!c?.telegram_code) {
        const code = randomKey(18);
        if (c) await db.update("inspector_contacts", { inspector_id: me.id }, { telegram_code: code });
        else await db.insert("inspector_contacts", { inspector_id: me.id, telegram_code: code });
        c = { telegram_code: code, telegram_chat_id: c?.telegram_chat_id ?? null };
      }
      return json({ ready: true, linked: !!c.telegram_chat_id, url: `https://t.me/${bot}?start=${c.telegram_code}` });
    }
  }
  return json({ error: "Unknown action" }, 400);
});
