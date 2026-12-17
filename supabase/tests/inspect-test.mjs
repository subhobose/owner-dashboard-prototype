// Drives the inspector's phone page (inspect.html) in jsdom against the local stack, with a fake
// camera, recorder and location, a fake IndexedDB, and uploads to local S3-compatible storage.
// Run after backend-test.mjs (it uses the inspector and the place that test makes):
//   ANON=<anon key> SERVICE=<service key> node inspect-test.mjs
import { JSDOM, ResourceLoader, VirtualConsole } from "jsdom";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const ANON = process.env.ANON, SERVICE = process.env.SERVICE;
const admin = createClient("http://127.0.0.1:54321", SERVICE, { auth: { persistSession: false } });
const ok = (c, m) => console.log((c ? "PASS " : "FAIL ") + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { for (let i = 0; i < ms / 100; i++) { try { const v = await fn(); if (v) return v; } catch { /* keep waiting */ } await sleep(100); } return null; };

// A visit for tomorrow, assigned to the inspector, and a fresh phone link
const ins = (await admin.from("inspectors").select("id").eq("name", "R. Das").order("created_at").limit(1).single()).data;
const place = (await admin.from("properties").select("id, owner_id").eq("label", "Flat 2C").single()).data;
const tomorrow = new Date(Date.now() + 29.5 * 3600e3).toISOString().slice(0, 10);
const bk = (await admin.from("bookings").insert({ ref: "MB-INSPUI", owner_id: place.owner_id, property_id: place.id, service_id: "inspection",
  visit_date: tomorrow, time_slot: "12 – 3 pm", amount_paise: 149900, status: "scheduled", inspector_id: ins.id,
  key_holder_kind: "Neighbour", key_contact_name: "Bikash", key_contact_phone: "+91 98300 00000", live_link: "https://meet.google.com/abc-defg-hij" }).select().single()).data;
await admin.from("properties").update({ flat_no: "Flat 2C", building: "Green Park Apartments", address: "12 Lake Road", locality: "Salt Lake", pincode: "700091" }).eq("id", place.id);
const KEY = crypto.randomBytes(32).toString("base64url");
await admin.from("inspector_links").upsert({ inspector_id: ins.id, key_hash: crypto.createHash("sha256").update(KEY).digest("hex") });

class Loader extends ResourceLoader {
  fetch(url, opts) {
    if (url.includes("assets/config.js")) return Promise.resolve(Buffer.from(
      `window.MB_CONFIG={mode:"test",supabaseUrl:"http://127.0.0.1:54321",supabaseAnonKey:${JSON.stringify(ANON)}}`));
    if (url.includes("fonts.googleapis")) return Promise.resolve(Buffer.from(""));
    return super.fetch(url, opts);
  }
}

const CHUNK = 3 * 1024 * 1024;
const puts = [];            // every part PUT: part number
let holdPart = 0;           // a part number whose PUT never answers, to cut an upload halfway
const net = { hideRange: false, blockGoogle: false, direct: 0, proxied: 0 };  // how the phone sees Google

async function open(hash, page = "inspect.html") {
  const vc = new VirtualConsole();
  const errors = [];
  vc.on("jsdomError", (e) => { if (!/Not implemented|Could not load/.test(e.message)) errors.push(e.message); });
  const dom = await JSDOM.fromURL("http://127.0.0.1:8000/" + page + hash, {
    runScripts: "dangerously", resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.indexedDB = indexedDB; w.IDBKeyRange = IDBKeyRange; w.Blob = Blob;
      w.fetch = (...a) => fetch(...a); w.scrollTo = () => {};
      w.HTMLMediaElement.prototype.play = () => Promise.resolve();
      const track = { stop() {}, addEventListener() {}, label: "camera2 0, facing back", getSettings: () => ({ width: 1920, height: 1080, frameRate: 30 }) };
      Object.defineProperty(w.navigator, "mediaDevices", { value: { getUserMedia: async () => ({ getTracks: () => [track], getVideoTracks: () => [track] }) } });
      Object.defineProperty(w.navigator, "geolocation", { value: { getCurrentPosition: (ok) => setTimeout(() => ok({ coords: { latitude: 22.6, longitude: 88.4, accuracy: 10 } }), 20) } });
      Object.defineProperty(w.navigator, "storage", { value: { persist: async () => true, estimate: async () => ({ quota: 5e10, usage: 0 }) } });
      w.MediaRecorder = class {
        static isTypeSupported(x) { return x === "video/mp4"; }
        constructor(_s, o) { this.mimeType = o?.mimeType ?? ""; this.n = 0; }
        start() { this.h = setInterval(() => this.ondataavailable?.({ data: new Blob([Buffer.alloc(CHUNK, ++this.n)]) }), 40); }
        stop() { clearInterval(this.h); this.ondataavailable?.({ data: new Blob([Buffer.alloc(1234, 9)]) }); setTimeout(() => this.onstop?.(), 10); }
      };
      // Parts go to storage with Node's own fetch; the test counts them and can hold one back.
      w.XMLHttpRequest = class {
        constructor() { this.upload = {}; this.status = 0; this.h = {}; this.rq = {}; }
        open(m, u) { this.m = m; this.u = u; }
        setRequestHeader(k, v) { this.rq[k] = v; }
        getResponseHeader(n) { const k = n.toLowerCase(); return k === "range" && net.hideRange ? null : this.h[k] ?? null; }
        async send(body) {
          const u = new URL(this.u);
          const n = Number(u.searchParams.get("partNumber"));
          if (n) puts.push(n);
          if (n && n === holdPart) return;
          if (u.pathname.startsWith("/session/")) { net.direct++; if (net.blockGoogle) return setTimeout(() => this.onerror?.(), 5); }
          if (u.pathname.endsWith("/inspector-api")) net.proxied++;
          try {
            const r = await fetch(this.u, { method: this.m, headers: this.rq, body: Buffer.from(await body.arrayBuffer()) });
            this.status = r.status; r.headers.forEach((v, k) => (this.h[k] = v)); this.responseText = await r.text();
            this.upload.onprogress?.({ loaded: body.size }); this.onload?.();
          } catch { this.onerror?.(); }
        }
      };
    },
  });
  const w = dom.window;
  return { w, d: w.document, errors, text: () => w.document.body.textContent, close: () => w.close() };
}

// 1. The visit list, in Bengali
await admin.from("pricing_settings").update({ help_phone: "+91 98300 12345" }).eq("id", 1);
let p = await open("#k=" + KEY);
ok(await until(() => p.text().includes("R. Das") && p.d.querySelector(`[data-visit="${bk.id}"]`)), "inspector opens their link and sees their visit");
ok(p.text().includes("mamaBARI sakha (property inspector)"), "their page calls them a mamaBARI sakha (property inspector)");
ok(p.w.location.hash === "", "the key is taken out of the address bar");
ok(p.d.documentElement.lang === "en" && p.text().includes("Your visits") && p.text().includes("Tomorrow") && p.d.getElementById("lang").textContent === "বাংলা", "the page opens in English, with tomorrow's visit marked");
p.d.querySelector(`[data-visit="${bk.id}"]`).click();
ok(p.d.getElementById("door-code") && !p.text().includes(bk.visit_code) && !p.text().includes(bk.visit_code.replace(" ", "")), "the visit page asks for the owner's code and never shows it");
ok(p.d.querySelector(`[data-record="${bk.id}"]`).disabled && p.text().includes("Recording unlocks with the code"), "Record is locked until the code is typed");
ok(p.d.querySelector('.key-call[href^="tel:+919830000000"]')?.textContent.includes("Call Bikash") && p.d.querySelector('a[href^="https://www.google.com/maps/search/"]'), "the key holder's call is a link beside their name, with the map");
ok(p.d.querySelectorAll(".steps li").length === 9 && p.d.querySelector(".steps li").textContent.includes("join the call"), "the picture checklist starts with the call at the door");
ok(p.d.querySelectorAll(".steps li")[2].textContent.includes("daylight") && p.d.querySelector(".steps").textContent.includes("hold still 3 seconds") && p.d.querySelector(".steps").textContent.includes("meter reading") && p.d.querySelector(".tip").textContent.includes("Stay inside"), "the checklist says daylight with lights on, hold still on each wall, the meter reading, and stay inside");
{
  const map = decodeURIComponent(p.d.querySelector('a[href^="https://www.google.com/maps/search/"]').getAttribute("href").split("query=")[1]);
  ok(map === "Green Park Apartments, 12 Lake Road, Salt Lake, Kolkata, 700091", "the map searches the building, street, area and pin, without the flat number: " + map);
  ok(p.text().includes("Flat 2C, Green Park Apartments, 12 Lake Road, Salt Lake, Kolkata 700091"), "the full address with the flat number is shown as text");
}
const jm = p.d.getElementById("join-meeting"), ch = p.d.getElementById("call-help");
ok(jm?.getAttribute("href") === "https://meet.google.com/abc-defg-hij" && jm.textContent.includes("Join meeting") && p.text().includes("Show the owner your face and your ID card"),
  "Join meeting is its own button and opens the visit's Meet link, with what to do on it");
ok(ch?.getAttribute("href") === "tel:+919830012345" && ch.textContent.includes("Call for help") && ch !== jm, "Call for help is a separate button that rings the office's help number");
p.d.getElementById("lang").click();
ok(p.text().includes("কোড মেলালে রেকর্ডিং চালু হবে") && p.text().includes("মালিকের দেওয়া কোড") && p.text().includes("মিটিংয়ে যোগ দিন") && p.text().includes("সাহায্যের জন্য ফোন করুন"), "Bengali at one tap");
p.d.getElementById("lang").click();

// 2. The owner reads the code on the call; a wrong one is refused, the right one unlocks Record
p.d.getElementById("door-code").value = "0000 0001";
p.d.querySelector("#code-form button").click();
ok(await until(() => p.text().includes("4 tries left") || /4/.test(p.d.getElementById("code-msg")?.textContent || "")), "a wrong code says how many tries are left: " + p.d.getElementById("code-msg")?.textContent);
p.d.getElementById("door-code").value = bk.visit_code;
p.d.querySelector("#code-form button").click();
ok(await until(() => p.text().includes("Checked in at the door") && !p.d.querySelector(`[data-record="${bk.id}"]`).disabled), "the right code checks them in and unlocks Record");

// 3. Record, stop, and it uploads by itself
p.d.querySelector(`[data-record="${bk.id}"]`).click();
ok(await until(() => p.d.querySelector(".cam #stop")), "the camera opens full screen with a big stop button");
ok(!p.d.querySelector(".cam .cd") && !p.text().includes(bk.visit_code), "the code isn't shown while recording");
await sleep(300);
p.d.getElementById("stop").click();
ok(!!p.d.getElementById("really"), "stopping asks to confirm");
p.d.getElementById("really").click();
ok(await until(() => p.text().includes("Video saved on the phone")), "the video is saved on the phone");
p.d.querySelector('[data-act="close-home"]').click();
const row = await until(async () => (await admin.from("visit_videos").select("*").eq("booking_id", bk.id).eq("status", "ready").maybeSingle()).data, 30000);
ok(row && row.mime === "video/mp4" && row.start_lat === 22.6 && row.end_lng === 88.4 && row.duration_s >= 0, "it uploads by itself, with type, location and times");
const file = row && (await admin.storage.from("visit-videos").download(row.object_key)).data;
ok(file && file.size === Number(row.bytes) && file.size > 8 * 1024 * 1024 && file.size % CHUNK === 1234, "the whole recording reached storage, in more than one part (" + file?.size + " bytes)");
ok(await until(() => p.text().includes("eached the office")), "the page says it reached the office");
const left = await new Promise((res) => { const r = indexedDB.open("mamabari-inspect"); r.onsuccess = () => { const c = r.result.transaction("chunks").objectStore("chunks").count(); c.onsuccess = () => res(c.result); }; });
ok(left === 0, "the phone's copy is cleared once it's safely sent");
ok((await admin.from("bookings").select("status").eq("id", bk.id).single()).data.status === "visited", "the visit is marked visited");

// 3. Cut off halfway, then picked up again on the next open
puts.length = 0; holdPart = 2;
(await until(() => p.d.querySelector(`[data-visit="${bk.id}"]`))).click();
await until(() => p.d.querySelector(`[data-record="${bk.id}"]`));
p.d.querySelector(`[data-record="${bk.id}"]`).click();
await until(() => p.d.getElementById("stop"));
await sleep(300);
p.d.getElementById("stop").click(); p.d.getElementById("really").click();
ok(await until(() => puts.includes(2)), "the second recording starts uploading");
const half = (await admin.from("visit_videos").select("id, status").eq("booking_id", bk.id).eq("status", "uploading").single()).data;
p.close();
puts.length = 0; holdPart = 0;
p = await open("#k=" + KEY);
const done2 = await until(async () => (await admin.from("visit_videos").select("status").eq("id", half.id).single()).data.status === "ready", 30000);
ok(done2 && !puts.includes(1) && puts.includes(2), "reopening the page finishes the same upload without re-sending part 1 " + JSON.stringify(puts));
ok((await admin.from("visit_videos").select("id").eq("booking_id", bk.id)).data.length === 2, "no duplicate recording was made");

// 4. A link that no longer works
const bad = await open("#k=" + "x".repeat(43));
ok(await until(() => bad.text().includes("This link doesn't work any more")), "a wrong or replaced link says to ask the office for a new one");

// 5. With Google Drive connected: pieces go straight to Google, or through the server when the
//    phone can't reach Google; and the Telegram button for visit alerts.
const M = "http://127.0.0.1:9998";
await admin.from("google_link").upsert({ id: 1, email: "store@example.test", refresh_token: "rt1", folder_id: "folder1",
  scopes: "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.send", connected_at: new Date().toISOString() });
await admin.from("app_config").upsert({ key: "telegram_bot", value: "mamabari_test_bot" });
await admin.from("inspector_contacts").delete().eq("inspector_id", ins.id);
await fetch(M + "/_reset");
const bk2 = (await admin.from("bookings").insert({ ref: "MB-INSPDR", owner_id: place.owner_id, property_id: place.id, service_id: "inspection",
  visit_date: tomorrow, time_slot: "12 – 3 pm", amount_paise: 149900, status: "scheduled", inspector_id: ins.id,
  door_verified_at: new Date().toISOString(), door_verified_by: ins.id, door_verified_how: "admin" }).select().single()).data;
const recordOn = async (pg, id) => {
  (await until(() => pg.d.querySelector(`[data-visit="${id}"]`))).click();
  await until(() => pg.d.querySelector(`[data-record="${id}"]`));
  pg.d.querySelector(`[data-record="${id}"]`).click();
  await until(() => pg.d.getElementById("stop")); await sleep(300);
  pg.d.getElementById("stop").click(); pg.d.getElementById("really").click();
  await until(() => pg.d.querySelector('[data-act="close-home"]')); pg.d.querySelector('[data-act="close-home"]').click();
};
p.close();
p = await open("#k=" + KEY);
const tgBtn = await until(() => p.d.querySelector('[data-act="telegram"]'));
ok(tgBtn && p.text().includes("Get visit alerts on Telegram"), "the inspector sees a button for visit alerts on Telegram");
const code = await (async () => { const r = await fetch("http://127.0.0.1:54321/functions/v1/inspector-api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: KEY, action: "telegram" }) }); return r.json(); })();
ok(/^https:\/\/t\.me\/mamabari_test_bot\?start=[\w-]+$/.test(code.url || ""), "the button opens the bot with the inspector's own start code");
net.hideRange = true; net.direct = 0; net.proxied = 0;
await recordOn(p, bk2.id);
const dv = await until(async () => (await admin.from("visit_videos").select("*").eq("booking_id", bk2.id).eq("status", "ready").maybeSingle()).data, 30000);
const lg = await (await fetch(M + "/_log")).json();
const pieces = lg.filter((x) => x.t === "piece");
ok(dv && dv.storage === "drive" && dv.drive_file_id && Number(dv.bytes) > 8 * 1024 * 1024, "with Drive connected, the video lands in Drive (" + dv?.bytes + " bytes)");
ok(pieces.length >= 2 && pieces.every((x) => x.via === "browser") && net.proxied === 0, "pieces go straight from the phone to Google, even when the phone can't read Google's progress header");
ok(lg.some((x) => x.t === "share" && x.notify === "false"), "the finished video is shared with the owner, with no email from Google");
ok(await until(() => p.text().includes("eached the office")), "the page says it reached the office");

await fetch(M + "/_reset");
net.blockGoogle = true; net.direct = 0; net.proxied = 0;
await admin.from("bookings").update({ status: "scheduled" }).eq("id", bk2.id);
await recordOn(p, bk2.id);
const dv2 = await until(async () => (await admin.from("visit_videos").select("*").eq("booking_id", bk2.id).eq("status", "ready")).data?.length === 2, 60000);
const lg2 = await (await fetch(M + "/_log")).json();
ok(dv2 && net.proxied >= 2 && lg2.filter((x) => x.t === "piece").every((x) => x.via === "server"), "when the phone can't reach Google, the pieces go through the server instead (" + net.proxied + " pieces)");
net.blockGoogle = false; net.hideRange = false;
await admin.from("google_link").delete().eq("id", 1);
await admin.from("bookings").delete().eq("id", bk2.id);

// 6. The phone camera test for applicants: a one-time link, their own name, the live camera only.
const API = "http://127.0.0.1:54321/functions/v1/inspector-api";
const tkey = () => crypto.randomBytes(32).toString("base64url");
const hash = (k) => crypto.createHash("sha256").update(k).digest("hex");
const TK = tkey();
const tRow = (await admin.from("camera_tests").insert({ key_hash: hash(TK) }).select().single()).data;
let pt = await open("#t=" + TK, "phone-test.html");
ok(await until(() => pt.text().includes("Phone camera test") && pt.d.getElementById("who")), "the test link opens the phone test page with a name box");
ok(pt.w.location.hash === "", "the test key is taken out of the address bar");
ok(!pt.d.querySelector('input[type="file"]') && pt.text().includes("You can't send a saved video"), "there's no way to pick a saved file, and the page says so");
ok((await admin.from("camera_tests").select("opened_at").eq("id", tRow.id).single()).data.opened_at, "admin can see the link was opened");
{
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: TK, test: true, action: "start", mime: "video/mp4", started_at: new Date().toISOString(), bytes: 100 }) });
  ok(r.status === 400 && (await r.json()).error === "NO_NAME", "the server refuses a test video with no name");
}
pt.d.querySelector('[data-act="record"]').click();
ok(await until(() => pt.text().includes("Type your full name first")) && !pt.d.querySelector(".cam"), "recording needs their name first");
pt.d.getElementById("who").value = "Anil Kumar Pal";
pt.d.querySelector('[data-act="record"]').click();
ok(await until(() => pt.d.querySelector(".cam #stop")) && pt.text().includes("/ 5:00"), "the live camera opens with a 5-minute target");
await sleep(300);
pt.d.getElementById("stop").click();
ok(await until(() => pt.text().includes("of the 5 minutes. Finish anyway?")), "stopping early says it's short of 5 minutes");
pt.d.getElementById("really").click();
const tDone = await until(async () => { const r = (await admin.from("camera_tests").select("*").eq("id", tRow.id).single()).data; return r.status === "ready" && r; }, 30000);
ok(tDone && tDone.name === "Anil Kumar Pal" && tDone.width === 1920 && tDone.height === 1080 && Number(tDone.frame_rate) === 30 && tDone.storage === "s3" && tDone.duration_s >= 0,
  "the video uploads with their name, the resolution and the phone");
const tFile = tDone && (await admin.storage.from("visit-videos").download(tDone.object_key)).data;
ok(tFile && tFile.size === Number(tDone.bytes) && tFile.size > 8 * 1024 * 1024, "the whole test video reached storage (" + tFile?.size + " bytes)");
ok(await until(() => pt.text().includes("Sent to mamaBARI") && pt.text().includes("1920×1080")), "the page says it was sent and shows the video size");
pt.close();
pt = await open("#t=" + TK, "phone-test.html");
ok(await until(() => pt.text().includes("This test is already done")) && !pt.d.querySelector('[data-act="record"]'), "the link can't record a second video");
{
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: TK, test: true, action: "start", name: "X Y", mime: "video/mp4", started_at: new Date().toISOString(), bytes: 100 }) });
  ok(r.status === 409, "the server refuses a second video on a used link");
  const r2 = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: TK, test: true, action: "me" }) });
  ok(r2.status === 400, "a test link can't reach a sakha's visits");
}
pt.close();
const OLD = tkey();
await admin.from("camera_tests").insert({ key_hash: hash(OLD), expires_at: new Date(Date.now() - 60000).toISOString() });
pt = await open("#t=" + OLD, "phone-test.html");
ok(await until(() => pt.text().includes("This link has run out")), "a link older than 48 hours has run out");
pt.close();
// With Drive connected, the test video lands in the storage Drive and is shared with the admins.
await admin.from("google_link").upsert({ id: 1, email: "store@example.test", refresh_token: "rt1", folder_id: "folder1",
  scopes: "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.send", connected_at: new Date().toISOString() });
await fetch(M + "/_reset");
const DK = tkey();
const dRow = (await admin.from("camera_tests").insert({ key_hash: hash(DK) }).select().single()).data;
pt = await open("#t=" + DK, "phone-test.html");
await until(() => pt.d.getElementById("who"));
pt.d.getElementById("who").value = "Rina Das";
pt.d.querySelector('[data-act="record"]').click();
await until(() => pt.d.getElementById("stop")); await sleep(300);
pt.d.getElementById("stop").click(); pt.d.getElementById("really").click();
const dDone = await until(async () => { const r = (await admin.from("camera_tests").select("*").eq("id", dRow.id).single()).data; return r.status === "ready" && r; }, 30000);
ok(dDone && dDone.storage === "drive" && Number(dDone.bytes) > 8 * 1024 * 1024 && dDone.name === "Rina Das", "with Drive connected, the test video lands in Drive");
const lg3 = await (await fetch(M + "/_log")).json();
ok(lg3.some((x) => x.t === "share"), "the test video is shared with the admins on Drive");
pt.close();
await admin.from("google_link").delete().eq("id", 1);
await admin.from("camera_tests").delete().in("id", [tRow.id, dRow.id]);
// One shared link for everyone: each person gets their own test, with their own name.
const SK = tkey().slice(0, 32);
await admin.from("camera_test_share").upsert({ id: 1, key: SK });
{
  const bad = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: tkey(), test: true, shared: true, action: "shared_me" }) });
  ok(bad.status === 401, "a wrong shared link doesn't work");
  const noName = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: SK, test: true, shared: true, action: "shared_new", name: " " }) });
  ok(noName.status === 400 && (await noName.json()).error === "NO_NAME", "the shared link needs a name before a test is made");
  const visits = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: SK, test: true, action: "me" }) });
  ok(visits.status === 401, "the shared link can't reach a sakha's visits");
}
const shared = [];
for (const who of ["Mita Sen", "Babu Roy"]) {
  pt = await open("#s=" + SK, "phone-test.html");
  ok(await until(() => pt.d.getElementById("who") && pt.d.querySelector('[data-act="record"]')), `the shared link opens a fresh name box for ${who}`);
  ok(pt.w.location.hash === "", "the shared key is taken out of the address bar");
  pt.d.getElementById("who").value = who;
  pt.d.querySelector('[data-act="record"]').click();
  await until(() => pt.d.getElementById("stop")); await sleep(300);
  pt.d.getElementById("stop").click(); pt.d.getElementById("really").click();
  const row = await until(async () => { const r = (await admin.from("camera_tests").select("*").eq("name", who).eq("via_shared", true)).data?.[0]; return r?.status === "ready" && r; }, 30000);
  ok(row && row.width === 1920 && Number(row.bytes) > 8 * 1024 * 1024, `${who}'s video arrives as its own test`);
  ok(await until(() => pt.text().includes("Sent to mamaBARI") && pt.d.querySelector('[data-act="again"]')), "after sending, the page offers to record a new test");
  if (row) shared.push(row.id);
  if (who === "Babu Roy") {
    pt.d.querySelector('[data-act="again"]').click();
    ok(await until(() => pt.d.getElementById("who") && pt.d.querySelector('[data-act="record"]') && !pt.text().includes("Sent to mamaBARI")), "Record a new test opens a fresh name box on the same phone");
  }
  pt.close();
}
ok(shared.length === 2 && shared[0] !== shared[1], "two people on the shared link make two separate tests");
await admin.from("camera_test_share").upsert({ id: 1, key: tkey().slice(0, 32) });
pt = await open("#s=" + SK, "phone-test.html");
ok(await until(() => pt.text().includes("This link doesn't work")), "after Change link, the old shared link stops working");
pt.close();
await admin.from("camera_tests").delete().in("id", shared);
await admin.from("camera_test_share").delete().eq("id", 1);

for (const x of [p, bad]) if (x.errors.length) console.log("ERRORS:", x.errors.slice(0, 5));
await admin.from("bookings").delete().eq("id", bk.id);
// Leave no Telegram bot or Google link behind, so the next test starts from a clean setup page.
await admin.from("app_config").delete().eq("key", "telegram_bot");
await admin.from("google_link").delete().eq("id", 1);
process.exit(0);
