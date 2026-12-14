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
  key_holder_kind: "Neighbour", key_contact_name: "Bikash", key_contact_phone: "+91 98300 00000" }).select().single()).data;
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

async function open(hash) {
  const vc = new VirtualConsole();
  const errors = [];
  vc.on("jsdomError", (e) => { if (!/Not implemented|Could not load/.test(e.message)) errors.push(e.message); });
  const dom = await JSDOM.fromURL("http://127.0.0.1:8000/inspect.html" + hash, {
    runScripts: "dangerously", resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.indexedDB = indexedDB; w.IDBKeyRange = IDBKeyRange; w.Blob = Blob;
      w.fetch = (...a) => fetch(...a); w.scrollTo = () => {};
      w.HTMLMediaElement.prototype.play = () => Promise.resolve();
      const track = { stop() {}, addEventListener() {} };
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
        constructor() { this.upload = {}; this.status = 0; this.h = {}; }
        open(m, u) { this.m = m; this.u = u; }
        getResponseHeader(n) { return this.h[n.toLowerCase()] ?? null; }
        async send(body) {
          const n = Number(new URL(this.u).searchParams.get("partNumber"));
          puts.push(n);
          if (n === holdPart) return;
          try {
            const r = await fetch(this.u, { method: this.m, body: Buffer.from(await body.arrayBuffer()) });
            this.status = r.status; r.headers.forEach((v, k) => (this.h[k] = v));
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
let p = await open("#k=" + KEY);
ok(await until(() => p.text().includes("R. Das") && p.d.querySelector(`[data-visit="${bk.id}"]`)), "inspector opens their link and sees their visit");
ok(p.w.location.hash === "", "the key is taken out of the address bar");
ok(p.d.documentElement.lang === "bn" && p.text().includes("আপনার ভিজিট") && p.text().includes("কাল"), "the page is in Bengali, with tomorrow's visit marked");
p.d.querySelector(`[data-visit="${bk.id}"]`).click();
ok(p.d.querySelector(".code .val")?.textContent === bk.visit_code, "the visit page shows the code to say at the door: " + bk.visit_code);
ok(p.d.querySelector('a[href^="tel:+919830000000"]') && p.d.querySelector('a[href^="https://www.google.com/maps/search/"]'), "one tap to call the key holder or open the map");
ok(p.d.querySelectorAll(".steps li").length === 6, "the picture checklist of what to show");
p.d.getElementById("lang").click();
ok(p.text().includes("Start recording") && p.text().includes("Say the visit code at the door"), "English at one tap");
p.d.getElementById("lang").click();

// 2. Record, stop, and it uploads by itself
p.d.querySelector(`[data-record="${bk.id}"]`).click();
ok(await until(() => p.d.querySelector(".cam #stop")), "the camera opens full screen with a big stop button");
ok(p.d.querySelector(".cam .cd b")?.textContent === bk.visit_code, "the code stays on screen while recording");
await sleep(300);
p.d.getElementById("stop").click();
ok(!!p.d.getElementById("really"), "stopping asks to confirm");
p.d.getElementById("really").click();
ok(await until(() => p.text().includes("ভিডিও ফোনে সেভ হয়েছে")), "the video is saved on the phone");
p.d.querySelector('[data-act="close-home"]').click();
const row = await until(async () => (await admin.from("visit_videos").select("*").eq("booking_id", bk.id).eq("status", "ready").maybeSingle()).data, 30000);
ok(row && row.mime === "video/mp4" && row.start_lat === 22.6 && row.end_lng === 88.4 && row.duration_s >= 0, "it uploads by itself, with type, location and times");
const file = row && (await admin.storage.from("visit-videos").download(row.object_key)).data;
ok(file && file.size === Number(row.bytes) && file.size > 8 * 1024 * 1024 && file.size % CHUNK === 1234, "the whole recording reached storage, in more than one part (" + file?.size + " bytes)");
ok(await until(() => p.text().includes("অফিসে পৌঁছে গেছে")), "the page says it reached the office");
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
ok(await until(() => bad.text().includes("লিঙ্কটা আর কাজ করছে না")), "a wrong or replaced link says to ask the office for a new one");

for (const x of [p, bad]) if (x.errors.length) console.log("ERRORS:", x.errors.slice(0, 5));
await admin.from("bookings").delete().eq("id", bk.id);
process.exit(0);
