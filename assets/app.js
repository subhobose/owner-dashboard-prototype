// Owner dashboard prototype: hash routing, service catalogue with video previews,
// demo booking form. No data leaves the browser; demo bookings live in localStorage.
(function () {
  const S = window.SERVICES, O = window.OWNER, inr = window.inr;
  const view = document.getElementById("view");
  const sheetBg = document.getElementById("sheet-bg");
  const sheet = document.getElementById("sheet");
  const toastEl = document.getElementById("toast");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const svc = (id) => S.find((s) => s.id === id);
  const BOOK_KEY = "bari-demo-bookings";
  const bookings = () => { try { return JSON.parse(localStorage.getItem(BOOK_KEY)) || []; } catch (e) { return []; } };
  const saveBooking = (b) => localStorage.setItem(BOOK_KEY, JSON.stringify([b, ...bookings()]));
  // Sample pricing for the sample flat: first 5 inspections ₹1,499, then
  // (₹500 + ₹200 a room + ₹0.50 a sq ft) × a value step, never below ₹1,499. The real numbers come from the server.
  function demoPrice(s) {
    const done = (window.OWNER.inspections || []).length + bookings().length, n = done + 1;
    const ord = (k) => k + (["th", "st", "nd", "rd"][(k % 100 - 20) % 10] || ["th", "st", "nd", "rd"][k % 100] || "th");
    const rooms = 6, sqft = 1050, rate = 17500, value = sqft * rate;
    const sub = 500 + 200 * rooms + 0.5 * sqft, step = value < 5e6 ? 1 : value <= 1.5e7 ? 1.2 : 1.5;
    const MIN = 1499, worked = Math.round(sub * step), after = Math.max(worked, MIN), intro = n <= 5, price = intro ? s.price : after;
    const lines = `
      <div class="line"><span>Base</span><span>₹500</span></div>
      <div class="line"><span>${rooms} rooms × ₹200</span><span>${inr(200 * rooms)}</span></div>
      <div class="line"><span>${sqft.toLocaleString("en-IN")} sq ft × ₹0.50</span><span>${inr(sqft / 2)}</span></div>
      <div class="line"><span>Value step ×${step.toFixed(1)}<br><span class="muted small">Worth about ₹${(value / 1e7).toFixed(2)} crore: ${sqft.toLocaleString("en-IN")} sq ft × ${inr(rate)} per sq ft (Salt Lake rate)</span></span><span></span></div>${worked < MIN ? `
      <div class="line"><span>Comes to</span><span class="muted">${inr(worked)}</span></div>
      <div class="line"><span>Lowest price<br><span class="muted small">No inspection costs less than ${inr(MIN)}, so this place is charged that.</span></span><span>${inr(MIN)}</span></div>` : ""}`;
    return `<h3 style="font-family:var(--font);font-weight:700">Your price</h3>
      <p class="muted small" style="margin:0 0 8px">This is your ${ord(n)} inspection with us.</p>
      <div class="offer-badge">Launch code: first inspection free</div>
      <p class="muted small" style="margin:0 0 8px">New owners with a launch code get their first inspection free. This sample owner has had theirs.</p>
      ${intro ? `<div class="line"><span>${esc(s.name)}<br><span class="muted small">Introductory price, ${n} of your first 5</span></span><span>${inr(price)}</span></div>
        <div class="line total"><span>Total</span><span>${inr(price)}</span></div>
        <p class="small" style="margin:10px 0 0">${n < 5 ? `After this you have <b>${5 - n} more</b> at ${inr(s.price)}.` : "This is your last introductory inspection."} From your 6th, this place costs <b>${inr(after)}</b> an inspection.</p>
        <details class="small" style="margin:8px 0 10px"><summary>How ${inr(after)} is worked out</summary>${lines}<div class="line total"><span>Each inspection</span><span>${inr(after)}</span></div></details>`
      : `${lines}<div class="line total"><span>Total</span><span>${inr(price)}</span></div>
        <p class="muted small" style="margin:10px 0">If your sakha (property inspector) counts different rooms or area, the price is worked out again after the visit.</p>`}`;
  }

  document.getElementById("s-name").textContent = O.name;
  document.getElementById("s-loc").textContent = O.location;
  document.getElementById("s-avatar").textContent = O.initials;
  document.getElementById("m-avatar").textContent = O.initials;

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove("show"), 2600);
  }

  function setActive(name) {
    document.querySelectorAll("[data-view]").forEach((a) => a.classList.toggle("active", a.dataset.view === name));
  }

  // ---------- Card video previews: play when visible / hovered ----------
  let io;
  function wireCardVideos(root) {
    if (io) io.disconnect();
    const vids = root.querySelectorAll("video[data-preview]");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    vids.forEach((v) => {
      v.addEventListener("error", () => v.remove(), { once: true });
      const card = v.closest(".svc, .insp-row");
      if (card && !reduce) {
        card.addEventListener("mouseenter", () => v.play().catch(() => {}));
        card.addEventListener("mouseleave", () => v.pause());
      }
    });
    // On touch screens there is no hover, so play while on screen.
    if (!reduce && window.matchMedia("(hover: none)").matches && "IntersectionObserver" in window) {
      io = new IntersectionObserver((entries) => entries.forEach((e) => (e.isIntersecting ? e.target.play().catch(() => {}) : e.target.pause())), { threshold: 0.6 });
      vids.forEach((v) => io.observe(v));
    }
  }

  // ---------- Views ----------
  function healthList() {
    return O.health.map((h) => `<li><span><span class="dot ${h.state}"></span>${esc(h.item)}</span><span style="opacity:.85">${esc(h.note)}</span></li>`).join("");
  }

  function upcomingBlock() {
    const b = bookings()[0];
    if (!b) {
      return `<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap">
        <div><b>No inspection booked.</b><div class="muted small">Last one was ${esc(O.inspections[0].date)}. Most owners check every 3 months, more often in the monsoon.</div></div>
        <a class="btn btn-primary" href="#service/inspection">Book an inspection</a></div>`;
    }
    return `<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;border-color:var(--teal)">
      <div><span class="tag teal">Upcoming · demo booking</span>
      <div style="margin-top:6px"><b>${esc(b.dateLabel)}, ${esc(b.slot)}</b></div>
      <div class="muted small">Opens the door: ${esc(b.access)} · Ref ${esc(b.ref)}${b.code ? " · Visit code " + esc(b.code) : ""}</div></div>
      <button class="btn btn-ghost" data-act="cancel">Cancel demo booking</button></div>`;
  }

  function renderHome() {
    setActive("home");
    const f = O.flat, last = O.inspections[0];
    view.innerHTML = `
      <div class="top-row">
        <div><h1>Good to see you, ${esc(O.name.split(" ")[0])}</h1><p class="muted" style="margin:0">Here's how your place looked at the last visit.</p></div>
        <a class="btn btn-accent" href="#services">Browse services</a>
      </div>

      <div class="card flat-card">
        <div class="info">
          <span class="tag grey">Your place</span>
          <h2 style="font-size:1.5rem;margin:10px 0 2px">${esc(f.label)}</h2>
          <div class="muted">${esc(f.area)}</div>
          <div class="kv">
            <div><b>Type</b>${esc(f.type)}</div>
            <div><b>Occupancy</b>${esc(f.occupancy)}</div>
            <div><b>Key with</b>${esc(f.keyHolder)}</div>
            <div><b>Last checked</b>${esc(last.date)}</div>
          </div>
        </div>
        <div class="status">
          <div class="small" style="opacity:.8">Condition at last visit</div>
          <div class="big">2 things need attention</div>
          <ul class="health">${healthList()}</ul>
        </div>
      </div>

      <div class="section-title"><h2>Next inspection</h2></div>
      ${upcomingBlock()}

      <div class="section-title"><h2>Latest video</h2><a href="#inspections">All inspections →</a></div>
      ${inspRow(last)}

      <div class="section-title"><h2>Services for your place</h2><a href="#services">See all →</a></div>
      <div class="cat-grid">${S.slice(0, 4).map(card).join("")}</div>
    `;
    wireCardVideos(view);
  }

  function card(s) {
    const soon = s.status === "soon";
    return `<button class="svc ${soon ? "soon" : ""}" data-open="${s.id}" aria-label="${esc(s.name)}: see details">
      <div class="media">
        <span class="emoji" aria-hidden="true">${s.emoji}</span>
        <video data-preview muted loop playsinline preload="metadata" src="${s.video}#t=0.5"></video>
        ${soon ? '<span class="tag grey">Coming soon</span>' : '<span class="tag green">Available</span>'}
      </div>
      <div class="body">
        <h3>${esc(s.name)}</h3>
        <p>${esc(s.short)}</p>
        <div class="foot"><span>${soon ? '<span class="muted small" style="font-weight:600">Join the waitlist</span>' : inr(s.price)}</span><span style="color:var(--teal)">View →</span></div>
      </div>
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
      <div class="cat-grid">${soon.map(card).join("")}</div>
    `;
    wireCardVideos(view);
  }

  function inspRow(i) {
    return `<button class="insp-row" style="width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer" data-report="${i.id}">
      <div class="thumb"><video data-preview muted loop playsinline preload="metadata" src="${i.video}#t=0.5"></video></div>
      <div class="grow"><h4>${esc(i.date)} · ${esc(i.inspector)}</h4><div class="muted small">${esc(i.headline)}</div></div>
      <span class="tag green">${esc(i.status)}</span>
    </button>`;
  }

  function renderInspections() {
    setActive("inspections");
    const bs = bookings();
    view.innerHTML = `
      <div class="top-row"><div><h1>Inspections</h1><p class="muted" style="margin:0">Every visit, with its video and summary.</p></div>
      <a class="btn btn-primary" href="#service/inspection">Book a new one</a></div>
      ${bs.map((b) => `<div class="insp-row"><div class="grow"><h4>${esc(b.dateLabel)} · ${esc(b.slot)}</h4><div class="muted small">Demo booking ${esc(b.ref)} · key with ${esc(b.access)}</div></div><span class="tag teal">Scheduled</span></div>`).join("")}
      ${O.inspections.map(inspRow).join("")}
    `;
    wireCardVideos(view);
  }

  // ---------- Sheets ----------
  function openSheet(html) {
    sheet.innerHTML = html;
    sheetBg.classList.add("open");
    document.body.style.overflow = "hidden";
    const v = sheet.querySelector("video");
    if (v) {
      v.addEventListener("error", () => { const c = v.parentElement.querySelector(".caption"); if (c) c.textContent = "Preview video couldn't load. Try again later."; }, { once: true });
      v.play().catch(() => {});
    }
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
      <div class="vid">
        <button class="close in-vid" data-act="close" aria-label="Close">✕</button>
        <span class="live">▶ Preview</span>
        <video autoplay muted loop playsinline preload="auto" src="${s.video}"></video>
        <div class="caption">${esc(s.caption)}</div>
      </div>
      <div class="txt">
        ${soon ? '<span class="tag grey">Coming soon</span>' : '<span class="tag green">Available in Kolkata</span>'}
        <h2 id="sheet-title" style="margin-top:10px">${esc(s.name)}</h2>
        ${soon ? "" : `<div class="price-line"><b>${inr(s.price)}</b><span class="muted small">per visit · ${esc(s.duration)}</span></div>${s.offerNote ? `<p class="small" style="margin-top:-4px"><b>${esc(s.offerNote)}</b></p>` : ""}${s.priceNote ? `<p class="muted small" style="margin-top:-4px">${esc(s.priceNote)}</p>` : ""}`}
        <p>${esc(s.description)}</p>
        <h4>What's included</h4>
        <ul class="check-list">${s.includes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        ${s.notIncluded ? `<h4>Not included</h4><p class="muted small">${esc(s.notIncluded)}</p>` : ""}
        <div class="cta">
          ${soon
            ? `<button class="btn btn-primary btn-block" data-act="waitlist" data-id="${s.id}">Join the waitlist (demo)</button>`
            : `<a class="btn btn-primary btn-block" href="#book/${s.id}">Book · ${inr(s.price)}</a>`}
        </div>
      </div>`);
  }

  function reportSheet(id) {
    const i = O.inspections.find((x) => x.id === id);
    if (!i) return;
    const icon = { ok: "✅", watch: "🟡", bad: "🔴" };
    sheet.classList.add("report");
    openSheet(`
      <button class="close out" data-act="close" aria-label="Close">✕</button>
      <div class="vid">
        <button class="close in-vid" data-act="close" aria-label="Close">✕</button>
        <span class="live">Inspection video · ${esc(i.date)}</span>
        <video controls muted loop playsinline preload="auto" src="${i.video}"></video>
        <div class="caption">Sample footage standing in for the real walkthrough.</div>
      </div>
      <div class="txt">
        <span class="tag green">${esc(i.status)}</span>
        <h2 id="sheet-title" style="margin-top:10px;font-size:1.5rem">Inspection summary</h2>
        <p class="muted small">${esc(i.date)} · Sakha ${esc(i.inspector)} · ${esc(i.id)}</p>
        <p><b>${esc(i.headline)}</b></p>
        ${i.findings.map((f) => `<div class="finding"><span>${icon[f.s]}</span><span>${esc(f.t)}</span></div>`).join("")}
        <div class="cta">
          <a class="btn btn-primary btn-block" href="#service/inspection">Book the next check</a>
        </div>
      </div>`);
  }

  // ---------- Booking ----------
  function minDate() { const d = new Date(); d.setDate(d.getDate() + 2); return d.toISOString().slice(0, 10); }

  const F = window.MB_FLOW;
  const DEMO_TZ = "America/New_York";   // the sample owner lives in New Jersey
  const SPARE_KEY = "mamaBARI holds my spare key";

  function renderBook(id) {
    const s = svc(id);
    if (!s || s.status !== "available") { location.hash = "#services"; return; }
    setActive("services");
    const focus = ["Damp or seepage", "Taps and drains", "Electricals and meter", "AC", "Geyser", "Appliances", "Water pump and tank", "Gas, look only", "Doors and locks", "Windows and balcony", "Pests and birds", "Dust and cleanliness"];
    view.innerHTML = `
      <a href="#service/${s.id}" class="small">← Back to ${esc(s.name)}</a>
      <div class="top-row" style="margin-top:10px"><div><h1>Book: ${esc(s.name)}</h1><p class="muted" style="margin:0">Takes about a minute. Times are Kolkata time (IST).</p></div></div>
      ${F.flowHtml()}
      <form class="book-layout" id="book-form" novalidate>
        <div>
          <div class="card form-sec">
            <h3>1. Which place</h3>
            <label class="fld">Place<select name="flat"><option>${esc(O.flat.label)}, ${esc(O.flat.area)}</option></select></label>
          </div>
          <div class="card form-sec">
            <h3>2. When</h3>
            <div class="row-2">
              <label class="fld">Visit date<input type="date" name="date" min="${minDate()}" value="${minDate()}" required></label>
              <label class="fld">Time slot (IST)<select name="slot">
                <option>9 am – 12 pm</option><option>12 – 3 pm</option><option>3 – 6 pm</option></select></label>
            </div>
            <p class="muted small" id="when-local" style="margin:-4px 0 0"></p>
          </div>
          <div class="card form-sec">
            <h3>3. Getting in</h3>
            <div class="chips" role="radiogroup" aria-label="Who opens the door">
              ${["Building caretaker", "Neighbour", "Relative or friend", "Society office", SPARE_KEY].map((k, n) => `<label class="chip"><input type="radio" name="access" value="${k}" ${n === 0 ? "checked" : ""}><span>${k}</span></label>`).join("")}
            </div>
            <p class="muted small" id="spare-note" hidden style="margin:12px 0 0">Choose this if we already hold a spare key for this place, or you'll send one before the visit. We'll be in touch about where to send it. Add someone nearby below if you like.</p>
            <div class="row-2" style="margin-top:14px">
              <label class="fld"><span id="kc-label">Their name</span><input name="contact" placeholder="e.g. Bikash da"></label>
              <label class="fld">Their phone<input name="phone" type="tel" placeholder="+91 …"></label>
            </div>
            <p class="muted small" style="margin:0">We message them before the visit with the time and who's coming.</p>
          </div>
          <div class="card form-sec">
            <h3>4. Show the place is yours</h3>
            <p class="muted small" style="margin:0 0 10px">We only inspect places for their owners, so we check the deed, your property tax bill, a recent electricity bill and your ID before anyone goes. Only our team sees them.</p>
            <label class="fld">Registered deed (photo or PDF, up to 10 MB)<input type="file" name="proof" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic"></label>
            <label class="chip"><input type="checkbox" name="proof_later"><span>I'll add it before the visit</span></label>
            <p class="muted small" style="margin:10px 0 0">Demo: a file you pick here stays in your browser and isn't uploaded.</p>
          </div>
          <div class="card form-sec">
            <h3>5. Anything to look at closely?</h3>
            <div class="chips">${focus.map((f) => `<label class="chip"><input type="checkbox" name="focus" value="${f}"><span>${f}</span></label>`).join("")}</div>
            <label class="fld" style="margin-top:14px">Notes for your sakha (optional)<textarea name="notes" rows="3" placeholder="e.g. Please check the bedroom 2 damp patch again"></textarea></label>
          </div>
          <div class="card form-sec">
            <h3>6. Your summary</h3>
            <div class="row-2">
              <label class="fld">Language<select name="lang"><option>English</option><option>Bengali</option><option>Hindi</option></select></label>
              <label class="fld">Send it to<select name="send"><option>Dashboard and WhatsApp</option><option>Dashboard and email</option><option>Dashboard only</option></select></label>
            </div>
          </div>
        </div>
        <div class="card summary">
          ${demoPrice(s)}
          <div class="line"><span>Taxes</span><span class="muted">included</span></div>
          <div class="demo-note"><b>This is a demo.</b> Pressing the button below only saves a sample booking in this browser. No payment is taken and no one is sent to your place.</div>
          <button class="btn btn-primary btn-block" type="submit">Confirm demo booking</button>
          <p class="muted small" style="margin:10px 0 0">In the real service, payment would happen here.</p>
        </div>
      </form>`;
    const form = document.getElementById("book-form");
    const sync = () => {
      const fd = new FormData(form), spare = fd.get("access") === SPARE_KEY;
      const w = F.visitWhen({ visit_date: fd.get("date"), time_slot: fd.get("slot") }, DEMO_TZ);
      document.getElementById("when-local").textContent = w.local ? "For the sample owner in New Jersey, that's " + w.local + "." : "";
      document.getElementById("spare-note").hidden = !spare;
      document.getElementById("kc-label").textContent = spare ? "Someone nearby (optional)" : "Their name";
    };
    form.addEventListener("change", sync);
    form.addEventListener("input", sync);
    sync();
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const spare = fd.get("access") === SPARE_KEY;
      const missing = ["date"].concat(spare ? [] : ["contact", "phone"]).filter((k) => !String(fd.get(k) || "").trim());
      if (missing.length) {
        toast("Please fill in the date and the key holder's name and phone.");
        form.querySelector(`[name="${missing[0]}"]`).focus();
        return;
      }
      const proof = form.querySelector("[name=proof]").files[0];
      if (!proof && !fd.get("proof_later")) {
        toast("Add your proof of ownership, or tick that you'll add it before the visit.");
        form.querySelector("[name=proof]").focus();
        return;
      }
      const d = new Date(fd.get("date") + "T00:00:00");
      const b = {
        ref: "DEMO-" + Math.random().toString(36).slice(2, 7).toUpperCase(),
        service: s.id,
        dateLabel: d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
        slot: fd.get("slot"),
        date: fd.get("date"),
        code: String(Math.floor(Math.random() * 1e8)).padStart(8, "0").replace(/^(\d{4})/, "$1 "),
        proof: proof ? "uploaded" : "later",
        access: spare ? "our spare key" + (fd.get("contact") ? ", and " + fd.get("contact") : "") : fd.get("contact") + " (" + fd.get("access").toLowerCase() + ")",
        focus: fd.getAll("focus"),
        lang: fd.get("lang"),
        send: fd.get("send"),
      };
      saveBooking(b);
      location.hash = "#confirm/" + b.ref;
    });
  }

  function renderConfirm(ref) {
    const b = bookings().find((x) => x.ref === ref);
    if (!b) { location.hash = "#home"; return; }
    setActive("home");
    view.innerHTML = `
      <div class="confirm">
        <div class="tick">✓</div>
        <h1 style="font-size:1.9rem">Demo booking saved</h1>
        <p class="muted">${esc(b.dateLabel)}, ${esc(b.slot)} IST · Ref ${esc(b.ref)}</p>
        <div class="demo-note">Nothing was charged and no visit is scheduled. This screen shows what an owner would see after paying.</div>
      </div>
      ${b.code ? `<div class="safe-grid" style="text-align:left">
        <div class="card"><div class="muted small">Your visit code</div><div class="visit-code">${esc(b.code)}</div>
          <div class="muted small">Read this to your sakha on the short call at your door: only it unlocks their recording, so you know the video is from your place. Only you have it, so keep it to yourself.</div></div>
        <div class="card"><div class="muted small">Your sakha (property inspector)</div>
          <div class="insp-card" style="margin-top:8px"><span class="ph" aria-hidden="true">🧑</span><div><b>R. Das</b> <span class="muted small">(sample)</span>
          <div class="small"><span class="ok-badge">✓ Police-verified</span></div></div></div>
          <p class="muted small" style="margin:8px 0 0">The real name and photo show here before the visit.</p></div>
        <div class="card"><div class="muted small">Visit window</div>
          ${(() => { const w = F.visitWhen({ visit_date: b.date, time_slot: b.slot }, DEMO_TZ); return `<div style="margin-top:6px"><b>${esc(w.ist)}</b>${w.local ? `<div class="small">${esc(w.local)}</div>` : ""}</div>`; })()}
          <p class="muted small" style="margin:10px 0 0">A link for a short call at the door shows here before the visit, so you can see your sakha arrive.</p></div>
      </div>` : ""}
      ${b.proof === "later" ? `<div class="card" style="margin-top:14px;border-color:var(--teal)"><b>Add the papers for this place</b><div class="muted small">We send your sakha (property inspector) once we've checked the deed, your tax and electricity bills and your ID.</div></div>` : ""}
      <div style="margin-top:14px">${F.flowHtml({ done: 1, current: true })}</div>
      <div style="text-align:center"><a class="btn btn-primary" href="#home">Back to my place</a></div>`;
  }

  // ---------- Router ----------
  function route() {
    const [name, arg] = location.hash.replace(/^#/, "").split("/");
    sheet.classList.remove("report");
    if (sheetBg.classList.contains("open")) closeSheet();
    switch (name) {
      case "services": renderServices(); break;
      case "service": renderServices(); serviceSheet(arg); break;
      case "inspections": renderInspections(); break;
      case "inspection": renderInspections(); reportSheet(arg); break;
      case "book": renderBook(arg); break;
      case "confirm": renderConfirm(arg); break;
      default: renderHome();
    }
    if (!sheetBg.classList.contains("open")) window.scrollTo(0, 0);
  }

  // ---------- Events ----------
  document.addEventListener("click", (e) => {
    const open = e.target.closest("[data-open]");
    if (open) { location.hash = "#service/" + open.dataset.open; return; }
    const rep = e.target.closest("[data-report]");
    if (rep) { location.hash = "#inspection/" + rep.dataset.report; return; }
    const act = e.target.closest("[data-act]");
    if (!act) return;
    if (act.dataset.act === "close") location.hash = sheet.classList.contains("report") ? "#inspections" : "#services";
    if (act.dataset.act === "waitlist") { toast("Demo: you'd be told when “" + svc(act.dataset.id).name + "” launches."); }
    if (act.dataset.act === "cancel") { localStorage.removeItem(BOOK_KEY); toast("Demo booking removed."); renderHome(); }
  });
  sheetBg.addEventListener("click", (e) => { if (e.target === sheetBg) sheet.querySelector(".close").click(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetBg.classList.contains("open")) sheet.querySelector(".close").click(); });
  window.addEventListener("hashchange", route);
  route();
})();
