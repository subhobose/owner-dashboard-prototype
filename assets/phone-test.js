// The phone test for sakha applicants. One shared link (phone-test.html#s=...) works for everyone:
// each person who types their name and starts recording gets their own test, kept on this phone.
// Older one-time links (phone-test.html#t=...) still work. The applicant types their name and records a walk around their own home with the live
// camera (there's no way to pick a saved file). The video uploads to the same storage as visit videos,
// and the admin watches it on the Sakhas page. The link works for 48 hours and one finished video.
// While it uploads, the video is kept on the phone, so a closed tab or a dropped connection carries on.
(() => {
  "use strict";
  const CFG = window.MB_CONFIG || {};
  const API = (CFG.supabaseUrl || "").replace(/\/+$/, "") + "/functions/v1/inspector-api";
  // No time limit: the applicant records for as long as they like and stops it themselves.
  const VIDEO_BPS = 4_000_000;       // the same quality as a visit video
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const T = {
    en: {
      lang: "বাংলা", title: "Phone camera test", intro: `mamaBARI sakhas film homes for their owners. This test shows us how your phone's camera and microphone do. Record a walk around your own home, for as long as you like.`,
      name: "Your full name", nameHelp: "As on your ID card.", nameNeed: "Type your full name first.",
      show: "What to show", steps: ["Film in daylight, with every light switched on", "Start at your front door, then go in", "Walk slowly, phone at chest height. Stay inside", "In each room, hold still 3 seconds on each wall, corner and the ceiling", "Go close to small writing, like a meter or a label, and hold still", "Say out loud what you're showing as you go"],
      tips: "Hold the phone sideways. Record in one go, without stopping. Keep this page open until the video is sent.",
      start: "Start recording", stop: "Stop", camOnly: "Uses your camera live. You can't send a saved video.",
      sure: "Finish recording?", sureSub: "Stopping ends the test video.", yesStop: "Yes, finish", noGo: "No, keep going", redo: "Delete and record again", redoSure: "Delete this recording?", redoSub: "The video and its photos are deleted from this phone and not sent. Then you can record your test again.", redoYes: "Yes, delete it", redoNo: "No, go back",
      recorded: "Your video", sending: "Sending…", sent: "Sent to mamaBARI ✓", sentSub: "Thank you. We'll watch it and get back to you.",
      waitNet: "No internet. It will send by itself when the net is back.", failed: "Couldn't send. It will try again by itself shortly.", retry: "Try again", keepOpen: "Don't close this page until it says sent.",
      notSetUp: "mamaBARI can't take videos right now. Your video is safe on this phone: open this link again later.",
      done: "This test is already done ✓", doneSub: "Your video reached mamaBARI. Thank you.",
      expired: "This link has run out", expiredSub: "Test links work for 48 hours. Ask mamaBARI for a new one.",
      badLink: "This link doesn't work", badLinkSub: "Ask mamaBARI for a new test link.", noLink: "Open the test link mamaBARI sent you.",
      noCamera: "The camera didn't start. In the phone's settings, let this browser use the camera and microphone, then try again.",
      noRecorder: "This browser can't record video. Open the link in Chrome (Android) or Safari (iPhone).",
      lowSpace: "The phone is low on space. Delete some photos or videos, or recording may stop halfway.",
      loading: "Opening…", serverDown: "Couldn't reach mamaBARI just now. Try again in a few minutes.", min: "min", phone: "Phone", res: "Video",
      hint1: "Start at your front door", hint2: "Walk slowly, and say what you're showing",
      again: "Record a new test", busy: "Too many tests today. Try again tomorrow.",
    },
    bn: {
      lang: "English", title: "ফোনের ক্যামেরা পরীক্ষা", intro: `mamaBARI-র সখারা মালিকদের জন্য বাড়ির ভিডিও করেন। এই পরীক্ষায় আমরা দেখব আপনার ফোনের ক্যামেরা আর মাইক্রোফোন কেমন কাজ করে। নিজের বাড়িতে ঘুরে ভিডিও করুন, যতক্ষণ খুশি।`,
      name: "আপনার পুরো নাম", nameHelp: "আইডি কার্ডে যেমন লেখা।", nameNeed: "আগে আপনার পুরো নাম লিখুন।",
      show: "যা যা দেখাতে হবে", steps: ["দিনের আলোয় ভিডিও করুন, সব লাইট জ্বালিয়ে", "সদর দরজা থেকে শুরু করুন, তারপর ভেতরে ঢুকুন", "ফোন বুকের উচ্চতায় রেখে ধীরে হাঁটুন। বাড়ির ভেতরেই থাকুন", "প্রতিটা ঘরে, প্রতিটা দেওয়াল, কোণ আর সিলিংয়ে ৩ সেকেন্ড ফোন স্থির রাখুন", "ছোট লেখার কাছে যান, যেমন মিটার বা লেবেল, আর ফোন স্থির রাখুন", "যা দেখাচ্ছেন, জোরে বলে যান"],
      tips: "ফোনটা আড়াআড়ি ধরুন। একবারেই পুরোটা রেকর্ড করুন, মাঝে থামাবেন না। ভিডিও পাঠানো শেষ না হওয়া পর্যন্ত পাতাটা খোলা রাখুন।",
      start: "রেকর্ডিং শুরু করুন", stop: "থামান", camOnly: "সরাসরি ক্যামেরা চালু হবে। আগে তোলা ভিডিও পাঠানো যাবে না।",
      sure: "রেকর্ডিং শেষ করবেন?", sureSub: "থামালে পরীক্ষার ভিডিও শেষ।", yesStop: "হ্যাঁ, শেষ", noGo: "না, চালিয়ে যান", redo: "মুছে আবার রেকর্ড করুন", redoSure: "এই রেকর্ডিং মুছে দেবেন?", redoSub: "ভিডিও আর তার ছবি এই ফোন থেকে মুছে যাবে, পাঠানো হবে না। তারপর আবার পরীক্ষার ভিডিও রেকর্ড করতে পারবেন।", redoYes: "হ্যাঁ, মুছে দিন", redoNo: "না, ফিরে যান",
      recorded: "আপনার ভিডিও", sending: "পাঠানো হচ্ছে…", sent: "mamaBARI-তে পৌঁছে গেছে ✓", sentSub: "ধন্যবাদ। আমরা দেখে আপনাকে জানাব।",
      waitNet: "ইন্টারনেট নেই। নেট এলে নিজে থেকেই পাঠাবে।", failed: "পাঠানো যায়নি। একটু পরে নিজে থেকে আবার চেষ্টা করবে।", retry: "আবার চেষ্টা করুন", keepOpen: "পৌঁছে গেছে না লেখা পর্যন্ত পাতাটা বন্ধ করবেন না।",
      notSetUp: "mamaBARI এখন ভিডিও নিতে পারছে না। ভিডিও এই ফোনেই আছে: পরে লিঙ্কটা আবার খুলুন।",
      done: "এই পরীক্ষা হয়ে গেছে ✓", doneSub: "আপনার ভিডিও mamaBARI-তে পৌঁছে গেছে। ধন্যবাদ।",
      expired: "লিঙ্কের মেয়াদ শেষ", expiredSub: "পরীক্ষার লিঙ্ক ৪৮ ঘণ্টা চলে। mamaBARI-র কাছে নতুন লিঙ্ক চান।",
      badLink: "লিঙ্কটা কাজ করছে না", badLinkSub: "mamaBARI-র কাছে নতুন পরীক্ষার লিঙ্ক চান।", noLink: "mamaBARI-র পাঠানো পরীক্ষার লিঙ্কটা খুলুন।",
      noCamera: "ক্যামেরা চালু হয়নি। ফোনের সেটিংসে এই ব্রাউজারকে ক্যামেরা আর মাইক্রোফোন ব্যবহার করতে দিন, তারপর আবার চেষ্টা করুন।",
      noRecorder: "এই ব্রাউজারে ভিডিও রেকর্ড হয় না। Chrome (অ্যান্ড্রয়েড) বা Safari (আইফোন) দিয়ে লিঙ্কটা খুলুন।",
      lowSpace: "ফোনে জায়গা কম। কিছু ছবি বা ভিডিও মুছে নিন, নইলে রেকর্ডিং মাঝপথে থেমে যেতে পারে।",
      loading: "খোলা হচ্ছে…", serverDown: "এখন mamaBARI-র সঙ্গে যোগাযোগ করা গেল না। কয়েক মিনিট পরে আবার চেষ্টা করুন।", min: "মিনিট", phone: "ফোন", res: "ভিডিও",
      hint1: "সদর দরজা থেকে শুরু করুন", hint2: "ধীরে হাঁটুন, আর যা দেখাচ্ছেন বলে যান",
      again: "নতুন পরীক্ষা রেকর্ড করুন", busy: "আজ অনেক পরীক্ষা হয়ে গেছে। কাল আবার চেষ্টা করুন।",
    },
  };
  let lang = "en";
  const t = (k) => T[lang][k];

  // ---------- The key from the link ----------
  // #s= is the shared link; #t= is one person's own test. Opening the shared link again starts fresh
  // unless this phone still has a video waiting to be sent.
  const takeHash = () => {
    const own = location.hash.match(/[#&]t=([\w-]{30,100})/), shared = location.hash.match(/[#&]s=([\w-]{30,100})/);
    if (own) localStorage.setItem("mb-test-key", own[1]);
    if (shared) { localStorage.setItem("mb-test-shared", shared[1]); sessionStorage.setItem("mb-test-fresh", "1"); }
    if (own || shared) history.replaceState(null, "", location.pathname + location.search);
    return !!(own || shared);
  };
  takeHash();
  window.addEventListener("hashchange", () => { if (takeHash()) location.reload(); });
  let KEY = localStorage.getItem("mb-test-key");
  const SHARED = localStorage.getItem("mb-test-shared");

  // ---------- The recording on the phone (IndexedDB), kept until it's sent ----------
  let dbp;
  const idb = () => dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open("mamabari-phone-test", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("recs", { keyPath: "key" }); r.result.createObjectStore("chunks"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const tx = async (store, mode, fn) => {
    const d = await idb();
    return new Promise((res, rej) => {
      const x = d.transaction(store, mode); let out;
      Promise.resolve(fn(x.objectStore(store), (v) => (out = v))).catch(rej);
      x.oncomplete = () => res(out); x.onerror = x.onabort = () => rej(x.error);
    });
  };
  const rq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const putRec = (rec) => tx("recs", "readwrite", (s) => { s.put(rec); });
  const getRec = () => tx("recs", "readonly", async (s, set) => set(await rq(s.get(KEY))));
  const putChunk = (seq, blob) => tx("chunks", "readwrite", (s) => { s.put(blob, `${KEY}:${String(seq).padStart(6, "0")}`); });
  const chunks = () => tx("chunks", "readonly", async (s, set) => set(await rq(s.getAll(IDBKeyRange.bound(`${KEY}:`, `${KEY}:￿`)))));
  const dropRec = () => tx("recs", "readwrite", (s) => { s.delete(KEY); });
  const dropChunks = () => tx("chunks", "readwrite", (s) => { s.delete(IDBKeyRange.bound(`${KEY}:`, `${KEY}:￿`)); });

  // ---------- Talking to mamaBARI ----------
  async function api(action, extra = {}) {
    const who = action.startsWith("shared_") ? { key: SHARED, shared: true } : { key: KEY };
    const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...who, test: true, action, ...extra }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || String(r.status)); e.code = data.error; e.status = r.status; e.data = data; throw e; }
    return data;
  }

  // ---------- Which phone, which camera ----------
  async function deviceName() {
    try {
      const h = await navigator.userAgentData?.getHighEntropyValues?.(["model", "platform", "platformVersion"]);
      if (h && (h.model || h.platform)) return [h.model, h.platform && `${h.platform} ${String(h.platformVersion || "").split(".")[0]}`.trim()].filter(Boolean).join(", ");
    } catch { /* not offered */ }
    const ua = navigator.userAgent || "";
    if (/iPhone/.test(ua)) return "iPhone" + ((ua.match(/OS (\d+)_/) || [])[1] ? `, iOS ${ua.match(/OS (\d+)_/)[1]}` : "");
    if (/iPad/.test(ua)) return "iPad";
    const a = ua.match(/Android (\d+)(?:[.\d]*)?;\s*([^;)]+)/);
    if (a) return (a[2] && a[2] !== "K" ? a[2].trim() + ", " : "") + "Android " + a[1];
    return ua.slice(0, 80);
  }

  // ---------- Pages ----------
  const view = $("#view");
  const say = (html) => { view.innerHTML = html; window.scrollTo(0, 0); };
  const fmtLen = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  let info = null, rec = null, prog = { state: "wait", sent: 0, total: 0 };

  // Forgets a finished test so the shared link can record a new one on this phone.
  const forget = () => { localStorage.removeItem("mb-test-key"); KEY = null; rec = null; };
  async function sharedHome() {
    try { await api("shared_me"); }
    catch (e) {
      if (e.status === 401) return say(`<h1>${t("badLink")}</h1><p>${t("badLinkSub")}</p>`);
      return say(`<p class="warn">${!navigator.onLine ? t("waitNet") : t("serverDown")}</p><button class="btn" data-act="home">${t("retry")}</button>`);
    }
    info = { can_record: true };
    draw();
  }
  async function home() {
    if (!KEY && !SHARED) return say(`<h1>${t("title")}</h1><p>${t("noLink")}</p>`);
    say(`<p class="muted">${t("loading")}</p>`);
    rec = KEY ? await getRec().catch(() => null) : null;
    if (SHARED && (!KEY || (rec?.status === "done" && sessionStorage.getItem("mb-test-fresh")))) { forget(); return sharedHome(); }
    try { info = await api("test_me"); }
    catch (e) {
      if (e.status === 401) { if (SHARED && (!rec || rec.status === "done")) { forget(); return sharedHome(); } return say(`<h1>${t("badLink")}</h1><p>${t("badLinkSub")}</p>`); }
      if (rec && rec.status !== "done") return draw();
      return say(`<p class="warn">${!navigator.onLine ? t("waitNet") : t("serverDown")}</p><button class="btn" data-act="home">${t("retry")}</button>`);
    }
    const again = SHARED ? `<button class="btn ghost" data-act="again">${t("again")}</button>` : "";
    if (info.status === "ready" && (!rec || rec.status === "done")) return say(`<div class="big-ok">✅</div><h1>${t("done")}</h1><p>${t("doneSub")}</p>${again}`);
    if (rec && rec.status !== "done") return draw();
    if (!info.can_record) { if (SHARED) { forget(); return sharedHome(); } return say(`<h1>${t("expired")}</h1><p>${t("expiredSub")}</p>`); }
    draw();
  }

  function draw() {
    if (rec && rec.status !== "recording") return drawSending();
    say(`<h1>${t("title")}</h1>
      <p>${t("intro")}</p>
      <form id="name-form" class="card" novalidate>
        <label for="who"><b>${t("name")}</b></label>
        <input id="who" name="who" autocomplete="name" maxlength="80" value="${esc(localStorage.getItem("mb-test-name") || "")}" style="width:100%;margin:8px 0 4px;padding:12px;font-size:1.1rem;border-radius:10px;border:1px solid #888">
        <div class="small muted">${t("nameHelp")}</div>
        <div id="name-msg" role="status"></div>
      </form>
      <h2>${t("show")}</h2>
      <ol class="steps">${T[lang].steps.map((s, i) => `<li><span class="pic">${["☀️", "🚪", "🚶", "📐", "🔍", "🗣️"][i]}</span>${esc(s)}</li>`).join("")}</ol>
      <p class="tip">📱 ${t("tips")}</p>
      <div id="rec-warn"></div>
      <button class="btn rec" data-act="record" type="button"><span class="ico">⏺</span>${t("start")}</button>
      <p class="small muted" style="text-align:center">${t("camOnly")}</p>`);
  }

  function drawSending() {
    const done = rec.status === "done";
    const pct = done ? 100 : prog.total ? Math.round((prog.sent / prog.total) * 100) : 0;
    const mb = (n) => Math.round((n || 0) / 1048576);
    const msg = { offline: t("waitNet"), failed: t("failed"), notsetup: t("notSetUp"), expired: t("expiredSub"), sending: t("sending"), wait: t("sending") }[prog.state] || t("sending");
    view.innerHTML = (`${done ? `<div class="big-ok">✅</div><h1>${t("sent")}</h1><p>${t("sentSub")}</p>` : `<h1>${t("recorded")}</h1>`}
      <div class="card up">
        <div><b>${esc(rec.name)}</b> <span class="muted small">· ${fmtLen(rec.duration_s || 0)} ${t("min")}</span></div>
        <div class="small muted">${t("phone")}: ${esc(rec.device || "?")}${rec.width ? ` · ${t("res")}: ${rec.width}×${rec.height}${rec.frame_rate ? ` @ ${Math.round(rec.frame_rate)} fps` : ""}` : ""}</div>
        <div class="bar ${done ? "done" : ""}"><i style="width:${pct}%"></i></div>
        <div class="small">${done ? t("sent") : `${esc(msg)} ${prog.state === "sending" ? `${pct}% · ${mb(prog.sent)}/${mb(prog.total)} MB` : ""}`}</div>
        <div class="small photos-line" id="photo-line"></div>
        ${!done && (prog.state === "failed" || prog.state === "offline") ? `<button class="btn small ghost" data-act="retry">${t("retry")}</button>` : ""}
      </div>
      ${done ? (SHARED ? `<button class="btn ghost" data-act="again">${t("again")}</button>` : "") : `<p class="warn">${t("keepOpen")}</p>`}`);
    photoLine();
  }
  // "Photos: 2 of 3 sent" under the video's progress, and the keep-open warning while any wait.
  async function photoLine() {
    if (!rec || !window.MBWalk) return;
    const st = await window.MBWalk.stats((p) => p.rec_key === KEY && p.scope === "test");
    const el = view.querySelector("#photo-line"); if (!el || !st.total) return;
    el.textContent = "📷 " + window.MBWalk.W[lang].photosSent(st.sent, st.total);
    if (rec.status === "done" && st.sent + st.rejected < st.total && !view.querySelector(".warn")) el.insertAdjacentHTML("afterend", `<p class="warn">${t("keepOpen")}</p>`);
  }

  // ---------- Recording ----------
  const pickMime = () => {
    if (!window.MediaRecorder) return null;
    const c = ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
    return c.find((x) => MediaRecorder.isTypeSupported?.(x)) ?? "";
  };

  async function record() {
    const warn = $("#rec-warn"), nameMsg = $("#name-msg");
    const name = ($("#who").value || "").trim().replace(/\s+/g, " ");
    if (name.length < 2) { nameMsg.innerHTML = `<p class="warn">${t("nameNeed")}</p>`; $("#who").focus(); return; }
    localStorage.setItem("mb-test-name", name);
    const mime = pickMime();
    if (mime === null || !navigator.mediaDevices?.getUserMedia) { warn.innerHTML = `<p class="warn">${t("noRecorder")}</p>`; return; }
    if (!KEY && SHARED) {
      // This person's own test, made from the shared link with the name they typed.
      const btn = $("[data-act=record]"); if (btn) btn.disabled = true;
      try { KEY = (await api("shared_new", { name })).key; localStorage.setItem("mb-test-key", KEY); sessionStorage.removeItem("mb-test-fresh"); }
      catch (e) {
        if (btn) btn.disabled = false;
        warn.innerHTML = `<p class="warn">${e.status === 401 ? t("badLinkSub") : e.code === "BUSY" ? t("busy") : !navigator.onLine ? t("waitNet") : t("serverDown")}</p>`;
        return;
      }
    }
    try {
      const est = await navigator.storage?.estimate?.();
      if (est && est.quota - est.usage < 1e9) warn.innerHTML = `<p class="warn">${t("lowSpace")}</p>`;
      await navigator.storage?.persist?.();
    } catch { /* not available */ }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch { warn.innerHTML = `<p class="warn">${t("noCamera")}</p>`; return; }
    const track = stream.getVideoTracks()[0];
    const st = track?.getSettings?.() || {};
    let mr;
    try { mr = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: VIDEO_BPS, audioBitsPerSecond: 96_000 }); }
    catch { mr = new MediaRecorder(stream); }
    await dropChunks();
    rec = { key: KEY, name, mime: (mr.mimeType || mime || "video/webm").split(";")[0], started_at: new Date().toISOString(), status: "recording", bytes: 0, seq: 0,
      device: await deviceName(), camera: (track?.label || "").slice(0, 120), width: st.width || null, height: st.height || null, frame_rate: st.frameRate || null };
    await putRec(rec);

    // The same recording screen as a real visit (walkcam.js), with the same rooms.
    const recKey = KEY;
    const ui = window.MBWalk.overlay({
      stream, lang: () => lang, mode: "test", target: 0, hint: t("hint1"), stopLabel: t("stop"),
      scope: photoTransport.scope, owner: KEY, recKey,
      onStop: () => {
        sheet(`<h1>${t("sure")}</h1><p>${t("sureSub")}</p>
          <button class="btn" data-act="close" style="background:var(--green)">${t("noGo")}</button>
          <button class="btn ghost" id="really">${t("yesStop")}</button>
          <button class="btn ghost" id="redo" style="color:#b3261e;border-color:#b3261e">🗑️ ${t("redo")}</button>`);
        $("#really").onclick = () => finish(false);
        $("#redo").onclick = () => {
          sheet(`<h1>${t("redoSure")}</h1><p>${t("redoSub")}</p>
            <button class="btn" data-act="close" style="background:var(--green)">${t("redoNo")}</button>
            <button class="btn ghost" id="redo-yes" style="color:#b3261e;border-color:#b3261e">${t("redoYes")}</button>`);
          $("#redo-yes").onclick = () => finish(false, true);
        };
      },
      onPhoto: () => window.MBWalk.pump(photoTransport),
    });

    let lock = null;
    const getLock = async () => { try { lock = await navigator.wakeLock?.request("screen"); } catch { /* fine */ } };
    getLock();
    const onVis = () => { if (document.visibilityState === "visible") getLock(); };
    document.addEventListener("visibilitychange", onVis);
    const onLeave = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", onLeave);

    let saving = Promise.resolve();
    mr.ondataavailable = (e) => {
      if (!e.data || !e.data.size) return;
      const seq = rec.seq++; rec.bytes += e.data.size;
      saving = saving.then(() => putChunk(seq, e.data)).then(() => putRec(rec)).catch(() => {});
    };
    const t0 = Date.now();
    const secs = () => Math.floor((Date.now() - t0) / 1000);
    const tick = setInterval(() => {
      const s = secs();
      ui.clock(fmtLen(s));
      if (s === 20) ui.hint("🚶 " + t("hint2"));
    }, 500);
    mr.onerror = () => finish(false);
    track?.addEventListener?.("ended", () => finish(false));
    mr.start(4000);

    let ending = false;
    async function finish(auto, discard = false) {
      if (ending) return; ending = true;
      clearInterval(tick);
      await new Promise((res) => { mr.onstop = res; try { mr.stop(); } catch { res(); } });
      stream.getTracks().forEach((x) => x.stop());
      await saving;
      if (discard) {
        // Deleted to record again: nothing of it is sent, and the test can be recorded afresh.
        await dropChunks(); await dropRec(); await ui.settle?.();
        await window.MBWalk.discard(KEY, photoTransport);
        rec = null;
        document.removeEventListener("visibilitychange", onVis);
        window.removeEventListener("beforeunload", onLeave);
        try { await lock?.release(); } catch { /* fine */ }
        ui.close(); closeSheet();
        draw();
        return;
      }
      rec.duration_s = Math.round((Date.now() - t0) / 1000);
      rec.rooms = ui.marks.slice(0, 100);
      rec.status = "saved";
      await putRec(rec);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("beforeunload", onLeave);
      try { await lock?.release(); } catch { /* fine */ }
      await ui.settle?.(); ui.close(); closeSheet();
      reviewing = true;
      pump();
      await window.MBWalk.review({ lang, recKey, transport: photoTransport, onDone: () => { reviewing = false; drawSending(); } });
    }
  }

  // ---------- Photos taken during the test, sent as they're taken ----------
  let reviewing = false;
  const photoTransport = {
    scope: "test",
    async upload(p) {
      const meta = { test: true, client_id: p.client_id, rec_key: p.rec_key, room: p.room, kind: p.kind, at_s: p.at_s,
        taken_at: p.taken_at, width: p.width, height: p.height, note: p.note || "" };
      let r;
      try { r = await fetch(API, { method: "POST", headers: { "Content-Type": "image/jpeg", "x-mb-key": p.owner, "x-mb-photo": encodeURIComponent(JSON.stringify(meta)) }, body: p.blob }); }
      catch { throw new Error("network"); }
      const data = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error(data.error || String(r.status)); e.code = data.error; e.status = r.status; throw e; }
      return data;
    },
    note: (p) => photoApi(p.owner, "photo_note", { client_id: p.client_id, note: p.note || "" }),
    remove: (p) => photoApi(p.owner, "photo_remove", { client_id: p.client_id }),
    changed: () => { if (rec && !$(".cam") && !reviewing && rec.status !== "recording") drawSending(); },
  };
  async function photoApi(key, action, extra) {
    const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, test: true, action, ...extra }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || String(r.status)); e.code = data.error; e.status = r.status; throw e; }
    return data;
  }

  function sheet(html) {
    closeSheet();
    const s = document.createElement("div");
    s.className = "sheet"; s.id = "sheet";
    s.innerHTML = `<div class="in">${html}</div>`;
    document.body.appendChild(s);
  }
  const closeSheet = () => $("#sheet")?.remove();

  // ---------- Sending ----------
  let pumping = false, wake = null;
  const sleep = (ms) => new Promise((res) => { const h = setTimeout(res, ms); wake = () => { clearTimeout(h); res(); }; });
  const setProg = (state, sent = prog.sent, total = prog.total) => { prog = { state, sent, total }; if (!document?.body) return; if (!$(".cam")) drawSending(); };

  async function pump() {
    if (pumping) return; pumping = true;
    try {
      for (;;) {
        rec = await getRec();
        if (!rec || rec.status === "done" || rec.status === "recording") break;
        if (!navigator.onLine) { setProg("offline"); await sleep(60000); continue; }
        try { await send(); }
        catch (e) {
          if (e.status === 401) { say(`<h1>${t("badLink")}</h1><p>${t("badLinkSub")}</p>`); break; }
          if (e.code === "EXPIRED") { setProg("expired"); break; }
          if (e.code === "DONE") { rec.status = "done"; await putRec(rec); await dropChunks(); setProg("done"); break; }
          if (e.code === "NO_STORAGE") { setProg("notsetup"); await sleep(5 * 60000); continue; }
          setProg("failed"); await sleep(30000);
        }
      }
    } finally { pumping = false; }
  }

  const restart = async () => { rec.video_id = null; rec.parts = {}; rec.offset = 0; rec.upload_url = null; rec.via = "direct"; await putRec(rec); };
  async function send() {
    const blob = new Blob(await chunks(), { type: rec.mime });
    // Nothing was recorded (the camera stopped at once): start again.
    if (!blob.size) { await tx("recs", "readwrite", (st) => { st.delete(KEY); }); rec = null; draw(); return; }
    if (!rec.video_id) {
      const s = await api("start", { name: rec.name, mime: rec.mime, started_at: rec.started_at, bytes: blob.size,
        width: rec.width, height: rec.height, frame_rate: rec.frame_rate, device: rec.device, camera: rec.camera });
      rec.video_id = s.video_id; rec.part_size = s.part_size; rec.parts = {}; rec.status = "uploading";
      rec.mode = s.mode === "drive" ? "drive" : "s3"; rec.upload_url = s.upload_url || null; rec.offset = 0; rec.via = "direct";
      await putRec(rec);
    }
    const size = rec.part_size || 8 * 1024 * 1024;
    if (rec.mode === "drive") {
      if (rec.offset) {
        try { rec.offset = (await api("drive_state", { video_id: rec.video_id })).offset; }
        catch (e) { if (e.code === "NO_UPLOAD") await restart(); throw e; }
      }
      let misses = 0;
      while (rec.offset < blob.size) {
        const from = rec.offset, piece = blob.slice(from, Math.min(from + size, blob.size));
        const onProg = (x) => setProg("sending", from + x, blob.size);
        setProg("sending", from, blob.size);
        let next;
        if (rec.via !== "proxy" && rec.upload_url) {
          const a = await putDirect(rec.upload_url, piece, from, blob.size, onProg);
          if (a.gone) { await restart(); const e = new Error("NO_UPLOAD"); e.code = "NO_UPLOAD"; throw e; }
          next = a.offset ?? (await api("drive_state", { video_id: rec.video_id })).offset;
          if (next <= from) { if (++misses >= 2) { rec.via = "proxy"; await putRec(rec); } continue; }
        } else {
          try { next = (await putProxy(piece, from, onProg)).offset; }
          catch (e) { if (e.code === "NO_UPLOAD") await restart(); throw e; }
        }
        misses = 0; rec.offset = next; await putRec(rec);
      }
      try { await api("complete", { video_id: rec.video_id, bytes: blob.size, duration_s: rec.duration_s, rooms: rec.rooms || [] }); }
      catch (e) {
        if (e.code === "NOT_FINISHED") { rec.offset = Number(e.data?.offset) || 0; await putRec(rec); }
        if (e.code === "NO_UPLOAD" || e.code === "STORAGE_REFUSED") await restart();
        throw e;
      }
    } else {
      const total = Math.ceil(blob.size / size);
      const todo = []; for (let n = 1; n <= total; n++) if (!rec.parts[n]) todo.push(n);
      const sentBytes = () => Object.keys(rec.parts).reduce((a, n) => a + Math.min(size, blob.size - (n - 1) * size), 0);
      while (todo.length) {
        const batch = todo.splice(0, 4);
        let urls;
        try { urls = (await api("sign", { video_id: rec.video_id, parts: batch })).urls; }
        catch (e) { if (e.code === "NO_UPLOAD") await restart(); throw e; }
        for (const n of batch) {
          const base = sentBytes();
          rec.parts[n] = await putPart(urls[n], blob.slice((n - 1) * size, Math.min(n * size, blob.size)), (x) => setProg("sending", base + x, blob.size));
          await putRec(rec);
        }
      }
      try { await api("complete", { video_id: rec.video_id, parts: Object.entries(rec.parts).map(([n, etag]) => ({ n: Number(n), etag })), bytes: blob.size, duration_s: rec.duration_s, rooms: rec.rooms || [] }); }
      catch (e) { if (e.code === "NO_UPLOAD" || e.code === "STORAGE_REFUSED") await restart(); throw e; }
    }
    rec.status = "done"; await putRec(rec); await dropChunks();
    setProg("done", blob.size, blob.size);
  }

  function putDirect(url, piece, from, total, onProgress) {
    return new Promise((res) => {
      const x = new XMLHttpRequest();
      x.open("PUT", url); x.timeout = 10 * 60000;
      x.setRequestHeader("Content-Range", `bytes ${from}-${from + piece.size - 1}/${total}`);
      x.upload.onprogress = (e) => onProgress(e.loaded);
      x.onload = () => {
        if (x.status === 200 || x.status === 201) return res({ offset: total });
        if (x.status === 308) { const r = x.getResponseHeader("Range"), mm = r && r.match(/bytes=0-(\d+)/); return res({ offset: mm ? Number(mm[1]) + 1 : r === null ? null : 0 }); }
        if (x.status === 404 || x.status === 410) return res({ gone: true });
        res({ offset: null });
      };
      x.onerror = x.ontimeout = () => res({ offset: null });
      x.send(piece);
    });
  }
  function putProxy(piece, from, onProgress) {
    return new Promise((res, rej) => {
      const x = new XMLHttpRequest();
      x.open("POST", API); x.timeout = 10 * 60000;
      x.setRequestHeader("Content-Type", "application/octet-stream");
      x.setRequestHeader("x-mb-key", KEY); x.setRequestHeader("x-mb-test", "1");
      x.setRequestHeader("x-mb-video", rec.video_id); x.setRequestHeader("x-mb-offset", String(from));
      x.upload.onprogress = (e) => onProgress(e.loaded);
      x.onload = () => {
        let d = {}; try { d = JSON.parse(x.responseText); } catch { /* empty */ }
        if (x.status >= 200 && x.status < 300) return res(d);
        const e = new Error(d.error || String(x.status)); e.code = d.error; e.status = x.status; e.data = d; rej(e);
      };
      x.onerror = x.ontimeout = () => rej(new Error("network"));
      x.send(piece);
    });
  }
  async function putPart(url, part, onProgress) {
    for (let tryNo = 0; ; tryNo++) {
      try {
        return await new Promise((res, rej) => {
          const x = new XMLHttpRequest();
          x.open("PUT", url); x.timeout = 10 * 60000;
          x.upload.onprogress = (e) => onProgress(e.loaded);
          x.onload = () => { const etag = x.getResponseHeader("ETag"); if (x.status >= 200 && x.status < 300 && etag) res(etag.replace(/"/g, "")); else rej(new Error("part " + x.status)); };
          x.onerror = x.ontimeout = () => rej(new Error("network"));
          x.send(part);
        });
      } catch (e) {
        if (tryNo >= 4 || !navigator.onLine) throw e;
        await new Promise((r) => setTimeout(r, 2000 * 2 ** tryNo));
      }
    }
  }

  // ---------- Buttons ----------
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-act]");
    if (!a) return;
    const act = a.dataset.act;
    if (act === "record") record();
    else if (act === "close") closeSheet();
    else if (act === "home") home();
    else if (act === "retry") { wake?.(); pump(); window.MBWalk?.pump(photoTransport); }
    else if (act === "again") { forget(); sharedHome(); }
  });
  document.addEventListener("submit", (e) => { if (e.target.id === "name-form") { e.preventDefault(); record(); } });
  $("#lang").onclick = () => {
    if ($(".cam")) return;
    const typed = $("#who")?.value;
    lang = lang === "bn" ? "en" : "bn";
    document.documentElement.lang = lang;
    $("#lang").textContent = t("lang");
    if (typed != null) localStorage.setItem("mb-test-name", typed);
    if (rec && rec.status !== "recording") drawSending(); else if (info && info.can_record) draw(); else home();
  };
  const netBar = () => { const n = $("#net"); n.hidden = navigator.onLine; n.textContent = t("waitNet"); };
  window.addEventListener("online", () => { netBar(); wake?.(); pump(); window.MBWalk?.pump(photoTransport); });
  if (window.MBWalk) { window.MBWalk.tidy(); window.MBWalk.pump(photoTransport); setInterval(() => window.MBWalk.pump(photoTransport), 120000); }
  window.addEventListener("offline", netBar);

  (async () => {
    document.documentElement.lang = lang;
    $("#lang").textContent = t("lang");
    netBar();
    // A recording cut off by a closed tab still has its pieces: send what was saved.
    const r = KEY ? await getRec().catch(() => null) : null;
    if (r && r.status === "recording") { r.status = "saved"; r.duration_s ??= Math.round((Date.now() - Date.parse(r.started_at)) / 1000); await putRec(r); }
    await home();
    if (KEY) pump();
    setInterval(() => { wake?.(); pump(); }, 120000);
  })();
})();
