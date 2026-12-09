// mamaBARI owner dashboard, live mode: real accounts (Supabase Auth with Google or an
// emailed link), owners' places and bookings in the database, Razorpay Checkout for
// payment, and an admin area where the inspection video and summary are attached.
// Loaded instead of app.js when assets/config.js has a Supabase URL.
(function () {
  const C = window.MB_CONFIG, S = window.SERVICES, inr = window.inr;
  const sb = window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey, {
    auth: { flowType: "pkce", detectSessionInUrl: true, persistSession: true },
  });
  window.mbSupabase = sb;

  const view = document.getElementById("view");
  const sheetBg = document.getElementById("sheet-bg");
  const sheet = document.getElementById("sheet");
  const toastEl = document.getElementById("toast");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const svc = (id) => S.find((s) => s.id === id);
  const DASH_URL = location.origin + location.pathname;
  const SLOTS = ["9 am – 12 pm", "12 – 3 pm", "3 – 6 pm"];
  const KEY_KINDS = ["Building caretaker", "Neighbour", "Relative or friend", "Society office"];
  const FOCUS = ["Damp or seepage", "Taps and drains", "Electricals and meter", "Doors and locks", "Windows and balcony", "General cleanliness"];
  const STATUS = {
    awaiting_payment: ["Not paid yet", "grey"], paid: ["Paid · confirming time", "teal"], scheduled: ["Visit scheduled", "teal"],
    visited: ["Visited · report coming", "teal"], report_ready: ["Report ready", "green"], cancelled: ["Cancelled", "grey"],
  };
  const ICON = { ok: "✅", watch: "🟡", bad: "🔴" };

  let me = null;            // { user, profile }
  // Go to a screen; re-render when we're already there (hashchange wouldn't fire).
  const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
  let cache = null;         // { places, bookings, reports }

  // ---------- Small helpers ----------
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove("show"), 3200);
  }
  function setActive(name) {
    document.querySelectorAll("[data-view]").forEach((a) => a.classList.toggle("active", a.dataset.view === name));
  }
  const fmtDate = (d) => new Date(d + (String(d).length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const tag = (status) => { const [t, c] = STATUS[status] || [status, "grey"]; return `<span class="tag ${c}">${esc(t)}</span>`; };
  const initials = (name, email) => ((name || email || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("") || "?").toUpperCase();
  function minDate() { const d = new Date(Date.now() + 5.5 * 3600e3); d.setUTCDate(d.getUTCDate() + 2); return d.toISOString().slice(0, 10); }
  async function fnError(error) {
    try { const b = await error.context.json(); return b.error || error.message; } catch (e) { return error.message || "Something went wrong."; }
  }
  function loading(msg) { view.innerHTML = `<div class="card" style="text-align:center;padding:40px"><p class="muted" style="margin:0">${esc(msg || "Loading…")}</p></div>`; }

  // Mode bar: test keys say so; live keys hide the bar.
  const bar = document.querySelector(".demo-bar");
  if (C.mode === "live") bar.remove();
  else bar.innerHTML = "<strong>Test mode.</strong> Real sign-in, Razorpay test payments: no real money moves.";

  // ---------- Data ----------
  async function load(force) {
    if (cache && !force) return cache;
    const [places, bookings, reports] = await Promise.all([
      sb.from("properties").select("*").eq("owner_id", me.user.id).order("created_at"),
      sb.from("bookings").select("*").eq("owner_id", me.user.id).order("created_at", { ascending: false }),
      sb.from("reports").select("*"),
    ]);
    const err = places.error || bookings.error || reports.error;
    if (err) throw err;
    cache = { places: places.data, bookings: bookings.data, reports: reports.data };
    return cache;
  }
  const reportFor = (bookingId) => cache.reports.find((r) => r.booking_id === bookingId && r.published_at);
  const placeName = (id) => { const p = cache.places.find((x) => x.id === id); return p ? p.label : "Your place"; };

  function fillSidebar() {
    const p = me.profile || {};
    const name = p.full_name || me.user.email;
    document.getElementById("s-name").textContent = name;
    document.getElementById("s-loc").textContent = p.lives_in ? "Lives in " + p.lives_in : me.user.email;
    const ini = initials(p.full_name, me.user.email);
    document.getElementById("s-avatar").textContent = ini;
    document.getElementById("m-avatar").textContent = ini;
    const nav = document.getElementById("side-nav");
    if (!nav.querySelector('[data-view="account"]')) {
      nav.insertAdjacentHTML("beforeend", `<a href="#account" data-view="account">👤 Account</a>`);
      if (p.is_admin) nav.insertAdjacentHTML("beforeend", `<a href="#admin" data-view="admin">🛠 Admin</a>`);
    }
    const mAv = document.getElementById("m-avatar");
    mAv.style.cursor = "pointer";
    mAv.onclick = () => (location.hash = "#account");
  }

  // ---------- Sign in ----------
  function renderSignIn(next) {
    setActive("");
    document.body.classList.add("signed-out");
    view.innerHTML = `
      <div class="signin card">
        <h1>Sign in to mamaBARI</h1>
        <p class="muted">See your place, book an inspection and watch your videos. New here? Signing in makes your account.</p>
        <button class="btn btn-primary btn-block" data-act="google">Continue with Google</button>
        <div class="or"><span>or</span></div>
        <form id="email-form" novalidate>
          <label class="fld">Email<input type="email" name="email" autocomplete="email" placeholder="you@example.com" required></label>
          <button class="btn btn-accent btn-block" type="submit">Email me a sign-in link</button>
        </form>
        <p class="muted small" style="margin-top:14px">You can look around <a href="#services">our services</a> without signing in.</p>
      </div>`;
    sessionStorage.setItem("mb-next", next || "#home");
    document.getElementById("email-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = String(new FormData(e.target).get("email") || "").trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast("Please enter your email address."); return; }
      const btn = e.target.querySelector("button"); btn.disabled = true;
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: DASH_URL } });
      btn.disabled = false;
      if (error) { toast(error.message); return; }
      e.target.outerHTML = `<div class="demo-note">Check <b>${esc(email)}</b> for a sign-in link. Open it in this browser.</div>`;
    });
  }

  // ---------- Home ----------
  async function renderHome() {
    setActive("home");
    loading();
    await load();
    const p = me.profile || {};
    const first = (p.full_name || "").split(" ")[0];
    if (!cache.places.length) {
      view.innerHTML = `
        <div class="top-row"><div><h1>Welcome${first ? ", " + esc(first) : ""}</h1><p class="muted" style="margin:0">Start by telling us about your place in Kolkata.</p></div></div>
        ${placeForm()}`;
      wirePlaceForm();
      return;
    }
    const upcoming = cache.bookings.find((b) => ["awaiting_payment", "paid", "scheduled", "visited"].includes(b.status));
    const lastDone = cache.bookings.find((b) => reportFor(b.id));
    const lastReport = lastDone && reportFor(lastDone.id);
    view.innerHTML = `
      <div class="top-row">
        <div><h1>Good to see you${first ? ", " + esc(first) : ""}</h1><p class="muted" style="margin:0">${lastReport ? "Here's how your place looked at the last visit." : "Your place and bookings, in one spot."}</p></div>
        <a class="btn btn-accent" href="#services">Browse services</a>
      </div>
      ${cache.places.map((pl) => placeCard(pl, pl.id === (lastDone && lastDone.property_id) ? lastReport : null, lastDone)).join("")}
      <p style="margin:10px 0 0"><a class="small" href="#place/new">+ Add another place</a></p>

      <div class="section-title"><h2>Next inspection</h2></div>
      ${upcoming ? bookingRow(upcoming) : `<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap">
        <div><b>No inspection booked.</b><div class="muted small">Most owners check every 3 months, more often in the monsoon.</div></div>
        <a class="btn btn-primary" href="#service/inspection">Book an inspection</a></div>`}

      ${lastDone ? `<div class="section-title"><h2>Latest report</h2><a href="#inspections">All inspections →</a></div>${bookingRow(lastDone)}` : ""}

      <div class="section-title"><h2>Services for your place</h2><a href="#services">See all →</a></div>
      <div class="cat-grid">${S.slice(0, 4).map(card).join("")}</div>`;
    wireCardVideos(view);
  }

  function placeCard(pl, report, booking) {
    const findings = report && Array.isArray(report.findings) ? report.findings : [];
    const needs = findings.filter((f) => f.s !== "ok").length;
    return `<div class="card flat-card" style="margin-bottom:14px">
      <div class="info">
        <span class="tag grey">Your place</span>
        <h2 style="font-size:1.5rem;margin:10px 0 2px">${esc(pl.label)}</h2>
        <div class="muted">${esc([pl.locality, "Kolkata"].filter(Boolean).join(", "))}</div>
        <div class="kv">
          ${pl.details ? `<div><b>Type</b>${esc(pl.details)}</div>` : ""}
          ${pl.key_holder ? `<div><b>Key with</b>${esc(pl.key_holder)}</div>` : ""}
          <div><b>Last checked</b>${booking && report ? esc(fmtDate(booking.visit_date)) : "Not yet"}</div>
        </div>
        <a class="small" href="#place/${pl.id}">Edit details</a>
      </div>
      <div class="status">
        <div class="small" style="opacity:.8">Condition at last visit</div>
        ${report ? `<div class="big">${needs ? needs + (needs === 1 ? " thing needs" : " things need") + " attention" : "All fine"}</div>
          <ul class="health">${findings.map((f) => `<li><span><span class="dot ${f.s === "ok" ? "ok" : f.s === "bad" ? "bad" : "watch"}"></span>${esc(f.t)}</span></li>`).join("")}</ul>`
        : `<div class="big">No visit yet</div><p class="muted small">Your first inspection's findings will show here.</p>`}
      </div>
    </div>`;
  }

  function bookingRow(b) {
    const s = svc(b.service_id);
    return `<button class="insp-row" style="width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer" data-booking="${esc(b.ref)}">
      <div class="grow"><h4>${esc(fmtDate(b.visit_date))} · ${esc(b.time_slot)} IST</h4>
      <div class="muted small">${esc(s ? s.name : b.service_id)} · ${esc(placeName(b.property_id))} · Ref ${esc(b.ref)}</div></div>
      ${tag(b.status)}
    </button>`;
  }

  // ---------- Places ----------
  function placeForm(pl) {
    pl = pl || {};
    return `<form class="card form-sec" id="place-form" novalidate style="max-width:640px">
      <h3>${pl.id ? "Edit your place" : "Your place"}</h3>
      <label class="fld">Name it<input name="label" maxlength="120" value="${esc(pl.label)}" placeholder="e.g. Flat 2C, Green Park Apartments" required></label>
      <div class="row-2">
        <label class="fld">Area<input name="locality" maxlength="120" value="${esc(pl.locality)}" placeholder="e.g. Salt Lake"></label>
        <label class="fld">Type and floor<input name="details" maxlength="200" value="${esc(pl.details)}" placeholder="e.g. 2 BHK · 3rd floor"></label>
      </div>
      <label class="fld">Full address<textarea name="address" rows="2" maxlength="400" placeholder="Only our inspector sees this">${esc(pl.address)}</textarea></label>
      <label class="fld">Who usually holds the key<input name="key_holder" maxlength="120" value="${esc(pl.key_holder)}" placeholder="e.g. Building caretaker"></label>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">
        <button class="btn btn-primary" type="submit">${pl.id ? "Save changes" : "Save my place"}</button>
        ${pl.id ? `<a class="btn btn-accent" href="#home">Cancel</a>` : ""}
      </div>
    </form>`;
  }
  function wirePlaceForm(id) {
    document.getElementById("place-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const row = {};
      ["label", "locality", "details", "address", "key_holder"].forEach((k) => (row[k] = String(fd.get(k) || "").trim() || null));
      if (!row.label) { toast("Give your place a name, like its flat number and building."); return; }
      const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true;
      const res = id ? await sb.from("properties").update(row).eq("id", id) : await sb.from("properties").insert(row);
      btn.disabled = false;
      if (res.error) { toast("Couldn't save: " + res.error.message); return; }
      await load(true);
      toast(id ? "Saved." : "Your place is saved.");
      const next = sessionStorage.getItem("mb-after-place");
      sessionStorage.removeItem("mb-after-place");
      go(next || "#home");
    });
  }
  async function renderPlace(id) {
    setActive("home");
    loading();
    await load();
    const pl = id === "new" ? null : cache.places.find((p) => p.id === id);
    if (id !== "new" && !pl) { location.hash = "#home"; return; }
    view.innerHTML = `<a href="#home" class="small">← Back</a><div style="margin-top:12px">${placeForm(pl)}</div>`;
    wirePlaceForm(pl && pl.id);
  }

  // ---------- Services ----------
  let io;
  function wireCardVideos(root) {
    if (io) io.disconnect();
    const vids = root.querySelectorAll("video[data-preview]");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    vids.forEach((v) => {
      v.addEventListener("error", () => v.remove(), { once: true });
      const c = v.closest(".svc, .insp-row");
      if (c && !reduce) { c.addEventListener("mouseenter", () => v.play().catch(() => {})); c.addEventListener("mouseleave", () => v.pause()); }
    });
    if (!reduce && window.matchMedia("(hover: none)").matches && "IntersectionObserver" in window) {
      io = new IntersectionObserver((en) => en.forEach((e) => (e.isIntersecting ? e.target.play().catch(() => {}) : e.target.pause())), { threshold: 0.6 });
      vids.forEach((v) => io.observe(v));
    }
  }
  function card(s) {
    const soon = s.status === "soon";
    return `<button class="svc ${soon ? "soon" : ""}" data-open="${s.id}" aria-label="${esc(s.name)}: see details">
      <div class="media"><span class="emoji" aria-hidden="true">${s.emoji}</span>
        <video data-preview muted loop playsinline preload="metadata" src="${s.video}#t=0.5"></video>
        ${soon ? '<span class="tag grey">Coming soon</span>' : '<span class="tag green">Available</span>'}</div>
      <div class="body"><h3>${esc(s.name)}</h3><p>${esc(s.short)}</p>
        <div class="foot"><span>${soon ? '<span class="muted small" style="font-weight:600">Join the waitlist</span>' : inr(s.price)}</span><span style="color:var(--teal)">View →</span></div></div>
    </button>`;
  }
  function renderServices() {
    setActive("services");
    const avail = S.filter((s) => s.status === "available"), soon = S.filter((s) => s.status === "soon");
    view.innerHTML = `
      <div class="top-row"><div><h1>Services</h1><p class="muted" style="margin:0">Tap a service to watch what it looks like and read what's included.</p></div></div>
      <div class="section-title" style="margin-top:8px"><h2>Available now</h2></div>
      <div class="cat-grid">${avail.map(card).join("")}</div>
      <div class="section-title"><h2>Coming soon</h2><span class="muted small">Join a waitlist to hear first</span></div>
      <div class="cat-grid">${soon.map(card).join("")}</div>`;
    wireCardVideos(view);
  }

  // ---------- Sheets ----------
  function openSheet(html) {
    sheet.innerHTML = html;
    sheetBg.classList.add("open");
    document.body.style.overflow = "hidden";
    const v = sheet.querySelector("video[autoplay]");
    if (v) v.play().catch(() => {});
    sheet.scrollTop = 0;
    const closeBtn = [...sheet.querySelectorAll(".close")].find((b) => b.offsetParent !== null);
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }
  function closeSheet() {
    sheetBg.classList.remove("open");
    sheet.querySelectorAll("video").forEach((v) => v.pause());
    sheet.innerHTML = "";
    document.body.style.overflow = "";
  }
  function serviceSheet(id) {
    const s = svc(id);
    if (!s) return;
    const soon = s.status === "soon";
    openSheet(`
      <button class="close out" data-act="close" aria-label="Close">✕</button>
      <div class="vid"><button class="close in-vid" data-act="close" aria-label="Close">✕</button>
        <span class="live">▶ Preview</span>
        <video autoplay muted loop playsinline preload="auto" src="${s.video}"></video>
        <div class="caption">${esc(s.caption)}</div></div>
      <div class="txt">
        ${soon ? '<span class="tag grey">Coming soon</span>' : '<span class="tag green">Available in Kolkata</span>'}
        <h2 id="sheet-title" style="margin-top:10px">${esc(s.name)}</h2>
        ${soon ? "" : `<div class="price-line"><b>${inr(s.price)}</b><span class="muted small">per visit · ${esc(s.duration)}</span></div>`}
        <p>${esc(s.description)}</p>
        <h4>What's included</h4>
        <ul class="check-list">${s.includes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        ${s.notIncluded ? `<h4>Not included</h4><p class="muted small">${esc(s.notIncluded)}</p>` : ""}
        <div class="cta">${soon
          ? `<button class="btn btn-primary btn-block" data-act="waitlist" data-id="${s.id}">Tell me when it launches</button>`
          : `<a class="btn btn-primary btn-block" href="#book/${s.id}">Book · ${inr(s.price)}</a>`}</div>
      </div>`);
  }

  // ---------- Booking and payment ----------
  async function renderBook(id) {
    const s = svc(id);
    if (!s || s.status !== "available") { location.hash = "#services"; return; }
    setActive("services");
    loading();
    await load();
    if (!cache.places.length) {
      sessionStorage.setItem("mb-after-place", "#book/" + id);
      view.innerHTML = `<div class="top-row"><div><h1>First, your place</h1><p class="muted" style="margin:0">Tell us which place to inspect, then pick a time.</p></div></div>${placeForm()}`;
      wirePlaceForm();
      return;
    }
    view.innerHTML = `
      <a href="#service/${s.id}" class="small">← Back to ${esc(s.name)}</a>
      <div class="top-row" style="margin-top:10px"><div><h1>Book: ${esc(s.name)}</h1><p class="muted" style="margin:0">Takes about a minute. Times are Kolkata time (IST).</p></div></div>
      <form class="book-layout" id="book-form" novalidate>
        <div>
          <div class="card form-sec"><h3>1. Which place</h3>
            <label class="fld">Place<select name="property_id">${cache.places.map((p) => `<option value="${p.id}">${esc(p.label)}${p.locality ? ", " + esc(p.locality) : ""}</option>`).join("")}</select></label>
            <a class="small" href="#place/new" data-after="#book/${s.id}">+ Add another place</a></div>
          <div class="card form-sec"><h3>2. When</h3>
            <div class="row-2">
              <label class="fld">Visit date<input type="date" name="visit_date" min="${minDate()}" value="${minDate()}" required></label>
              <label class="fld">Time slot (IST)<select name="time_slot">${SLOTS.map((t) => `<option>${t}</option>`).join("")}</select></label>
            </div></div>
          <div class="card form-sec"><h3>3. Getting in</h3>
            <div class="chips" role="radiogroup" aria-label="Who holds the key">
              ${KEY_KINDS.map((k, n) => `<label class="chip"><input type="radio" name="key_holder_kind" value="${k}" ${n === 0 ? "checked" : ""}><span>${k}</span></label>`).join("")}</div>
            <div class="row-2" style="margin-top:14px">
              <label class="fld">Their name<input name="key_contact_name" maxlength="80" placeholder="e.g. Bikash da" required></label>
              <label class="fld">Their phone<input name="key_contact_phone" type="tel" maxlength="20" placeholder="+91 …" required></label>
            </div></div>
          <div class="card form-sec"><h3>4. Anything to look at closely?</h3>
            <div class="chips">${FOCUS.map((f) => `<label class="chip"><input type="checkbox" name="focus" value="${f}"><span>${f}</span></label>`).join("")}</div>
            <label class="fld" style="margin-top:14px">Notes for the inspector (optional)<textarea name="notes" rows="3" maxlength="1000" placeholder="e.g. Please check the bedroom 2 damp patch again"></textarea></label></div>
          <div class="card form-sec"><h3>5. Your summary</h3>
            <label class="fld">Language<select name="summary_language"><option>English</option><option>Bengali</option><option>Hindi</option></select></label></div>
        </div>
        <div class="card summary">
          <h3 style="font-family:var(--font);font-weight:700">Order summary</h3>
          <div class="line"><span>${esc(s.name)}</span><span>${inr(s.price)}</span></div>
          <div class="line"><span>Taxes</span><span class="muted">included</span></div>
          <div class="line total"><span>Total</span><span>${inr(s.price)}</span></div>
          <button class="btn btn-primary btn-block" type="submit">Pay ${inr(s.price)}</button>
          <p class="muted small" style="margin:10px 0 0">Secure payment by Razorpay: UPI, cards (Indian and international) and netbanking.${C.mode === "live" ? "" : " Test mode: no real money moves."}</p>
        </div>
      </form>`;
    const form = document.getElementById("book-form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const body = {
        service_id: s.id, property_id: fd.get("property_id"), visit_date: fd.get("visit_date"), time_slot: fd.get("time_slot"),
        key_holder_kind: fd.get("key_holder_kind"), key_contact_name: String(fd.get("key_contact_name") || "").trim(),
        key_contact_phone: String(fd.get("key_contact_phone") || "").trim(), focus: fd.getAll("focus"),
        notes: String(fd.get("notes") || "").trim(), summary_language: fd.get("summary_language"),
      };
      if (!body.key_contact_name || !body.key_contact_phone) {
        toast("Please add the key holder's name and phone.");
        form.querySelector(`[name="${body.key_contact_name ? "key_contact_phone" : "key_contact_name"}"]`).focus();
        return;
      }
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true; btn.textContent = "Starting payment…";
      await pay(body, () => { btn.disabled = false; btn.textContent = "Pay " + inr(s.price); });
    });
  }

  // Creates (or reuses) the order, opens Razorpay Checkout, then confirms on the server.
  async function pay(body, done) {
    const { data, error } = await sb.functions.invoke("create-order", { body });
    if (error) {
      const msg = await fnError(error);
      toast(msg);
      done && done();
      try { const b = await error.context.clone().json(); if (b.ref) { await load(true); location.hash = "#booking/" + b.ref; } } catch (e) {}
      return;
    }
    await load(true);
    if (!window.Razorpay) { toast("The payment window didn't load. Check your connection and try again."); location.hash = "#booking/" + data.ref; return; }
    const rz = new window.Razorpay({
      key: data.key_id,
      order_id: data.order_id,
      amount: data.amount,
      currency: data.currency,
      name: "mamaBARI",
      description: "Inspection video · " + data.ref,
      prefill: data.prefill,
      notes: { ref: data.ref },
      theme: { color: "#ffc20e" },
      handler: async (resp) => {
        loading("Confirming your payment…");
        const v = await sb.functions.invoke("verify-payment", { body: resp });
        if (v.error) toast(await fnError(v.error));
        await load(true);
        location.hash = "#booking/" + data.ref + (v.error ? "" : "/paid");
      },
      modal: { ondismiss: () => { done && done(); toast("Payment not finished. Your booking is saved; you can pay from it."); location.hash = "#booking/" + data.ref; } },
    });
    rz.on("payment.failed", (r) => toast("Payment failed: " + ((r.error && r.error.description) || "please try again.")));
    rz.open();
  }

  // ---------- Inspections and one booking ----------
  async function renderInspections() {
    setActive("inspections");
    loading();
    await load();
    view.innerHTML = `
      <div class="top-row"><div><h1>Inspections</h1><p class="muted" style="margin:0">Every visit, with its video and summary.</p></div>
      <a class="btn btn-primary" href="#service/inspection">Book a new one</a></div>
      ${cache.bookings.length ? cache.bookings.map(bookingRow).join("") : `<div class="card"><p class="muted" style="margin:0">No bookings yet.</p></div>`}`;
  }

  // Turns a pasted YouTube or Google Drive link into an embeddable player address.
  function embedFor(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== "https:") return null;
      const yt = u.hostname.replace(/^www\.|^m\./, "");
      let id = null;
      if (yt === "youtu.be") id = u.pathname.slice(1);
      if (yt === "youtube.com") id = u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/) || [])[1];
      if (id && /^[\w-]{6,20}$/.test(id)) return "https://www.youtube-nocookie.com/embed/" + id;
      const dm = u.hostname === "drive.google.com" && u.pathname.match(/^\/file\/d\/([\w-]+)/);
      if (dm) return "https://drive.google.com/file/d/" + dm[1] + "/preview";
    } catch (e) {}
    return null;
  }
  async function videoBlock(rep) {
    if (rep.video_path) {
      const { data } = await sb.storage.from("inspection-videos").createSignedUrl(rep.video_path, 3600);
      if (data) return `<div class="video-box"><video controls playsinline preload="metadata" src="${esc(data.signedUrl)}"></video></div>`;
    }
    if (rep.video_url) {
      const em = embedFor(rep.video_url);
      if (em) return `<div class="video-box"><iframe src="${esc(em)}" title="Inspection video" allow="fullscreen; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>`;
      if (/^https:\/\//.test(rep.video_url)) return `<a class="btn btn-accent" href="${esc(rep.video_url)}" target="_blank" rel="noopener noreferrer">Watch the video</a>`;
    }
    return "";
  }

  async function renderBooking(ref, justPaid) {
    setActive("inspections");
    loading();
    await load();
    const b = cache.bookings.find((x) => x.ref === ref);
    if (!b) { toast("Booking not found."); location.hash = "#inspections"; return; }
    const s = svc(b.service_id), rep = reportFor(b.id);
    const steps = [
      ["Paid", b.status !== "awaiting_payment" && b.status !== "cancelled", b.paid_at ? fmtDate(b.paid_at.slice(0, 10)) : ""],
      ["Time confirmed with " + (b.key_contact_name || "the key holder"), ["scheduled", "visited", "report_ready"].includes(b.status), ""],
      ["Visit" + (b.inspector_name ? " by " + b.inspector_name : ""), ["visited", "report_ready"].includes(b.status), fmtDate(b.visit_date) + ", " + b.time_slot + " IST"],
      ["Video and " + (b.summary_language || "English") + " summary", b.status === "report_ready", "Within 48 hours of the visit"],
    ];
    view.innerHTML = `
      <a href="#inspections" class="small">← All inspections</a>
      ${justPaid ? `<div class="confirm" style="margin-top:14px"><div class="tick">✓</div><h1 style="font-size:1.9rem">Booked and paid</h1><p class="muted">Ref ${esc(b.ref)} · ${inr(b.amount_paise / 100)}</p></div>` : ""}
      <div class="top-row" style="margin-top:12px"><div><h1>${esc(s ? s.name : "Booking")}</h1>
        <p class="muted" style="margin:0">${esc(placeName(b.property_id))} · ${esc(fmtDate(b.visit_date))}, ${esc(b.time_slot)} IST · Ref ${esc(b.ref)}</p></div>${tag(b.status)}</div>
      ${b.status === "awaiting_payment" ? `<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;border-color:var(--teal)">
        <div><b>Not paid yet.</b><div class="muted small">We'll set up the visit once it's paid.</div></div>
        <button class="btn btn-primary" data-act="pay" data-ref="${esc(b.ref)}">Pay ${inr(b.amount_paise / 100)}</button></div>` : ""}
      ${rep ? `<div class="card report-card">
          <div id="vid-slot"></div>
          <h2 style="font-size:1.5rem;margin:16px 0 6px">${esc(rep.headline || "Inspection summary")}</h2>
          ${(rep.findings || []).map((f) => `<div class="finding"><span>${ICON[f.s] || "•"}</span><span>${esc(f.t)}</span></div>`).join("")}
          ${rep.summary ? `<div class="report-text">${esc(rep.summary).replace(/\n/g, "<br>")}</div>` : ""}
          <div style="margin-top:16px"><a class="btn btn-primary" href="#service/inspection">Book the next check</a></div>
        </div>`
      : b.status !== "cancelled" && b.status !== "awaiting_payment" ? `<ul class="timeline card" style="padding:20px 20px 20px 44px">${steps.map(([t, done, sub]) => `<li class="${done ? "done" : ""}"><b>${done ? "✓ " : ""}${esc(t)}</b>${sub ? `<div class="muted small">${esc(sub)}</div>` : ""}</li>`).join("")}</ul>` : ""}
      <div class="card" style="margin-top:14px"><div class="kv" style="margin-top:0">
        <div><b>Key with</b>${esc(b.key_contact_name || "—")}${b.key_holder_kind ? " (" + esc(b.key_holder_kind.toLowerCase()) + ")" : ""}</div>
        <div><b>Their phone</b>${esc(b.key_contact_phone || "—")}</div>
        <div><b>Look closely at</b>${esc((b.focus || []).join(", ") || "Everything")}</div>
        <div><b>Notes</b>${esc(b.notes || "—")}</div>
      </div></div>`;
    if (rep) { const slot = document.getElementById("vid-slot"); slot.innerHTML = await videoBlock(rep); }
  }

  // ---------- Account ----------
  async function renderAccount() {
    setActive("account");
    const p = me.profile || {};
    view.innerHTML = `
      <div class="top-row"><div><h1>Account</h1><p class="muted" style="margin:0">Signed in as ${esc(me.user.email)}</p></div></div>
      <form class="card form-sec" id="acct-form" style="max-width:640px" novalidate>
        <label class="fld">Your name<input name="full_name" maxlength="120" value="${esc(p.full_name)}" autocomplete="name"></label>
        <div class="row-2">
          <label class="fld">Phone or WhatsApp<input name="phone" type="tel" maxlength="20" value="${esc(p.phone)}" placeholder="+1 …" autocomplete="tel"></label>
          <label class="fld">Where you live<input name="lives_in" maxlength="80" value="${esc(p.lives_in)}" placeholder="e.g. New Jersey, USA"></label>
        </div>
        <button class="btn btn-primary" type="submit">Save</button>
      </form>
      <button class="btn btn-accent" data-act="signout" style="margin-top:14px">Sign out</button>`;
    document.getElementById("acct-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target), row = {};
      ["full_name", "phone", "lives_in"].forEach((k) => (row[k] = String(fd.get(k) || "").trim() || null));
      const { data, error } = await sb.from("profiles").update(row).eq("id", me.user.id).select().single();
      if (error) { toast("Couldn't save: " + error.message); return; }
      me.profile = data; fillSidebar(); toast("Saved.");
    });
  }

  // ---------- Admin: every booking, and the report editor ----------
  async function renderAdmin() {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    loading();
    const { data, error } = await sb.from("bookings")
      .select("ref, status, visit_date, time_slot, service_id, created_at, profiles(full_name, email), properties(label, locality)")
      .order("visit_date", { ascending: true });
    if (error) { view.innerHTML = `<div class="card">${esc(error.message)}</div>`; return; }
    const groups = [
      ["To schedule", ["paid"]], ["Upcoming visits", ["scheduled"]], ["Reports to write", ["visited"]],
      ["Report sent", ["report_ready"]], ["Not paid", ["awaiting_payment"]], ["Cancelled", ["cancelled"]],
    ];
    view.innerHTML = `<div class="top-row"><div><h1>Admin</h1><p class="muted" style="margin:0">Every booking. Open one to schedule it or attach the video and your summary.</p></div></div>
      ${groups.map(([title, st]) => {
        const rows = data.filter((b) => st.includes(b.status));
        if (!rows.length) return "";
        return `<div class="section-title"><h2>${title}</h2><span class="muted small">${rows.length}</span></div>
          ${rows.map((b) => `<a class="insp-row" href="#admin/${esc(b.ref)}" style="text-decoration:none;color:inherit">
            <div class="grow"><h4>${esc(fmtDate(b.visit_date))} · ${esc(b.time_slot)} · ${esc(b.ref)}</h4>
            <div class="muted small">${esc((b.profiles && (b.profiles.full_name || b.profiles.email)) || "")} · ${esc(b.properties ? b.properties.label + (b.properties.locality ? ", " + b.properties.locality : "") : "")}</div></div>
            ${tag(b.status)}</a>`).join("")}`;
      }).join("") || `<div class="card"><p class="muted" style="margin:0">No bookings yet.</p></div>`}`;
  }

  async function renderAdminBooking(ref) {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    loading();
    const { data: b, error } = await sb.from("bookings")
      .select("*, profiles(full_name, email, phone, lives_in), properties(label, locality, address, details, key_holder)")
      .eq("ref", ref).maybeSingle();
    if (error || !b) { toast("Booking not found."); location.hash = "#admin"; return; }
    const { data: rep } = await sb.from("reports").select("*").eq("booking_id", b.id).maybeSingle();
    const r = rep || { findings: [] };
    const o = b.profiles || {}, pl = b.properties || {};
    view.innerHTML = `
      <a href="#admin" class="small">← All bookings</a>
      <div class="top-row" style="margin-top:12px"><div><h1>${esc(b.ref)}</h1>
        <p class="muted" style="margin:0">${esc(fmtDate(b.visit_date))}, ${esc(b.time_slot)} IST · ${inr(b.amount_paise / 100)}${b.razorpay_payment_id ? " · " + esc(b.razorpay_payment_id) : ""}</p></div>${tag(b.status)}</div>
      <div class="card"><div class="kv" style="margin-top:0">
        <div><b>Owner</b>${esc(o.full_name || "—")}<br>${esc(o.email || "")}${o.phone ? "<br>" + esc(o.phone) : ""}${o.lives_in ? "<br>Lives in " + esc(o.lives_in) : ""}</div>
        <div><b>Place</b>${esc(pl.label || "")}${pl.details ? "<br>" + esc(pl.details) : ""}<br>${esc(pl.address || pl.locality || "")}</div>
        <div><b>Key</b>${esc(b.key_contact_name || "—")} (${esc((b.key_holder_kind || "").toLowerCase())})<br>${esc(b.key_contact_phone || "")}</div>
        <div><b>Look closely at</b>${esc((b.focus || []).join(", ") || "Everything")}${b.notes ? "<br>“" + esc(b.notes) + "”" : ""}<br>Summary in ${esc(b.summary_language || "English")}</div>
      </div></div>

      <form class="card form-sec" id="sched-form" style="margin-top:14px" novalidate>
        <h3>Visit</h3>
        <div class="row-2">
          <label class="fld">Status<select name="status">${["awaiting_payment", "paid", "scheduled", "visited", "report_ready", "cancelled"].map((s) => `<option value="${s}" ${s === b.status ? "selected" : ""}>${esc(STATUS[s][0])}</option>`).join("")}</select></label>
          <label class="fld">Inspector<input name="inspector_name" maxlength="80" value="${esc(b.inspector_name)}" placeholder="e.g. R. Das"></label>
        </div>
        <div class="row-2">
          <label class="fld">Visit date<input type="date" name="visit_date" value="${esc(b.visit_date)}"></label>
          <label class="fld">Time slot<select name="time_slot">${SLOTS.map((t) => `<option ${t === b.time_slot ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        </div>
        <button class="btn btn-accent" type="submit">Save visit</button>
      </form>

      <form class="card form-sec" id="report-form" style="margin-top:14px" novalidate>
        <h3>Report ${r.published_at ? '<span class="tag green" style="margin-left:6px">Published</span>' : '<span class="tag grey" style="margin-left:6px">Draft</span>'}</h3>
        <label class="fld">Headline<input name="headline" maxlength="160" value="${esc(r.headline)}" placeholder="e.g. Mostly fine. One damp patch to watch."></label>
        <div class="fld" style="margin-bottom:6px">Findings</div>
        <div id="findings">${(r.findings || []).map(findingRow).join("")}</div>
        <button class="btn btn-accent" type="button" data-act="add-finding" style="margin:6px 0 14px">+ Add a finding</button>
        <label class="fld">Your summary<textarea name="summary" rows="7" maxlength="6000" placeholder="What you saw, what to watch, what to fix, in plain words.">${esc(r.summary)}</textarea></label>
        <h4 style="margin:16px 0 6px">Video</h4>
        <div id="video-now" class="muted small">${r.video_path ? "Uploaded file: " + esc(r.video_path.split("/").pop()) : r.video_url ? "Link: " + esc(r.video_url) : "No video yet."}</div>
        <div class="row-2" style="margin-top:10px">
          <label class="fld">Upload a file (up to 50 MB)<input type="file" name="video_file" accept="video/mp4,video/quicktime,video/webm"></label>
          <label class="fld">Or paste a link (unlisted YouTube or Google Drive)<input name="video_url" type="url" value="${esc(r.video_url)}" placeholder="https://youtu.be/…"></label>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px">
          <button class="btn btn-accent" type="submit" data-publish="0">Save draft</button>
          <button class="btn btn-primary" type="submit" data-publish="1">${r.published_at ? "Update published report" : "Publish to owner"}</button>
          ${r.published_at ? `<button class="btn btn-ghost" type="submit" data-publish="-1">Unpublish</button>` : ""}
        </div>
        <p class="muted small" style="margin:10px 0 0">The owner sees the report only after you publish it.</p>
      </form>`;

    document.getElementById("sched-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const patch = { status: fd.get("status"), inspector_name: String(fd.get("inspector_name") || "").trim() || null, visit_date: fd.get("visit_date"), time_slot: fd.get("time_slot") };
      const { error: err } = await sb.from("bookings").update(patch).eq("id", b.id);
      if (err) { toast("Couldn't save: " + err.message); return; }
      toast("Visit saved."); renderAdminBooking(ref);
    });

    const form = document.getElementById("report-form");
    let submitter = null;
    form.querySelectorAll("button[type=submit]").forEach((btn) => btn.addEventListener("click", () => (submitter = btn)));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const publish = Number((submitter || {}).dataset ? submitter.dataset.publish : 0);
      const fd = new FormData(form);
      const findings = [...form.querySelectorAll(".f-row")].map((row) => ({
        s: row.querySelector("select").value, t: row.querySelector("input").value.trim(),
      })).filter((f) => f.t);
      const url = String(fd.get("video_url") || "").trim();
      if (url && !/^https:\/\//.test(url)) { toast("The video link should start with https://"); return; }
      const row = { booking_id: b.id, headline: String(fd.get("headline") || "").trim() || null, summary: String(fd.get("summary") || "").trim() || null, findings, video_url: url || null };
      const file = fd.get("video_file");
      form.querySelectorAll("button").forEach((x) => (x.disabled = true));
      try {
        if (file && file.size) {
          if (file.size > 50 * 1024 * 1024) throw new Error("That file is over 50 MB. Use an unlisted YouTube or Drive link instead.");
          toast("Uploading the video…");
          const safe = file.name.replace(/[^\w.-]+/g, "_").slice(-80);
          const path = `${b.id}/${Date.now()}-${safe}`;
          const up = await sb.storage.from("inspection-videos").upload(path, file, { contentType: file.type || "video/mp4" });
          if (up.error) throw up.error;
          row.video_path = path;
          row.video_url = null;
        } else if (url) {
          row.video_path = null;
        }
        if (publish === 1) {
          if (!row.headline && !row.summary && !findings.length) throw new Error("Add a headline, findings or a summary before publishing.");
          row.published_at = r.published_at || new Date().toISOString();
        }
        if (publish === -1) row.published_at = null;
        const { error: err } = await sb.from("reports").upsert(row);
        if (err) throw err;
        if (publish === -1 && b.status === "report_ready") await sb.from("bookings").update({ status: "visited" }).eq("id", b.id);
        toast(publish === 1 ? "Published. The owner can see it now." : publish === -1 ? "Unpublished." : "Draft saved.");
        renderAdminBooking(ref);
      } catch (err) {
        toast(err.message || "Couldn't save the report.");
        form.querySelectorAll("button").forEach((x) => (x.disabled = false));
      }
    });
  }
  function findingRow(f) {
    f = f || { s: "ok", t: "" };
    return `<div class="f-row">
      <select aria-label="How it looks">${[["ok", "✅ Fine"], ["watch", "🟡 Watch"], ["bad", "🔴 Fix"]].map(([v, l]) => `<option value="${v}" ${v === f.s ? "selected" : ""}>${l}</option>`).join("")}</select>
      <input maxlength="300" value="${esc(f.t)}" placeholder="e.g. Bedroom 2: damp patch on the north wall" aria-label="Finding">
      <button type="button" class="btn btn-ghost" data-act="del-finding" aria-label="Remove">✕</button></div>`;
  }

  // ---------- Router ----------
  const PUBLIC = ["services", "service"];
  async function route() {
    const [name, arg, extra] = location.hash.replace(/^#/, "").split("/");
    if (sheetBg.classList.contains("open")) closeSheet();
    if (!me && !PUBLIC.includes(name)) { renderSignIn(location.hash); return; }
    document.body.classList.remove("signed-out");
    try {
      switch (name) {
        case "services": renderServices(); break;
        case "service": renderServices(); serviceSheet(arg); break;
        case "book": await renderBook(arg); break;
        case "inspections": await renderInspections(); break;
        case "booking": await renderBooking(arg, extra === "paid"); break;
        case "place": await renderPlace(arg); break;
        case "account": await renderAccount(); break;
        case "admin": arg ? await renderAdminBooking(arg) : await renderAdmin(); break;
        default: await renderHome();
      }
    } catch (err) {
      view.innerHTML = `<div class="card"><b>Something went wrong.</b><p class="muted small">${esc(err.message || err)}</p><button class="btn btn-accent" data-act="reload">Try again</button></div>`;
    }
    if (!sheetBg.classList.contains("open")) window.scrollTo(0, 0);
  }

  // ---------- Events ----------
  document.addEventListener("click", async (e) => {
    const open = e.target.closest("[data-open]");
    if (open) { location.hash = "#service/" + open.dataset.open; return; }
    const bk = e.target.closest("[data-booking]");
    if (bk) { location.hash = "#booking/" + bk.dataset.booking; return; }
    const after = e.target.closest("[data-after]");
    if (after) sessionStorage.setItem("mb-after-place", after.dataset.after);
    const act = e.target.closest("[data-act]");
    if (!act) return;
    const a = act.dataset.act;
    if (a === "close") location.hash = "#services";
    if (a === "google") {
      const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: DASH_URL } });
      if (error) toast(error.message);
    }
    if (a === "signout") { await sb.auth.signOut(); location.hash = ""; location.reload(); }
    if (a === "reload") { cache = null; route(); }
    if (a === "pay") { act.disabled = true; await pay({ retry_ref: act.dataset.ref }, () => (act.disabled = false)); }
    if (a === "add-finding") document.getElementById("findings").insertAdjacentHTML("beforeend", findingRow());
    if (a === "del-finding") act.closest(".f-row").remove();
    if (a === "waitlist") {
      if (!me) { sessionStorage.setItem("mb-next", location.hash); location.hash = "#home"; toast("Sign in and we'll note your interest."); return; }
      const { error } = await sb.from("waitlist").upsert({ service_id: act.dataset.id });
      toast(error ? "Couldn't add you: " + error.message : "Done. We'll tell you when “" + svc(act.dataset.id).name + "” launches.");
    }
  });
  sheetBg.addEventListener("click", (e) => { if (e.target === sheetBg) sheet.querySelector(".close").click(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetBg.classList.contains("open")) sheet.querySelector(".close").click(); });
  window.addEventListener("hashchange", route);

  // ---------- Start ----------
  async function setUser(user) {
    if (!user) { me = null; cache = null; return; }
    if (me && me.user.id === user.id) return;
    const { data: profile } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    me = { user, profile };
    cache = null;
    fillSidebar();
  }
  (async function start() {
    loading();
    const { data } = await sb.auth.getSession();
    await setUser(data.session && data.session.user);
    // Back from Google or an emailed link: drop ?code=… from the address and go where they were heading.
    if (location.search.includes("code=") || location.search.includes("error")) {
      const q = new URLSearchParams(location.search);
      if (q.get("error_description")) toast(q.get("error_description"));
      const next = sessionStorage.getItem("mb-next") || "#home";
      sessionStorage.removeItem("mb-next");
      history.replaceState(null, "", location.pathname + (location.hash || next));
    }
    sb.auth.onAuthStateChange((evt, session) => {
      if (evt === "SIGNED_IN" || evt === "SIGNED_OUT") setTimeout(async () => { await setUser(session && session.user); route(); }, 0);
    });
    route();
  })();
})();
