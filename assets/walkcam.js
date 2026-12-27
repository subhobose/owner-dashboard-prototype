// The recording screen shared by the sakha's visit page (inspect.html) and the applicant phone test
// (phone-test.html). Each page still records and uploads its own video; this file draws what's on
// top of the camera and handles the photos:
//   • the room the sakha is in, picked in any order from the room types, with "another bedroom" and
//     the like (the phone test has the same rooms as a real visit), and a reminder to say out loud what they see;
//   • one Photo button that takes a still from the live camera without stopping the recording,
//     tagged with the room and the second in the video. Right after, one tap marks it Problem
//     (the default) or Meter, so the office still gets its meter reading photos apart;
//   • a review screen after Stop, where each photo can get a short note or be taken back.
// Photos are kept on the phone (IndexedDB) and sent one by one as soon as there's a connection,
// through whatever the page passes as its "transport".
(() => {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (s, el = document) => el.querySelector(s);
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  // ---------- Rooms ----------
  // Stored in English (that's what the office sees); shown in the sakha's language.
  const TYPES = ["Entrance", "Living room", "Bedroom", "Kitchen", "Bathroom", "Balcony", "Stairs and common area", "Roof or outside", "Other"];
  const MANY = new Set(["Living room", "Bedroom", "Kitchen", "Bathroom", "Balcony"]);   // can have a second one
  const BN = {
    "Entrance": "সদর দরজা", "Living room": "বসার ঘর", "Bedroom": "শোবার ঘর", "Kitchen": "রান্নাঘর", "Bathroom": "বাথরুম", "Balcony": "বারান্দা",
    "Stairs and common area": "সিঁড়ি ও কমন জায়গা", "Roof or outside": "ছাদ বা বাইরে", "Other": "অন্য জায়গা", "Room": "ঘর", "Meter": "মিটার রিডিং",
  };
  const typeOf = (room) => String(room).replace(/\s+\d+$/, "");
  const roomName = (room, lang) => {
    if (lang !== "bn") return room;
    const n = (String(room).match(/\s(\d+)$/) || [])[1];
    return (BN[typeOf(room)] || room) + (n ? " " + n : "");
  };

  const W = {
    en: {
      photo: "Photo: problem or meter", photoSub: "The video keeps going", meter: "Meter reading", isA: "This photo is:", problem: "Problem", meterTag: "Meter", talk: "Say out loud what you see", torch: "Light", torchOn: "Light on", torchOff: "Light off", another: (r) => `+ Another ${r.toLowerCase()}`,
      snapped: "Photo saved", meterSnapped: "Meter reading saved", noSnap: "Couldn't take the photo. Keep filming and try again.", rooms: "Room",
      review: "Your photos", reviewSub: "Add a word to a photo if it helps. Then send.", note: "What is it? (optional)", send: "Send", remove: "Remove",
      none: "You didn't take any photos. That's fine if nothing looked wrong.", at: "at", sent: "sent", waiting: "waiting to send",
      photosSent: (a, b) => `Photos: ${a} of ${b} sent`,
      dustTitle: "Dust in each room", dustSub: "Wipe a shelf with one finger, then pick one for each room.", dust1: "1 Clean", dust2: "2 Some dust", dust3: "3 Heavy dust", check: "Check and send",
    },
    bn: {
      photo: "ছবি: সমস্যা বা মিটার", photoSub: "ভিডিও চলতেই থাকবে", meter: "মিটার রিডিং", isA: "এই ছবিটা:", problem: "সমস্যা", meterTag: "মিটার", talk: "যা দেখছেন, জোরে বলুন", torch: "লাইট", torchOn: "লাইট অন", torchOff: "লাইট অফ", another: (r) => `+ আরেকটা ${r}`,
      snapped: "ছবি সেভ হয়েছে", meterSnapped: "মিটার রিডিং সেভ হয়েছে", noSnap: "ছবি তোলা গেল না। ভিডিও চালিয়ে যান, আবার চেষ্টা করুন।", rooms: "ঘর",
      review: "আপনার ছবি", reviewSub: "দরকার হলে ছবির পাশে একটা কথা লিখুন। তারপর পাঠান।", note: "এটা কী? (না লিখলেও চলবে)", send: "পাঠান", remove: "বাদ দিন",
      none: "কোনো ছবি তোলেননি। কিছু খারাপ না দেখলে তাতে অসুবিধা নেই।", at: "", sent: "পাঠানো হয়েছে", waiting: "পাঠানো বাকি",
      photosSent: (a, b) => `ছবি: ${b}-টার মধ্যে ${a}-টা পাঠানো হয়েছে`,
      dustTitle: "প্রতিটা ঘরে ধুলো", dustSub: "আঙুল দিয়ে একটা তাক মুছে দেখুন, তারপর প্রতিটা ঘরের জন্য একটা বাছুন।", dust1: "১ পরিষ্কার", dust2: "২ একটু ধুলো", dust3: "৩ অনেক ধুলো", check: "দেখে নিয়ে পাঠান",
    },
  };

  // ---------- Photos kept on the phone ----------
  let dbp;
  const idb = () => dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open("mamabari-photos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("photos", { keyPath: "client_id" });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const tx = async (mode, fn) => {
    const d = await idb();
    return new Promise((res, rej) => {
      const x = d.transaction("photos", mode); let out;
      Promise.resolve(fn(x.objectStore("photos"), (v) => (out = v))).catch(rej);
      x.oncomplete = () => res(out); x.onerror = x.onabort = () => rej(x.error);
    });
  };
  const rq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const put = (p) => tx("readwrite", (s) => { s.put(p); });
  const all = () => tx("readonly", async (s, set) => set(await rq(s.getAll())));
  const drop = (id) => tx("readwrite", (s) => { s.delete(id); });
  const get = (id) => tx("readonly", async (s, set) => set(await rq(s.get(id))));
  const newId = () => (crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));

  // A still from the live camera, at the video's own size. (Asking the camera for a full photo can
  // stop or restart the recording on many phones, so this takes the picture the video already has.)
  async function snap(video) {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) return null;
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext && c.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    const blob = await new Promise((res) => { try { c.toBlob ? c.toBlob(res, "image/jpeg", 0.88) : res(null); } catch { res(null); } });
    return blob && blob.size ? { blob, width: w, height: h } : null;
  }

  // ---------- The screen on top of the camera ----------
  // opts: { stream, lang, mode: "visit" | "test", target (minutes, or 0), hint, stopLabel, scope, owner,
  //         recKey, onStop(), onPhoto(p) }
  function overlay(opts) {
    const L = () => W[opts.lang() || "en"];
    const lang = () => opts.lang() || "en";
    const test = opts.mode === "test";
    const t0 = Date.now();
    const secs = () => Math.floor((Date.now() - t0) / 1000);
    const marks = [];
    const used = {};                 // room type → how many of it so far
    let room = "Entrance";
    used[typeOf(room)] = 1;
    marks.push({ r: room, s: 0 });
    let count = 0;

    const cam = document.createElement("div");
    cam.className = "cam walkcam";
    cam.innerHTML = `<video playsinline muted autoplay></video>
      <div class="hud"><div class="t"><span class="dot"></span><span id="clock">0:00</span>${opts.target ? ` / ${opts.target}:00` : ""}</div>
        <div class="hud-r"><div class="shots" id="shots" hidden>📷 <b>0</b></div>
          <button class="torch" id="torch" type="button" hidden aria-pressed="false" aria-label="${esc(L().torch)}">🔦 <span>${esc(L().torchOff)}</span></button></div></div>
      <div class="rooms" id="rooms"></div>
      <div class="talk" id="talk"></div>
      <div class="flash" id="flash"></div>
      <div class="foot"><div class="hint" id="hint">📣 ${esc(opts.hint || "")}</div>
        <div class="tag" id="tag" hidden></div>
        <div class="ctl">
          <button class="photo-btn" id="photo" type="button"><span class="ic" aria-hidden="true">📷</span><span class="lb"><b>${esc(L().photo)}</b><small class="sub">${esc(L().photoSub)}</small></span></button>
          <button class="stop" id="stop" type="button"><i></i>${esc(opts.stopLabel || "Stop")}</button>
        </div></div>`;
    document.body.appendChild(cam);
    const vid = $("video", cam); vid.srcObject = opts.stream; vid.play?.().catch?.(() => {});

    // The phone's light, for dark corners and the meter box. Only where the camera can say it has one
    // (most Android phones in Chrome); elsewhere the button stays hidden rather than doing nothing.
    const track = opts.stream?.getVideoTracks?.()[0];
    let torchOn = false;
    const torchBtn = $("#torch", cam);
    const drawTorch = () => {
      torchBtn.setAttribute("aria-pressed", String(torchOn));
      torchBtn.classList.toggle("on", torchOn);
      $("span", torchBtn).textContent = torchOn ? L().torchOn : L().torchOff;
    };
    const canTorch = () => { try { return !!(track && track.getCapabilities && track.getCapabilities().torch); } catch { return false; } };
    const offerTorch = () => { if (canTorch()) { torchBtn.hidden = false; drawTorch(); } };
    offerTorch();
    if (torchBtn.hidden) { vid.addEventListener("loadedmetadata", offerTorch, { once: true }); setTimeout(offerTorch, 1500); }
    torchBtn.onclick = async () => {
      const want = !torchOn;
      try { await track.applyConstraints({ advanced: [{ torch: want }] }); torchOn = want; drawTorch(); }
      catch { torchBtn.hidden = true; }
    };

    const drawRooms = () => {
      const cur = typeOf(room);
      $("#rooms", cam).innerHTML = TYPES.map((x) => {
        const on = x === cur;
        const label = on ? roomName(room, lang()) : roomName(x, lang());
        return `<button type="button" class="chip${on ? " on" : ""}" data-room="${esc(x)}">${on ? "📍 " : ""}${esc(label)}</button>`;
      }).join("") + (MANY.has(cur) ? `<button type="button" class="chip add" data-room-add="${esc(cur)}">${esc(L().another(roomName(cur, lang())))}</button>` : "");
      $("#talk", cam).textContent = "🗣️ " + L().talk;
    };
    const go = (next) => {
      if (next === room) return;
      room = next;
      const last = marks[marks.length - 1];
      if (last && secs() - last.s < 2) { last.r = room; } else marks.push({ r: room, s: secs() });
      drawRooms();
    };
    cam.addEventListener("click", (e) => {
      const b = e.target.closest("[data-room],[data-room-add]");
      if (!b) return;
      if (b.dataset.roomAdd) {
        const ty = b.dataset.roomAdd;
        used[ty] = (used[ty] || 1) + 1;
        return go(`${ty} ${used[ty]}`);
      }
      const x = b.dataset.room;
      if (typeOf(room) === x) return;
      // Back to a room type seen before: the last one of it.
      if (!used[x]) used[x] = 1;
      go(used[x] > 1 ? `${x} ${used[x]}` : x);
    });
    drawRooms();

    let busy = false;
    // After each photo, a few seconds to say what it is. Problem unless they tap Meter. The photo
    // waits on the phone (hold) until then, so it goes to the office with the right label.
    const TAG_MS = 5000;
    let tagging = null;
    const closeTag = async (kind) => {
      const t = tagging; if (!t) return;
      tagging = null; clearTimeout(t.timer);
      $("#tag", cam).hidden = true;
      try {
        const p = (await get(t.id)) || t.p;
        p.kind = kind; delete p.hold_until; await put(p);
        if (kind === "meter") $("#hint", cam).textContent = "✅ " + L().meterSnapped;
        opts.onPhoto?.(p);
      } catch { /* it still goes once the hold runs out */ }
    };
    const showTag = (p) => {
      const el = $("#tag", cam);
      el.innerHTML = `<span>${esc(L().isA)}</span><button type="button" class="chip on" data-tag="photo">⚠️ ${esc(L().problem)}</button><button type="button" class="chip" data-tag="meter">⚡ ${esc(L().meterTag)}</button>`;
      el.hidden = false;
      tagging = { id: p.client_id, p, timer: setTimeout(() => closeTag("photo"), TAG_MS) };
    };
    $("#tag", cam).addEventListener("click", (e) => { const b = e.target.closest("[data-tag]"); if (b) closeTag(b.dataset.tag); });
    const take = async () => {
      if (busy) return; busy = true;
      try {
        if (tagging) await closeTag("photo");   // a new photo before choosing: the last one was a problem
        const shot = await snap(vid);
        if (!shot) { $("#hint", cam).textContent = "⚠️ " + L().noSnap; return; }
        const p = {
          client_id: newId(), scope: opts.scope, owner: opts.owner, rec_key: opts.recKey, kind: "photo", room,
          at_s: secs(), taken_at: new Date().toISOString(), blob: shot.blob, width: shot.width, height: shot.height,
          note: "", status: "saved", created: Date.now(), hold_until: Date.now() + TAG_MS + 2000,
        };
        await put(p);
        count++;
        const sh = $("#shots", cam); sh.hidden = false; $("b", sh).textContent = String(count);
        const fl = $("#flash", cam); fl.classList.remove("go"); void fl.offsetWidth; fl.classList.add("go");
        $("#hint", cam).textContent = "✅ " + L().snapped;
        // The line under the button explains it the first time; once used, the button speaks for itself.
        const sub = $("#photo .sub", cam); if (sub) sub.hidden = true;
        showTag(p);
      } catch { $("#hint", cam).textContent = "⚠️ " + L().noSnap; }
      finally { setTimeout(() => { busy = false; }, 500); }
    };
    $("#photo", cam).onclick = () => take();
    $("#stop", cam).onclick = () => opts.onStop?.();

    return {
      el: cam, video: vid, secs, marks, get photos() { return count; },
      clock(text) { $("#clock", cam).textContent = text; },
      async settle() { if (tagging) await closeTag("photo"); },   // Stop pressed while the choice was up
      hint(text) { $("#hint", cam).textContent = text; },
      close() { if (tagging) closeTag("photo"); cam.remove(); },
    };
  }

  // ---------- After Stop: the photos, room by room ----------
  // opts: { lang, recKey, transport, onDone(), dust?: { rooms: [...], value: [{ room, level }], save(list) } }
  // With dust, each room the sakha marked gets a 1 to 3 dust rating, shown even when there are no photos.
  // Dust is rated for the rooms inside, not the door, the stairs or outside.
  const NO_DUST = /^(Entrance|Stairs and common area|Roof or outside)\b/;
  async function review(opts) {
    const L = W[opts.lang || "en"];
    const mine = (await all()).filter((p) => p.rec_key === opts.recKey && p.status !== "removed").sort((a, b) => a.at_s - b.at_s);
    const dustRooms = opts.dust ? [...new Set([...(opts.dust.rooms || []), ...mine.filter((p) => p.kind !== "meter").map((p) => p.room)].filter((r) => r && !NO_DUST.test(r)))].slice(0, 40) : [];
    if (!mine.length && !dustRooms.length) { opts.onDone?.(); return; }
    const dust = new Map((opts.dust?.value || []).map((d) => [d.room, d.level]));
    const dustList = () => dustRooms.filter((r) => dust.has(r)).map((room) => ({ room, level: dust.get(room) }));
    const urls = [];
    const groups = [];
    for (const p of mine) {
      const g = p.kind === "meter" ? "Meter" : p.room;
      let grp = groups.find((x) => x.room === g);
      if (!grp) groups.push(grp = { room: g, items: [] });
      grp.items.push(p);
    }
    const box = document.createElement("div");
    box.className = "walk-review"; box.id = "walk-review";
    box.innerHTML = `<div class="in"><h1>${esc(mine.length ? L.review : L.dustTitle)}</h1>${mine.length ? `<p>${esc(L.reviewSub)}</p>` : ""}
      ${dustRooms.length ? `${mine.length ? `<h2>🧹 ${esc(L.dustTitle)}</h2>` : ""}<p class="small">${esc(L.dustSub)}</p>
        <div class="dust" id="dust">${dustRooms.map((r) => `<div class="dust-row" data-dust-room="${esc(r)}"><b>${esc(roomName(r, opts.lang))}</b>
          <div class="dust-opts">${[1, 2, 3].map((n) => `<button type="button" class="chip${dust.get(r) === n ? " on" : ""}" data-dust="${n}" aria-pressed="${dust.get(r) === n}">${esc(L["dust" + n])}</button>`).join("")}</div></div>`).join("")}</div>` : ""}
      ${groups.map((g) => `<h2>${g.room === "Meter" ? "⚡ " + esc(L.meter) : "📍 " + esc(roomName(g.room, opts.lang))}</h2>
        ${g.items.map((p) => { const u = URL.createObjectURL?.(p.blob) || ""; urls.push(u); return `<div class="shot" data-photo="${esc(p.client_id)}">
          ${u ? `<img src="${esc(u)}" alt="">` : ""}
          <div class="meta"><div class="small muted">${esc(L.at)} ${mmss(p.at_s)}${p.kind === "meter" ? " · " + esc(roomName(p.room, opts.lang)) : ""}</div>
            <input class="note" maxlength="300" placeholder="${esc(L.note)}" value="${esc(p.note || "")}" aria-label="${esc(L.note)}">
            <button type="button" class="btn small ghost" data-photo-remove="${esc(p.client_id)}">${esc(L.remove)}</button></div></div>`; }).join("")}`).join("")}
      <button class="btn" type="button" id="review-send">${esc(L.send)}</button></div>`;
    if (!mine.length) $("#review-send", box).textContent = L.check;
    document.body.appendChild(box);
    // Always from the phone's latest copy: the photo may have been sent since this screen opened.
    const save = async (id, note) => {
      const p = await get(id); if (!p || (p.note || "") === note.slice(0, 300)) return;
      p.note = note.slice(0, 300);
      if (p.status === "done" || p.status === "rejected") p.note_dirty = p.status === "done";
      await put(p);
    };
    box.addEventListener("input", (e) => { const s = e.target.closest(".shot"); if (s && e.target.classList.contains("note")) save(s.dataset.photo, e.target.value); });
    box.addEventListener("click", async (e) => {
      const d = e.target.closest("[data-dust]");
      if (d) {
        const row = d.closest("[data-dust-room]"), n = Number(d.dataset.dust);
        dust.set(row.dataset.dustRoom, n);
        row.querySelectorAll("[data-dust]").forEach((b) => { const on = Number(b.dataset.dust) === n; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
        opts.dust.save?.(dustList());
        return;
      }
      const r = e.target.closest("[data-photo-remove]");
      if (r) {
        const p = await get(r.dataset.photoRemove);
        if (p && p.status !== "rejected") { p.status = p.status === "done" ? "removing" : "removed"; p.blob = p.status === "removed" ? null : p.blob; await put(p); }
        r.closest(".shot").remove();
        pump(opts.transport);
        return;
      }
      if (e.target.closest("#review-send")) {
        // Notes typed but not blurred yet.
        for (const el of box.querySelectorAll(".shot")) await save(el.dataset.photo, $(".note", el).value);
        if (opts.dust) opts.dust.save?.(dustList());
        box.remove(); urls.forEach((u) => { try { URL.revokeObjectURL(u); } catch { /* fine */ } });
        pump(opts.transport);
        opts.onDone?.();
      }
    });
  }

  // ---------- Sending ----------
  // transport: { scope, upload(p), note(p), remove(p) } each throws an Error with .status on failure.
  const pumping = {};
  async function pump(transport) {
    if (!transport || pumping[transport.scope]) return;
    pumping[transport.scope] = true;
    try {
      for (;;) {
        const todo = (await all()).filter((p) => p.scope === transport.scope && !(p.hold_until > Date.now()) && (p.status === "saved" || p.status === "removing" || p.status === "removed" || p.note_dirty))
          .sort((a, b) => a.created - b.created);
        if (!todo.length) break;
        if (!navigator.onLine) break;
        const p = todo[0];
        try {
          if (p.status === "removed") { await drop(p.client_id); continue; }
          if (p.status === "removing") { await transport.remove(p); await drop(p.client_id); continue; }
          if (p.status === "saved") {
            await transport.upload(p);
            // Read it again: a note or a Remove may have come in while it was sending.
            const now = (await get(p.client_id)) || p;
            now.status = now.status === "removed" || now.status === "removing" ? "removing" : "done";
            now.note_dirty = now.status === "done" && (now.note || "") !== (p.note || "");
            now.sent_at = Date.now(); await put(now);
          } else if (p.note_dirty) {
            await transport.note(p);
            const now = (await get(p.client_id)) || p;
            if ((now.note || "") === (p.note || "")) now.note_dirty = false;
            await put(now);
          }
          transport.changed?.();
        } catch (e) {
          // The office won't take it (not their visit any more, say): set it aside so the rest still go.
          if (e && e.status && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 408 && e.status !== 429) {
            p.status = "rejected"; p.note_dirty = false; p.reason = e.code || String(e.status); await put(p); continue;
          }
          break;   // try again later
        }
      }
    } finally { pumping[transport.scope] = false; transport.changed?.(); }
  }
  // A recording the sakha deleted to record again: its photos go too, from the phone and, where
  // already sent, from the office.
  async function discard(recKey, transport) {
    let n = 0;
    for (const p of await all()) {
      if (p.rec_key !== recKey || p.status === "removed" || p.status === "removing") continue;
      n++;
      if (p.status === "done") p.status = "removing"; else { p.status = "removed"; p.blob = null; }
      await put(p);
    }
    pump(transport);
    return n;
  }
  // How many photos of this recording (or of everything in a scope) are sent.
  async function stats(match) {
    const list = (await all()).filter((p) => match(p) && p.status !== "removed" && p.status !== "removing");
    return { total: list.length, sent: list.filter((p) => p.status === "done").length, rejected: list.filter((p) => p.status === "rejected").length };
  }
  // Sent photos stay on the phone for two days (for the review screen), then go.
  async function tidy() {
    const old = Date.now() - 2 * 864e5;
    for (const p of await all()) if ((p.status === "done" || p.status === "rejected") && (p.sent_at || p.created) < old) await drop(p.client_id);
  }

  window.MBWalk = { overlay, review, pump, stats, tidy, discard, roomName, W, _all: all };
})();
