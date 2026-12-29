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
  const SPARE_KEY = "mamaBARI holds my spare key";
  const KEY_KINDS = ["Building caretaker", "Neighbour", "Relative or friend", "Society office", SPARE_KEY];
  const F = window.MB_FLOW;
  const PAID = ["paid", "scheduled", "visited", "report_ready"];
  const PROOF = {
    none: ["Papers not sent yet", "grey"], uploaded: ["Papers sent · we're checking them", "teal"],
    free_ok: ["OK for your free inspection", "teal"], verified: ["Fully verified", "green"],
    rejected: ["We need a bit more", "grey"], declined: ["Couldn't confirm", "grey"],
  };
  // What the admin sees for each place status.
  const PLACE_ST = { none: "Papers not sent", uploaded: "Papers sent", free_ok: "OK for free visit", verified: "Fully verified", rejected: "Needs more", declined: "Declined" };
  // Sakha statuses, set by hand by the admin.
  const SAKHA_ST = { applied: ["Applied", "grey"], verified: ["Verified", "green"], paused: ["Paused", "grey"], removed: ["Removed", "grey"] };
  // Owner feedback on their sakha: what went well (the database keeps the same list) and a word for each star.
  const FB_THINGS = { on_time: "On time", friendly: "Friendly and polite", thorough: "Thorough", clear_video: "Clear video", careful: "Careful with my place", explained: "Explained things well" };
  const STAR_WORDS = ["Tap a star", "Poor", "Not great", "Good", "Very good", "Excellent"];
  const starsHtml = (n) => { const r = Math.max(0, Math.min(5, Math.round(Number(n) || 0))); return `<span class="stars-show" role="img" aria-label="${r} out of 5 stars">${"★".repeat(r)}<span class="off">${"★".repeat(5 - r)}</span></span>`; };
  const statsOf = (list, id) => (list || []).find((x) => x.inspector_id === id);
  // "★★★★☆ 4.3 (6 reviews) · 12 visits done", or "No reviews yet · No visits yet" for someone new.
  function sakhaStatLine(st) {
    const v = (st && st.visits) || 0, r = (st && st.ratings) || 0;
    if (!v && !r) return `<span class="sakha-stat"><span class="new-badge">New sakha</span> <span class="muted">· no reviews yet</span></span>`;
    const stars = r ? `${starsHtml(st.avg_stars)} <b>${esc(Number(st.avg_stars).toFixed(1))}</b> <span class="muted">(${r} ${r === 1 ? "review" : "reviews"})</span>` : `<span class="muted">No reviews yet</span>`;
    return `<span class="sakha-stat">${stars} <span class="muted">·</span> ${v ? `${v} ${v === 1 ? "visit" : "visits"} done` : `<span class="muted">No visits yet</span>`}</span>`;
  }
  // Other owners' notes about a sakha (newest 3), without names: stars, the note, the month.
  const clip = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t);
  const sakhaNotes = (rows) => `<div class="sakha-notes" style="margin-top:10px;border-top:1px solid var(--line);padding-top:8px">
    <div class="muted small">What other owners said</div>
    ${rows.slice(0, 3).map((r) => `<p class="small" style="margin:6px 0 0">${starsHtml(r.stars)} “${esc(clip(r.comment, 220))}” <span class="muted">${esc(new Date(r.month + "T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" }))}</span></p>`).join("")}</div>`;
  const likedText = (arr) => (arr || []).map((k) => FB_THINGS[k]).filter(Boolean).join(", ");
  // Repairs: we don't offer them yet. Each item to watch or to fix shows how urgent it is and who usually fixes it.
  const TRADES = { plumber: ["Plumber", "a plumber"], electrician: ["Electrician", "an electrician"], carpenter: ["Carpenter", "a carpenter"],
    mason: ["Mason", "a mason"], waterproofing: ["Waterproofing", "a waterproofing specialist"], painter: ["Painter", "a painter"],
    locksmith: ["Locksmith", "a locksmith"], pest: ["Pest control", "pest control"], appliance: ["Appliance repair", "an appliance repairer"],
    cleaner: ["Cleaner", "a cleaner"], other: ["Other", "a handyman"] };
  const URGENCY = { now: "Fix now", soon: "Fix within a month", watch: "Keep an eye on it" };
  // The same guess the database makes (trade_guess) when a report item doesn't name a trade.
  function tradeGuess(t) {
    t = String(t || "");
    const m = [[/damp|seep|leak.*(roof|ceiling|wall)|waterproof|mould|mold/i, "waterproofing"], [/tap|drain|pipe|leak|flush|toilet|commode|geyser|tank|basin|sink|shower|water/i, "plumber"],
      [/switch|socket|wir|meter|light|fan|mcb|fuse|electric|power|earthing/i, "electrician"], [/lock|latch|key/i, "locksmith"],
      [/door|window|cupboard|wardrobe|hinge|frame|wood/i, "carpenter"], [/crack|plaster|tile|floor|brick|ceiling|wall|balcony/i, "mason"],
      [/paint|peel|stain/i, "painter"], [/termite|pest|cockroach|\brats?\b|\bants?\b/i, "pest"], [/\bac\b|fridge|washing|appliance|inverter|chimney/i, "appliance"],
      [/dust|dirt|clean|garbage|smell/i, "cleaner"]].find(([re]) => re.test(t));
    return m ? m[1] : "other";
  }
  const tradeOf = (f) => (f.k && TRADES[f.k] ? f.k : tradeGuess(f.t));
  const urgencyOf = (f) => (f.u && URGENCY[f.u] ? f.u : f.s === "bad" ? "soon" : "watch");
  let quoteAddr = "";
  const FOCUS = ["Damp or seepage", "Taps and drains", "Electricals and meter", "AC", "Geyser", "Appliances", "Water pump and tank", "Gas, look only", "Doors and locks", "Windows and balcony", "Pests and birds", "Dust and cleanliness"];
  const STATUS = {
    awaiting_payment: ["Not paid yet", "grey"], paid: ["Paid · confirming time", "teal"], scheduled: ["Visit scheduled", "teal"],
    visited: ["Visited · report coming", "teal"], report_ready: ["Report ready", "green"], cancelled: ["Cancelled", "grey"],
  };
  const ICON = { ok: "✅", watch: "🟡", bad: "🔴" };
  // Dust, rated per room on the visit: 1 clean, 2 some dust, 3 heavy dust.
  const DUST = { 1: "Clean", 2: "Some dust", 3: "Heavy dust" };
  const dustOf = (list) => (Array.isArray(list) ? list : []).filter((d) => d && d.room && DUST[d.level]);
  const dustBlock = (list) => {
    const d = dustOf(list);
    return d.length ? `<h3 style="margin:16px 0 6px">Dust in each room</h3><div class="dust-list">${d.map((x) =>
      `<div class="finding"><span class="dust-dots" aria-hidden="true">${"●".repeat(x.level)}${"○".repeat(3 - x.level)}</span><span><b>${esc(x.room)}:</b> ${esc(DUST[x.level])} (${x.level} of 3)</span></div>`).join("")}</div>` : "";
  };
  const dustRow = (d) => {
    d = d || { room: "", level: 1 };
    return `<div class="d-row" style="display:flex;gap:8px;margin-bottom:8px">
      <input class="d-room" maxlength="40" value="${esc(d.room)}" placeholder="e.g. Bedroom 1" aria-label="Room" style="flex:2;min-width:0">
      <select class="d-level" aria-label="Dust" style="flex:1;min-width:0">${[1, 2, 3].map((n) => `<option value="${n}" ${n === Number(d.level) ? "selected" : ""}>${n} · ${DUST[n]}</option>`).join("")}</select>
      <button type="button" class="btn btn-ghost" data-act="del-dust" aria-label="Remove">✕</button></div>`;
  };

  let me = null;            // { user, profile }
  // Go to a screen; re-render when we're already there (hashchange wouldn't fire).
  const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
  let cache = null;         // { places, bookings, reports }
  let offerNow = null;      // launch offer: { on, price } for a first inspection (set on the admin Prices page)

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
  const tag = (status, b) => {
    const [t, c] = b && b.free_offer && status === "paid" ? ["Booked free · confirming time", "teal"] : STATUS[status] || [status, "grey"];
    return `<span class="tag ${c}">${esc(t)}</span>`;
  };
  const initials = (name, email) => ((name || email || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("") || "?").toUpperCase();
  function minDate() { const d = new Date(Date.now() + 5.5 * 3600e3); d.setUTCDate(d.getUTCDate() + 2); return d.toISOString().slice(0, 10); }
  async function fnError(error) {
    try { const b = await error.context.json(); return b.error || error.message; } catch (e) { return error.message || "Something went wrong."; }
  }
  const rs = (paise) => inr(Math.round(paise / 100));
  const ord = (n) => n + (["th", "st", "nd", "rd"][(n % 100 - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th");
  function lakh(rupees) {
    if (rupees >= 1e7) return "₹" + (rupees / 1e7).toFixed(rupees >= 1e8 ? 0 : 2).replace(/\.?0+$/, "") + " crore";
    return "₹" + Math.round(rupees / 1e5) + " lakh";
  }
  const OCCUPANCY = { empty: "Empty", rented: "Rented out", family: "Family lives there" };
  function placeDesc(pl) {
    const bits = [`${pl.bedrooms} BHK ${pl.kind === "house" ? "house" : "flat"}`, `${Number(pl.carpet_sqft).toLocaleString("en-IN")} sq ft`];
    if (pl.kind === "house" && pl.floors) bits.push(pl.floors + (pl.floors === 1 ? " floor" : " floors"));
    if (pl.kind !== "house" && pl.floor_no != null) bits.push(pl.floor_no === 0 ? "ground floor" : ord(pl.floor_no) + " floor");
    if (pl.has_terrace) bits.push("terrace");
    if (pl.has_garden) bits.push("garden");
    return bits.join(" · ");
  }
  const roomsDesc = (pl) => `${pl.rooms} rooms: ${pl.bedrooms} bed, ${pl.living_rooms} living, ${pl.kitchens} kitchen, ${pl.bathrooms} bath`;
  async function quote(placeId) {
    const { data, error } = await sb.rpc("quote_inspection", { p_property: placeId });
    if (error) throw error;
    return data;
  }
  const myTz = () => (me && me.profile && me.profile.time_zone) || F.browserTz();
  // "Mon 14 Dec, 9 am – 12 pm IST" plus the owner's own time when it differs.
  function whenHtml(b, tz, small) {
    const w = F.visitWhen(b, tz);
    return esc(w.ist) + (w.local ? `<br><span class="${small ? "muted small" : "small"}">${esc(w.local)}</span>` : "");
  }
  const whenText = (b) => F.visitWhen(b, myTz()).ist;
  const keyText = (b) => b.key_holder_kind === SPARE_KEY
    ? "Our spare key" + (b.key_contact_name ? ", and " + b.key_contact_name : "")
    : (b.key_contact_name || "—") + (b.key_holder_kind ? " (" + b.key_holder_kind.toLowerCase() + ")" : "");
  const safeName = (name) => name.replace(/[^\w.-]+/g, "_").slice(-80);
  // ---------- Papers that show a place is the owner's ----------
  const ID_KINDS = { aadhaar: "Aadhaar", pan: "PAN card", passport: "Passport", oci: "OCI card", voter: "Voter ID", driving: "Driving licence" };
  const DISTRICTS = ["Kolkata", "South 24 Parganas", "North 24 Parganas", "Howrah", "Hooghly",
    "Alipurduar", "Bankura", "Birbhum", "Cooch Behar", "Dakshin Dinajpur", "Darjeeling", "Jalpaiguri", "Jhargram", "Kalimpong", "Malda",
    "Murshidabad", "Nadia", "Paschim Bardhaman", "Paschim Medinipur", "Purba Bardhaman", "Purba Medinipur", "Purulia", "Uttar Dinajpur"];
  const DOC_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,image/heic";
  const PAPER_FILES = [["deed", "deed_doc_path"], ["tax", "tax_doc_path"], ["id", "id_doc_path"], ["extra", "extra_doc_path"], ["bill", "elec_bill_path"], ["deednames", "deed_names_path"]];
  const MUNIS = { kmc: "Kolkata Municipal Corporation (KMC)", rajpur_sonarpur: "Rajpur Sonarpur Municipality", bidhannagar: "Bidhannagar Municipal Corporation", other: "Other" };
  const MUNI_SHORT = { kmc: "KMC", rajpur_sonarpur: "Rajpur Sonarpur", bidhannagar: "Bidhannagar" };
  const muniName = (pl) => !pl.municipality ? (pl.kmc_assessee_no ? "KMC" : "") : pl.municipality === "other" ? (pl.municipality_other || "Other") : MUNI_SHORT[pl.municipality];
  const holdingOf = (pl) => pl.assessment_no || pl.holding_no || pl.kmc_assessee_no || "";
  const isKmc = (pl) => !pl.municipality ? !!pl.kmc_assessee_no : pl.municipality === "kmc";
  // The tax numbers as the bill names them: KMC's Assessee No., elsewhere the assessment and holding numbers.
  const taxNums = (pl) => isKmc(pl) ? (holdingOf(pl) ? [["assessee number", holdingOf(pl)]] : [])
    : [["assessment number", pl.assessment_no], ["holding number", pl.holding_no]].filter((x) => x[1]);
  const SUPPLIERS = { cesc: "CESC", wbsedcl: "WBSEDCL", other: "Other" };
  const THIS_YEAR = new Date().getFullYear();
  const holdingLabel = (m) => m === "kmc" ? "KMC assessee number (optional: Assessee No. on your bill, 12 digits)" : "Assessment number (optional: on your property tax bill)";
  // Show the "which one" box for Other, and the right name for the number.
  function wirePapers(form) {
    const sel = form.querySelector('[name="municipality"]');
    if (!sel) return;
    const sync = () => {
      const o = form.querySelector("[data-muni-other]"); if (o) o.hidden = sel.value !== "other";
      const l = form.querySelector("[data-holding-label]"); if (l) l.textContent = holdingLabel(sel.value);
      const h = form.querySelector("[data-holding-only]"); if (h) h.hidden = sel.value === "kmc";
    };
    sel.addEventListener("change", sync); sync();
  }
  function papersFields(pl) {
    pl = pl || {};
    const kept = (col) => pl[col] ? `<span class="muted small" style="display:block;margin-top:4px">We have the one you sent. Choose a file only to replace it.</span>` : "";
    const fullDeed = !!pl.deed_doc_path && !pl.deed_names_path;
    return `<div class="papers">
      <p class="muted small" style="margin:0 0 12px">We only inspect places for their owners, so we need your ID, property tax bill, a recent electricity bill and two photos from the deed. Once these check out, your free first inspection can go ahead. We check the names on the deed against your ID before any paid inspection. Only our team sees these.</p>
      <div class="row-2">
        <label class="fld">Municipality<select name="municipality"><option value="">Choose</option>${Object.entries(MUNIS).map(([k, t]) => `<option value="${k}" ${(pl.municipality || (pl.kmc_assessee_no ? "kmc" : "")) === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label class="fld" data-muni-other ${pl.municipality === "other" ? "" : "hidden"}>Which municipality?<input name="municipality_other" maxlength="60" value="${esc(pl.municipality_other)}" placeholder="e.g. Baranagar Municipality"></label>
      </div>
      <label class="fld">Latest property tax bill or receipt (photo or PDF)<input type="file" name="tax_file" accept="${DOC_ACCEPT}">${kept("tax_doc_path")}</label>
      <p class="muted small" style="margin:-6px 0 12px">That's enough: we read the numbers off the bill. Type them below only if you have them handy.</p>
      <div class="row-2">
        <label class="fld"><span data-holding-label>${holdingLabel(pl.municipality || (pl.kmc_assessee_no ? "kmc" : ""))}</span><input name="assessment_no" maxlength="40" value="${esc(isKmc(pl) ? holdingOf(pl) : pl.assessment_no)}" placeholder="As printed on your property tax bill"></label>
        <label class="fld" data-holding-only ${isKmc(pl) ? "hidden" : ""}>Holding number (if your bill shows one)<input name="holding_no" maxlength="40" value="${esc(isKmc(pl) ? "" : pl.holding_no)}" placeholder="Leave empty if there isn't one"></label>
      </div>
      <div class="row-2">
        <label class="fld">Your ID<select name="id_doc_kind"><option value="">Choose</option>${Object.entries(ID_KINDS).map(([k, t]) => `<option value="${k}" ${pl.id_doc_kind === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label class="fld">Photo or PDF of it<input type="file" name="id_file" accept="${DOC_ACCEPT}">${kept("id_doc_path")}</label>
      </div>
      <p class="muted small" style="margin:-6px 0 14px">For Aadhaar, send a masked e-Aadhaar with the QR code showing (download it from UIDAI's myAadhaar site, choosing Masked Aadhaar), not a cropped photocopy. Living abroad? A passport works, with your OCI card if you're not an Indian citizen.</p>
      <h4 style="margin:6px 0 4px">Electricity bill</h4>
      <p class="muted small" style="margin:0 0 10px">A recent bill for this place shows its full address. Our sakha photographs the electricity meter on the visit, so the consumer number ties your papers to this home.</p>
      <div class="row-2">
        <label class="fld">Who sends the bill<select name="elec_supplier"><option value="">Choose</option>${Object.entries(SUPPLIERS).map(([k, t]) => `<option value="${k}" ${pl.elec_supplier === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label class="fld">Consumer number (on the bill)<input name="elec_consumer_no" inputmode="numeric" maxlength="20" value="${esc(pl.elec_consumer_no)}" placeholder="Numbers only"></label>
      </div>
      <label class="fld">Electricity bill from the last 3 months (photo or PDF)<input type="file" name="bill_file" accept="${DOC_ACCEPT}">${kept("elec_bill_path")}
        <span class="muted small" style="display:block;margin-top:4px">It's fine if it's in a family member's name. We'll ask if anything's unclear.</span></label>
      <h4 style="margin:6px 0 4px">The deed</h4>
      <p class="muted small" style="margin:0 0 10px">No need to send the whole deed. Type these three from it, and add two photos.</p>
      <div class="row-2">
        <label class="fld">Deed number<input name="deed_no" maxlength="40" value="${esc(pl.deed_no)}" placeholder="As written on the deed"></label>
        <label class="fld">Year registered<input name="deed_year" type="number" inputmode="numeric" min="1900" max="${THIS_YEAR}" value="${esc(pl.deed_year)}" placeholder="e.g. 2014"></label>
      </div>
      <label class="fld">Registration office<input name="deed_office" maxlength="80" value="${esc(pl.deed_office)}" placeholder="e.g. A.D.S.R. Alipore"></label>
      <div class="row-2">
        <label class="fld">Photo 1: the deed's first page<input type="file" name="deed_file" accept="${DOC_ACCEPT}">
          <span class="muted small" style="display:block;margin-top:4px">The page with the deed number and the registration stamp.<br>দলিলের প্রথম পাতা, যেখানে দলিল নম্বর আর রেজিস্ট্রেশনের ছাপ আছে।</span>${fullDeed ? `<span class="muted small" style="display:block;margin-top:4px">We have the full deed you sent earlier, so you don't need these two photos.</span>` : kept("deed_doc_path")}</label>
        <label class="fld">Photo 2: the page that names the buyers<input type="file" name="deed_names_file" accept="${DOC_ACCEPT}">
          <span class="muted small" style="display:block;margin-top:4px">Where the buyers (the owners) are named, usually near the start.<br>যে পাতায় ক্রেতাদের (মালিকদের) নাম লেখা আছে, সাধারণত শুরুর দিকে।</span>${kept("deed_names_path")}</label>
      </div>
      <label class="fld">Other papers, only if the deed isn't in your name (optional)<input type="file" name="extra_file" accept="${DOC_ACCEPT}">
        <span class="muted small" style="display:block;margin-top:4px">For example a mutation certificate, heir papers or a will, or a power of attorney. Put several pages in one PDF.</span>${kept("extra_doc_path")}</label>
      <label class="chip" style="align-items:flex-start;text-align:left"><input type="checkbox" name="declare"><span>This place is mine, or I'm allowed to act for its owner, and I agree to mamaBARI checking these papers with the municipality, the electricity supplier and the registration office.</span></label>
    </div>`;
  }
  // Whether the owner has started on the papers part of a new place: anything chosen, typed, attached or ticked.
  function papersTouched(form) {
    const box = form.querySelector(".papers");
    if (!box) return false;
    return [...box.querySelectorAll("input, select, textarea")].some((el) =>
      el.type === "file" ? !!(el.files && el.files.length) : el.type === "checkbox" ? el.checked : String(el.value || "").trim() !== "");
  }
  // Reads the papers fields. Returns { bad: [field, message] } or { d }.
  function readPapers(form, pl) {
    pl = pl || {};
    const fd = new FormData(form), t = (k) => String(fd.get(k) || "").trim();
    const file = (k) => { const f = form.querySelector(`[name="${k}"]`); return (f && f.files && f.files[0]) || null; };
    const d = {
      muni: t("municipality"), muni_other: t("municipality_other"), assess: t("assessment_no").toUpperCase().replace(/\s+/g, " "), holding: t("holding_no").toUpperCase().replace(/\s+/g, " "),
      deed_no: t("deed_no"), deed_year: Number(t("deed_year")) || null,
      deed_office: t("deed_office"), id_kind: t("id_doc_kind"), declare: fd.get("declare") === "on",
      supplier: t("elec_supplier"), consumer: t("elec_consumer_no").replace(/\D/g, ""),
      files: { deed: file("deed_file"), tax: file("tax_file"), id: file("id_file"), extra: file("extra_file"), bill: file("bill_file"), deednames: file("deed_names_file") },
    };
    if (d.muni === "kmc") d.holding = d.assess = d.assess.replace(/\D/g, "");
    const big = Object.entries(d.files).find(([, f]) => f && f.size > 10 * 1024 * 1024);
    const bad = !d.muni ? ["municipality", "Choose which municipality your place is in."]
      : d.muni === "other" && d.muni_other.length < 2 ? ["municipality_other", "Write which municipality your place is in."]
      : d.muni === "kmc" && d.assess && !/^\d{12}$/.test(d.assess) ? ["assessment_no", "The KMC assessee number has 12 digits, or leave it empty: we'll read it off your bill."]
      : d.muni !== "kmc" && d.assess && !/^[A-Z0-9][A-Z0-9 /.-]{1,38}[A-Z0-9]$/.test(d.assess) ? ["assessment_no", "Check the assessment number, or leave it empty: we'll read it off your bill."]
      : d.muni !== "kmc" && d.holding && !/^[A-Z0-9][A-Z0-9 /.-]{1,38}[A-Z0-9]$/.test(d.holding) ? ["holding_no", "Check the holding number, or leave it empty if your bill doesn't show one."]
      : !d.files.tax && !pl.tax_doc_path ? ["tax_file", "Upload your latest property tax bill or receipt."]
      : !d.deed_no ? ["deed_no", "Add the deed number. It's on the first page of the deed."]
      : !(d.deed_year >= 1900 && d.deed_year <= THIS_YEAR) ? ["deed_year", "Add the year the deed was registered."]
      : !d.deed_office ? ["deed_office", "Add the registration office named on the deed."]
      : !d.files.deed && !pl.deed_doc_path ? ["deed_file", "Add a photo of the deed's first page, with the deed number and registration stamp."]
      : !d.files.deednames && !pl.deed_names_path && (d.files.deed || !pl.deed_doc_path) ? ["deed_names_file", "Add a photo of the deed's page that names the buyers."]
      : !d.id_kind ? ["id_doc_kind", "Choose which ID you're sending."]
      : !d.files.id && !pl.id_doc_path ? ["id_file", "Upload your ID."]
      : !d.supplier ? ["elec_supplier", "Choose who sends your electricity bill."]
      : !/^\d{6,15}$/.test(d.consumer) ? ["elec_consumer_no", "Add the consumer number from your electricity bill."]
      : !d.files.bill && !pl.elec_bill_path ? ["bill_file", "Upload a recent electricity bill for this place."]
      : big ? [(big[0] === "deednames" ? "deed_names" : big[0]) + "_file", "That file is over 10 MB. A PDF or smaller photos will fit."]
      : !d.declare ? ["declare", "Tick the declaration at the end."] : null;
    return bad ? { bad } : { d };
  }
  // Uploads the chosen files and sends the papers. Files not replaced keep what was sent before.
  async function sendPapers(placeId, d, pl) {
    pl = pl || {};
    const path = {};
    for (const [k, col] of PAPER_FILES) {
      const f = d.files[k];
      if (!f) { path[k] = pl[col] || null; continue; }
      const p = `${me.user.id}/${placeId}/${Date.now()}-${k}-${safeName(f.name)}`;
      const up = await sb.storage.from("ownership-docs").upload(p, f, { contentType: f.type || "application/octet-stream" });
      if (up.error) throw up.error;
      path[k] = p;
    }
    const { error } = await sb.rpc("submit_ownership", {
      p_property: placeId, p_municipality: d.muni, p_municipality_other: d.muni === "other" ? d.muni_other : null, p_holding: d.muni === "kmc" ? d.assess : d.holding || null, p_assessment: d.assess, p_deed_no: d.deed_no, p_deed_year: d.deed_year, p_deed_office: d.deed_office,
      p_deed_path: path.deed, p_tax_path: path.tax, p_id_path: path.id, p_id_kind: d.id_kind, p_extra_path: path.extra, p_declare: d.declare,
      p_bill_path: path.bill, p_consumer_no: d.consumer, p_supplier: d.supplier, p_deed_names_path: path.deednames,
    });
    if (error) throw error;
  }
  const quoteNote = (n) => (n ? ": “" + esc(n) + "”" : ".");
  function papersNote(pl) {
    const st = (pl && pl.ownership_status) || "none";
    return st === "verified" ? `<span class="ok-badge">✓ Fully verified.</span> We've checked your papers for this place.`
      : st === "free_ok" ? (pl.deed_doc_path ? "We've checked your ID and bills, so your free first inspection can go ahead. We're checking your deed now, and paid inspections open for this place once that's done."
        : "We've checked your ID and bills, so your free first inspection can go ahead. Before a paid inspection, send us the deed and we'll check it.")
      : st === "uploaded" ? "Sent. We're checking them with the municipality and the registration office, and you don't need to do anything. You can book an inspection once your place is verified, and we'll email you as soon as it is."
      : st === "rejected" ? "We need a bit more from you" + quoteNote(pl.ownership_note)
      : st === "declined" ? "We couldn't confirm this place is yours" + quoteNote(pl.ownership_note) + " Write to us if you think that's wrong."
      : "You can book an inspection once we've checked your papers for this place and it's verified.";
  }
  // What owners promise. Change the version when the words change: each owner's and booking's
  // ticked version is saved (profiles.owner_terms_version, bookings.declared_version).
  const OWNER_PROMISES = { version: "owner-2026-12-29", items: [
    "I'm 18 or over, and every place I add is mine, or its owners have said I can arrange visits for them.",
    "The papers and details I give mamaBARI are true, and belong to the place I add them to.",
    `I've read and agree to mamaBARI's <a href="terms.html" target="_blank" rel="noopener">terms</a> and <a href="privacy.html" target="_blank" rel="noopener">privacy policy</a>.`,
  ] };
  const BOOKING_PROMISES = { version: "booking-2026-12-29", items: [
    "The person opening the door has agreed to do it and to mamaBARI having their name and phone number, and anyone living there knows about this visit and agrees.",
    "I agree to the sakha filming every room they can reach, and I'll tell mamaBARI before the visit about anything that makes the place unsafe to enter, like a gas smell, a broken stair or a dog.",
    "I understand a visit is a careful look on one day, not a safety test, and mamaBARI's responsibility is limited as its terms say. I'll report any damage within 7 days of getting my report.",
  ] };
  const promiseBoxes = (list, name) => list.items.map((t, n) => `<label class="chip promise" style="align-items:flex-start;text-align:left;margin-bottom:8px"><input type="checkbox" name="${name}" value="${n}"><span>${t}</span></label>`).join("");
  const placeOkToBook = (pl) => ["free_ok", "verified"].includes((pl && pl.ownership_status) || "none");

  function renderOwnerTerms() {
    view.innerHTML = `<div class="top-row"><div><h1>Before you start</h1><p class="muted" style="margin:0">Three quick promises, so we can look after your place properly.</p></div></div>
      <form class="card form-sec" id="owner-terms" novalidate style="max-width:640px">
        <div class="chips" style="flex-direction:column">${promiseBoxes(OWNER_PROMISES, "promise")}</div>
        <button class="btn btn-primary" type="submit" style="margin-top:10px">Agree and continue</button></form>`;
    const form = document.getElementById("owner-terms");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const left = [...form.querySelectorAll("[name=promise]")].find((c) => !c.checked);
      if (left) { toast("Tick all three boxes to continue."); left.focus(); return; }
      const btn = form.querySelector("button[type=submit]"); btn.disabled = true; btn.textContent = "Saving…";
      const { error } = await sb.rpc("accept_owner_terms", { p_version: OWNER_PROMISES.version });
      if (error) { toast("Couldn't save: " + error.message); btn.disabled = false; btn.textContent = "Agree and continue"; return; }
      me.profile = { ...(me.profile || {}), owner_terms_version: OWNER_PROMISES.version, owner_terms_at: new Date().toISOString() };
      route();
    });
  }

  // One plain line on what a place's check means for booking, shown with its status.
  function verifyNote(pl) {
    const st = (pl && pl.ownership_status) || "none";
    return st === "verified" ? "Fully verified. You can book any inspection, and a sakha can visit."
      : st === "free_ok" ? (pl.deed_doc_path ? "Verified for your free first inspection. We're checking the deed before paid ones."
        : "Verified for your free first inspection. Send the deed before a paid one.")
      : st === "uploaded" ? "Not verified yet. We're checking your papers, and you can book an inspection once your place is verified. We'll email you as soon as it is."
      : st === "rejected" ? "Not verified yet. We need a bit more from you before a sakha can visit."
      : st === "declined" ? "Not verified. We couldn't confirm this place is yours, so it can't be booked."
      : "Not verified yet. Send your papers so we can check the place is yours. You can book an inspection once it's verified.";
  }
  const papersOpen = (pl) => ["none", "rejected"].includes((pl && pl.ownership_status) || "none")
    || (!!pl && pl.ownership_status === "free_ok" && !pl.deed_doc_path);
  const papersLinkText = (pl) => pl.ownership_status === "rejected" ? "Send what's needed" : pl.ownership_status === "free_ok" ? "Send the deed" : "Add your papers";
  async function renderPapers(id) {
    setActive("home");
    loading();
    await load();
    const pl = cache.places.find((p) => p.id === id);
    if (!pl) { location.hash = "#home"; return; }
    const st = pl.ownership_status || "none";
    const back = sessionStorage.getItem("mb-after-place") || "#home";
    view.innerHTML = `<a href="${esc(back)}" class="small">← Back</a>
      <div class="card form-sec" style="max-width:640px;margin-top:12px"><h3>Papers for ${esc(pl.label)}</h3>
        <div style="margin:4px 0 10px"><span class="tag ${PROOF[st][1]}">${esc(PROOF[st][0])}</span></div>
        <p class="small" style="margin:0 0 14px">${papersNote(pl)}</p>
        ${papersOpen(pl) ? `<form id="papers-form" novalidate>${papersFields(pl)}
            <button class="btn btn-primary" type="submit" style="margin-top:10px">Send my papers</button></form>`
          : pl.papers_sent_at || holdingOf(pl) ? `<div class="kv" style="margin-top:0">
            ${taxNums(pl).length ? taxNums(pl).map(([k, v]) => `<div><b>${esc(muniName(pl))} ${k}</b>${esc(v)}</div>`).join("") : `<div><b>Property tax</b>Bill sent${pl.municipality ? " (" + esc(muniName(pl)) + ")" : ""}. We read the numbers off it.</div>`}
            <div><b>Electricity consumer number</b>${pl.elec_consumer_no ? esc(pl.elec_consumer_no) + (pl.elec_supplier ? " (" + esc(SUPPLIERS[pl.elec_supplier]) + ")" : "") : "Not sent yet"}</div>
            <div><b>Deed</b>${pl.deed_no ? esc(pl.deed_no) + ", " + esc(pl.deed_year) + "<br>" + esc(pl.deed_office) : "Not sent yet"}</div>
            <div><b>ID</b>${esc(ID_KINDS[pl.id_doc_kind] || "")}</div>
            <div><b>Sent</b>${pl.papers_sent_at ? esc(fmtDate(pl.papers_sent_at.slice(0, 10))) : "—"}</div></div>` : ""}
      </div>`;
    const form = document.getElementById("papers-form");
    if (form) wirePapers(form);
    if (form) form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const r = readPapers(form, pl);
      if (r.bad) { toast(r.bad[1]); const f = form.querySelector(`[name="${r.bad[0]}"]`); if (f) f.focus(); return; }
      const btn = form.querySelector("button[type=submit]"); btn.disabled = true; btn.textContent = "Sending…";
      try { await sendPapers(pl.id, r.d, pl); }
      catch (err) { toast("Couldn't send them: " + (err.message || err)); btn.disabled = false; btn.textContent = "Send my papers"; return; }
      await load(true);
      sessionStorage.removeItem("mb-after-place");
      toast("Sent. We'll check them and let you know.");
      go(back);
    });
  }
  // A photo made no bigger than max pixels on its longer side, as a JPEG; null where the browser can't.
  async function shrinkPhoto(file, max) {
    try {
      if (typeof createImageBitmap !== "function") return null;
      const img = await createImageBitmap(file);
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const ctx = c.getContext && c.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob ? c.toBlob(res, "image/jpeg", 0.85) : res(null));
      return blob && blob.size ? blob : null;
    } catch (e) { return null; }
  }
  async function signedUrl(bucket, path) {
    if (!path) return null;
    const { data } = await sb.storage.from(bucket).createSignedUrl(path, 3600);
    return data ? data.signedUrl : null;
  }
  function loading(msg) { view.innerHTML = `<div class="card" style="text-align:center;padding:40px"><p class="muted" style="margin:0">${esc(msg || "Loading…")}</p></div>`; }

  // The bar under the header says one thing, the same line as the home page banner. It is written
  // in dashboard.html and never rewritten, so it doesn't change as the page loads or as you sign in.
  // While Razorpay is on test keys, owners can't start a paid booking (a test checkout takes no real
  // money) unless the admin ticks "Owners can pay" on the Prices page. They book their free first
  // inspection with a code. The admin can always try a test payment.
  let ownersCanPay = false;
  const isAdmin = () => !!(me && me.profile && me.profile.is_admin);
  const paidOpen = () => C.mode === "live" || ownersCanPay || isAdmin();
  const setBar = () => {};

  // ---------- Data ----------
  async function load(force) {
    if (cache && !force) return cache;
    const [places, bookings, reports, inspectors, offer] = await Promise.all([
      sb.from("properties").select("*").eq("owner_id", me.user.id).order("created_at"),
      sb.from("bookings").select("*").eq("owner_id", me.user.id).order("created_at", { ascending: false }),
      sb.from("reports").select("*"),
      sb.from("inspectors").select("id, name, photo_path, police_verified_on, status"),
      sb.from("pricing_settings").select("first_offer, first_price_paise, quote_email, owners_can_pay").eq("id", 1).maybeSingle(),
    ]);
    if (offer.data) { offerNow = { on: offer.data.first_offer !== false, price: offer.data.first_price_paise }; quoteAddr = offer.data.quote_email || ""; ownersCanPay = offer.data.owners_can_pay === true; setBar(); }
    const err = places.error || bookings.error || reports.error || inspectors.error;
    if (err) throw err;
    cache = { places: places.data, bookings: bookings.data, reports: reports.data, inspectors: inspectors.data };
    return cache;
  }
  const reportFor = (bookingId) => cache.reports.find((r) => r.booking_id === bookingId && r.published_at);
  const placeName = (id) => { const p = cache.places.find((x) => x.id === id); return p ? p.label : "Your place"; };

  function fillSidebar() {
    const p = me.profile || {};
    const name = p.full_name || me.user.email;
    const sName = document.getElementById("s-name"), sLoc = document.getElementById("s-loc");
    sName.textContent = sName.title = name;
    sLoc.textContent = sLoc.title = p.lives_in ? "Lives in " + p.lives_in : me.user.email;
    const ini = initials(p.full_name, me.user.email);
    document.getElementById("s-avatar").textContent = ini;
    document.getElementById("m-avatar").textContent = ini;
    setBar();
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
        ${C.emailSignIn ? `<div class="or"><span>or</span></div>
        <form id="email-form" novalidate>
          <label class="fld">Email<input type="email" name="email" autocomplete="email" placeholder="you@example.com" required></label>
          <button class="btn btn-accent btn-block" type="submit">Email me a sign-in link</button>
        </form>` : `<p class="muted small" style="margin:12px 0 0">Any Google account works, including a Gmail address.</p>`}
        <p class="muted small" style="margin-top:14px">You can look around <a href="#services">our services</a> without signing in.</p>
      </div>`;
    sessionStorage.setItem("mb-next", next || "#home");
    const emailForm = document.getElementById("email-form");
    if (emailForm) emailForm.addEventListener("submit", async (e) => {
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
    await load(true);   // fresh, so a place's check shows as soon as it changes
    const p = me.profile || {};
    const first = (p.full_name || "").split(" ")[0];
    if (!cache.places.length) {
      view.innerHTML = `
        <div class="top-row"><div><h1>Welcome${first ? ", " + esc(first) : ""}</h1><p class="muted" style="margin:0">Start by telling us about your place in Kolkata.</p></div></div>
        ${placeForm()}`;
      wirePlaceForm();
      return;
    }
    const quotes = await Promise.all(cache.places.map((pl) => quote(pl.id).catch(() => null)));
    const upcoming = cache.bookings.find((b) => ["awaiting_payment", "paid", "scheduled", "visited"].includes(b.status));
    const lastDone = cache.bookings.find((b) => reportFor(b.id));
    const lastReport = lastDone && reportFor(lastDone.id);
    view.innerHTML = `
      <div class="top-row">
        <div><h1>Good to see you${first ? ", " + esc(first) : ""}</h1><p class="muted" style="margin:0">${lastReport ? "Here's how your place looked at the last visit." : "Your place and bookings, in one spot."}</p></div>
        <a class="btn btn-accent" href="#services">Browse services</a>
      </div>
      ${cache.places.map((pl, n) => placeCard(pl, pl.id === (lastDone && lastDone.property_id) ? lastReport : null, lastDone, quotes[n])).join("")}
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

  function placeCard(pl, report, booking, q) {
    const findings = report && Array.isArray(report.findings) ? report.findings : [];
    const needs = findings.filter((f) => f.s !== "ok").length;
    return `<div class="card flat-card" style="margin-bottom:14px">
      <div class="info">
        <span class="tag grey">Your place</span> <span class="tag ${PROOF[pl.ownership_status || "none"][1]} verify-tag">${esc(PROOF[pl.ownership_status || "none"][0])}</span>
        <h2 style="font-size:1.5rem;margin:10px 0 2px">${esc(pl.label)}</h2>
        <div class="muted">${esc(areaLine(pl))}</div>
        <p class="small verify-note" style="margin:10px 0 0">${esc(verifyNote(pl))}${papersOpen(pl) ? ` <a href="#place/${pl.id}/papers">${esc(papersLinkText(pl))}</a>` : ""}</p>
        <div class="kv">
          <div><b>Type</b>${esc(placeDesc(pl))}</div>
          <div><b>Who's there</b>${esc(OCCUPANCY[pl.occupancy] || "")}</div>
          ${pl.key_holder ? `<div><b>Key with</b>${esc(pl.key_holder)}</div>` : ""}
          <div><b>Last checked</b>${booking && report ? esc(fmtDate(booking.visit_date)) : "Not yet"}</div>
          ${q ? `<div><b>Next inspection</b>${q.free ? "Free (launch offer)" : q.visit_no === 1 && !q.offer ? rs(q.amount_paise) + " (free with a launch code)" : rs(q.amount_paise) + (q.offer ? " (launch offer)" : q.intro ? " (introductory)" : "")}</div>` : ""}
          <div><b>Papers</b>${esc(PROOF[pl.ownership_status || "none"][0])}</div>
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
      <div class="grow"><h4>${esc(whenText(b))}</h4>
      <div class="muted small">${esc(s ? s.name : b.service_id)} · ${esc(placeName(b.property_id))} · Ref ${esc(b.ref)}${PAID.includes(b.status) && b.visit_code && b.status !== "report_ready" ? " · Visit code " + esc(b.visit_code) : ""}</div></div>
      ${tag(b.status, b)}
    </button>`;
  }

  // ---------- Places ----------
  function placeForm(pl) {
    pl = pl || { kind: "flat", bedrooms: 2, living_rooms: 1, kitchens: 1, bathrooms: 2, occupancy: "empty" };
    const num = (name, label, v, min, max, ph) => `<label class="fld">${label}<input type="number" inputmode="numeric" name="${name}" min="${min}" max="${max}" value="${v ?? ""}" ${ph ? `placeholder="${ph}"` : ""}></label>`;
    const sel = (name, label, v, opts) => `<label class="fld">${label}<select name="${name}">${opts.map(([val, t]) => `<option value="${val}" ${String(val) === String(v) ? "selected" : ""}>${t}</option>`).join("")}</select></label>`;
    const range = (a, b, f) => Array.from({ length: b - a + 1 }, (_, i) => [a + i, f ? f(a + i) : a + i]);
    return `<form class="card form-sec" id="place-form" novalidate style="max-width:640px">
      <h3>${pl.id ? "Edit your place" : "Your place"}</h3>
      <label class="fld">Name it<input name="label" maxlength="120" value="${esc(pl.label)}" placeholder="e.g. Flat 2C, Green Park Apartments" required></label>
      <div class="chips" role="radiogroup" aria-label="Type of place" style="margin-bottom:14px">
        <label class="chip"><input type="radio" name="kind" value="flat" ${pl.kind !== "house" ? "checked" : ""}><span>Flat</span></label>
        <label class="chip"><input type="radio" name="kind" value="house" ${pl.kind === "house" ? "checked" : ""}><span>Independent house</span></label>
      </div>
      <div class="row-2">
        ${sel("bedrooms", "BHK", pl.bedrooms, range(1, 8, (n) => n + " BHK"))}
        ${sel("bathrooms", "Bathrooms", pl.bathrooms, range(1, 8))}
      </div>
      <div class="row-2">
        ${sel("living_rooms", "Living and dining rooms", pl.living_rooms, range(0, 4))}
        ${sel("kitchens", "Kitchens", pl.kitchens, range(1, 3))}
      </div>
      <div class="row-2">
        ${num("carpet_sqft", "Carpet area (sq ft)", pl.carpet_sqft, 100, 20000, "e.g. 900")}
        <span data-for="flat">${num("floor_no", "Which floor (0 = ground)", pl.floor_no, 0, 100, "e.g. 3")}</span>
        <span data-for="house">${num("floors", "How many floors", pl.floors, 1, 10, "e.g. 2")}</span>
      </div>
      <div class="chips" style="margin-bottom:14px">
        <label class="chip"><input type="checkbox" name="has_terrace" ${pl.has_terrace ? "checked" : ""}><span>Terrace</span></label>
        <label class="chip"><input type="checkbox" name="has_garden" ${pl.has_garden ? "checked" : ""}><span>Garden</span></label>
      </div>
      <p class="muted small" id="rooms-count" style="margin:-4px 0 14px"></p>
      <div class="row-2">
        <label class="fld">Area<input name="locality" maxlength="120" value="${esc(pl.locality)}" placeholder="e.g. Salt Lake"></label>
        <label class="fld">Pin code<input name="pincode" inputmode="numeric" maxlength="6" value="${esc(pl.pincode)}" placeholder="e.g. 700091" required></label>
      </div>
      <div class="row-2">
        <label class="fld">City or town<input name="city" maxlength="60" value="${esc(pl.city)}" placeholder="e.g. Kolkata, Sonarpur, Howrah" ${pl.id ? "" : "required"}></label>
        <label class="fld">District<select name="district" ${pl.id ? "" : "required"}><option value="">Choose</option>${DISTRICTS.map((d, i) => `${i === 5 ? `<option disabled>──────────</option>` : ""}<option ${pl.district === d ? "selected" : ""}>${d}</option>`).join("")}</select></label>
      </div>
      ${sel("occupancy", "Who's living there", pl.occupancy, Object.entries(OCCUPANCY))}
      <div class="row-2">
        <span data-for="flat"><label class="fld">Flat number<input name="flat_no" maxlength="40" value="${esc(pl.flat_no)}" placeholder="e.g. Flat 2C, Block B"></label></span>
        <label class="fld">Building or complex name<input name="building" maxlength="120" value="${esc(pl.building)}" placeholder="e.g. Green Park Apartments (if any)"></label>
      </div>
      <label class="fld">Street address<textarea name="address" rows="2" maxlength="400" placeholder="e.g. 12 Lake Road (your house number goes here)">${esc(pl.address)}</textarea></label>
      <p class="muted small" style="margin:-6px 0 14px">Only your sakha (property inspector) sees your address. Their map uses the building and street, not the flat number.</p>
      <label class="fld">Who usually holds the key<input name="key_holder" maxlength="120" value="${esc(pl.key_holder)}" placeholder="e.g. Building caretaker"></label>
      <p class="muted small">Rooms, area and pin code set the price after your first 3 inspections. Our sakha (property inspector) checks them on the first visit.</p>
      ${pl.id ? "" : `<h3 style="margin-top:22px">Show the place is yours</h3>
        <p class="small" style="margin:0 0 12px"><b>You can add these now or later.</b> Leave this part empty to save your place first: we need the papers before we send a sakha (property inspector), and before a free first inspection is booked.</p>${papersFields()}`}
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">
        <button class="btn btn-primary" type="submit">${pl.id ? "Save changes" : "Save my place"}</button>
        ${pl.id ? `<a class="btn btn-accent" href="#home">Cancel</a>` : ""}
      </div>
    </form>`;
  }
  function wirePlaceForm(id) {
    const form = document.getElementById("place-form");
    wirePapers(form);
    const sync = () => {
      const fd = new FormData(form), house = fd.get("kind") === "house";
      form.querySelectorAll('[data-for="flat"]').forEach((el) => { el.hidden = house; });
      form.querySelectorAll('[data-for="house"]').forEach((el) => { el.hidden = !house; });
      const n = ["bedrooms", "living_rooms", "kitchens", "bathrooms"].reduce((t, k) => t + Number(fd.get(k) || 0), 0);
      document.getElementById("rooms-count").textContent = `That's ${n} rooms for pricing: bedrooms, living rooms, kitchens and bathrooms.`;
    };
    form.addEventListener("change", sync);
    sync();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const txt = (k) => String(fd.get(k) || "").trim() || null;
      const int = (k) => (String(fd.get(k) ?? "").trim() === "" ? null : Number(fd.get(k)));
      const house = fd.get("kind") === "house";
      const row = {
        label: txt("label"), kind: house ? "house" : "flat", locality: txt("locality"), address: txt("address"), flat_no: house ? null : txt("flat_no"), building: txt("building"),
        key_holder: txt("key_holder"), pincode: txt("pincode"), city: txt("city"), district: txt("district"), occupancy: fd.get("occupancy"),
        bedrooms: int("bedrooms"), living_rooms: int("living_rooms"), kitchens: int("kitchens"), bathrooms: int("bathrooms"),
        carpet_sqft: int("carpet_sqft"), floor_no: house ? null : int("floor_no"), floors: house ? int("floors") : null,
        has_terrace: fd.get("has_terrace") === "on", has_garden: fd.get("has_garden") === "on",
      };
      const bad = !row.label ? ["label", "Give your place a name, like its flat number and building."]
        : !(row.carpet_sqft >= 100 && row.carpet_sqft <= 20000) ? ["carpet_sqft", "Add the carpet area in sq ft (between 100 and 20,000)."]
        : !/^[1-9][0-9]{5}$/.test(row.pincode || "") ? ["pincode", "Add the 6-digit pin code."]
        : !id && !row.city ? ["city", "Add the city or town, like Kolkata or Sonarpur."]
        : row.city && row.city.length < 2 ? ["city", "Write the city or town in full."]
        : !id && !row.district ? ["district", "Choose the district."]
        : !house && row.floor_no != null && !(row.floor_no >= 0 && row.floor_no <= 100) ? ["floor_no", "Check the floor number."]
        : house && row.floors != null && !(row.floors >= 1 && row.floors <= 10) ? ["floors", "Check the number of floors."] : null;
      if (bad) { toast(bad[1]); form.querySelector(`[name="${bad[0]}"]`).focus(); return; }
      const papers = id || !papersTouched(form) ? null : readPapers(form);
      if (papers && papers.bad) { toast(papers.bad[1]); const f = form.querySelector(`[name="${papers.bad[0]}"]`); if (f) f.focus(); return; }
      const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
      const res = id ? await sb.from("properties").update(row).eq("id", id) : await sb.from("properties").insert(row).select("id").single();
      btn.disabled = false;
      if (res.error) { toast("Couldn't save: " + res.error.message); return; }
      if (papers) {
        btn.disabled = true; btn.textContent = "Sending your papers…";
        try { await sendPapers(res.data.id, papers.d); }
        catch (err) {
          await load(true);
          toast("Your place is saved, but the papers didn't go through: " + (err.message || err) + " Try again here.");
          go("#place/" + res.data.id + "/papers");
          return;
        }
      }
      await load(true);
      toast(id ? "Saved." : papers ? "Your place and papers are saved. We'll check the papers and let you know." : "Your place is saved. Add its papers when you have them to hand.");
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
    view.innerHTML = `<a href="#home" class="small">← Back</a><div style="margin-top:12px">${placeForm(pl)}</div>
      ${pl ? `<div class="card" style="max-width:640px;margin-top:14px"><b>Papers</b> <span class="tag ${PROOF[pl.ownership_status || "none"][1]}">${esc(PROOF[pl.ownership_status || "none"][0])}</span>
        <p class="small" style="margin:8px 0 0">${papersNote(pl)} <a href="#place/${pl.id}/papers">${papersOpen(pl) ? esc(papersLinkText(pl)) : "See what you sent"}</a></p></div>` : ""}`;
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
        <div class="foot"><span>${soon ? '<span class="muted small" style="font-weight:600">Join the waitlist</span>' : headPrice(s)}</span><span style="color:var(--teal)">View →</span></div></div>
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
    sheet.classList.remove("form");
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
        ${soon ? "" : `<div class="price-line"><b>${inr(s.price)}</b><span class="muted small">per visit · ${esc(s.duration)}</span></div>${offerNote() ? `<p class="small" style="margin-top:-4px"><b>${esc(offerNote())}</b></p>` : ""}${s.priceNote ? `<p class="muted small" style="margin-top:-4px">${esc(s.priceNote)}</p>` : ""}`}
        <p>${esc(s.description)}</p>
        <h4>What's included</h4>
        <ul class="check-list">${s.includes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        ${s.notIncluded ? `<h4>Not included</h4><p class="muted small">${esc(s.notIncluded)}</p>` : ""}
        <div class="cta">${soon
          ? `<button class="btn btn-primary btn-block" data-act="waitlist" data-id="${s.id}">Tell me when it launches</button>`
          : `<a class="btn btn-primary btn-block" href="#book/${s.id}">Book · ${headPrice(s).replace(/^From/, "from")}</a>`}</div>
      </div>`);
  }

  // Headline price for a service: the launch-offer price for an inspection while it runs.
  function headPrice(s) {
    if (s.id !== "inspection") return inr(s.price);
    const on = offerNow ? offerNow.on : false, p = offerNow ? offerNow.price : 149900;
    return on ? (p ? `From ${rs(p)}` : "First one free") : inr(s.price);
  }

  // The launch offer in one line, from the current settings (or the sample wording before they load).
  function offerNote() {
    if (!offerNow) return svc("inspection") && svc("inspection").offerNote;
    if (!offerNow.on) return "₹1,499 for each of your first 3 inspections. Have a launch code? Enter it when you book and your first inspection is free.";
    return `Launch offer: your first inspection is ${offerNow.price ? rs(offerNow.price) : "free"}${offerNow.price ? "" : ", once we've checked your papers for the place"}. Then ₹1,499 for each of your next 2.`;
  }

  // ---------- Booking and payment ----------
  // A code that makes the first inspection free: only offered on a first inspection.
  function codeBox(q) {
    if (q.by_code) return `<p class="small" style="margin:10px 0 0">Code <b>${esc(q.by_code)}</b> applied. <a href="#" id="code-remove">Remove</a></p>`;
    if (q.visit_no !== 1 || q.free) return "";
    return `<details class="small" id="code-box" style="margin-top:10px" open><summary>Have a code?</summary>
      <div style="margin-top:8px;gap:8px;display:flex">
        <input id="code-in" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Code" aria-label="Code" value="${esc(C.launchCode || "")}" style="flex:1;text-transform:uppercase">
        <button type="button" class="btn" id="code-apply">Apply</button></div>
      <p class="muted small" id="code-msg" style="margin:6px 0 0"></p></details>`;
  }
  // The quote as it is with a working code: the same visit, free.
  const withCode = (q, code) => ({ ...q, free: true, by_code: code, list_price_paise: q.amount_paise, amount_paise: 0 });

  function priceBox(s, q) {
    const n = q.visit_no;
    const head = `<h3 style="font-family:var(--font);font-weight:700">Your price</h3>
      <p class="muted small" style="margin:0 0 8px">This is your ${ord(n)} inspection with us.</p>`;
    let body;
    if (q.free) {
      const left = q.intro_left_after;
      body = `
        <div class="offer-badge">${q.by_code ? "Code " + esc(q.by_code) + ": first inspection free" : "Launch offer: first inspection free"}</div>
        <div class="line"><span>${esc(s.name)}<br><span class="muted small">Your first inspection is on us</span></span><span><s class="muted">${rs(q.list_price_paise || q.intro_price_paise)}</s> ₹0</span></div>
        <div class="line total"><span>Total</span><span>Free</span></div>
        <p class="small" style="margin:10px 0 0">We set up a free inspection once we've checked your papers for the place. One free inspection per account.</p>
        <p class="small" style="margin:8px 0 0">${left ? `After this, your next <b>${left}</b> cost ${rs(q.intro_price_paise)} each.` : ""}
          From your ${ord(q.intro_visits + 1)}, this place costs <b>${rs(q.after_intro_paise)}</b> an inspection.</p>`;
      return `${head}${body}${codeBox(q)}
      <button class="btn btn-primary btn-block" type="submit" style="margin-top:12px">Book free inspection</button>
      <p class="muted small" style="margin:10px 0 0">No payment needed. Our sakha (property inspector) checks your rooms and area on the visit, and those set the later price.</p>`;
    } else if (q.offer) {
      const left = q.intro_left_after;
      body = `
        <div class="offer-badge">Launch offer: first inspection ${rs(q.amount_paise)}</div>
        <div class="line"><span>${esc(s.name)}<br><span class="muted small">Your first inspection, at the launch price</span></span><span>${q.intro_price_paise > q.amount_paise ? `<s class="muted">${rs(q.intro_price_paise)}</s> ` : ""}${rs(q.amount_paise)}</span></div>
        <div class="line total"><span>Total</span><span>${rs(q.amount_paise)}</span></div>
        <p class="small" style="margin:10px 0 0">${left ? `After this, your next <b>${left}</b> cost ${rs(q.intro_price_paise)} each.` : ""}
          From your ${ord(q.intro_visits + 1)}, this place costs <b>${rs(q.after_intro_paise)}</b> an inspection.</p>`;
    } else if (q.intro) {
      const left = q.intro_left_after;
      body = `
        <div class="line"><span>${esc(s.name)}<br><span class="muted small">Introductory price, ${n} of your first ${q.intro_visits}</span></span><span>${rs(q.amount_paise)}</span></div>
        <div class="line total"><span>Total</span><span>${rs(q.amount_paise)}</span></div>
        <p class="small" style="margin:10px 0 0">${left ? `After this you have <b>${left} more</b> at ${rs(q.intro_price_paise)}.` : "This is your last introductory inspection."}
          From your ${ord(q.intro_visits + 1)}, this place costs <b>${rs(q.after_intro_paise)}</b> an inspection.</p>`;
    } else {
      body = `
        <div class="line"><span>${esc(s.name)}<br><span class="muted small">Set by your place's size and value</span></span><span>${rs(q.amount_paise)}</span></div>
        <div class="line total"><span>Total</span><span>${rs(q.amount_paise)}</span></div>
        <p class="muted small" style="margin:10px 0 0">${q.intro_visits === 1 ? "Your introductory inspection" : `Your ${q.intro_visits} introductory inspections`} at ${rs(q.intro_price_paise)} ${q.intro_visits === 1 ? "is" : "are"} used up.</p>`;
    }
    return `${head}${body}
      <div class="line"><span>Taxes</span><span class="muted">included</span></div>${codeBox(q)}
      ${paidOpen() ? `<button class="btn btn-primary btn-block" type="submit" style="margin-top:12px">Pay ${rs(q.amount_paise)}</button>`
        : `<button class="btn btn-primary btn-block" type="button" disabled style="margin-top:12px">Paid inspections open soon</button>
      <p class="small" style="margin:10px 0 0">${n === 1 ? "Have a launch code? Add it above and your first inspection is free." : "For now we're only booking free first inspections with a launch code."}</p>`}
      <p class="muted small" style="margin:10px 0 0">${q.offer ? "Our sakha (property inspector) checks your rooms and area on the visit, and those set the later price."
        : q.intro ? "Introductory inspections stay at " + rs(q.intro_price_paise) + " whatever the size. Our sakha (property inspector) checks your rooms and area on the visit, and those set the later price."
        : "If our sakha (property inspector) counts different rooms or area from what you entered, the price is worked out again after the visit: you pay the difference, or we refund it."}</p>
      ${paidOpen() ? `<p class="muted small" style="margin:8px 0 0">Secure payment by Razorpay: UPI, cards (Indian and international) and netbanking.${C.mode === "live" ? "" : " Test mode: no real money moves."}</p>` : ""}`;
  }

  async function renderBook(id) {
    const s = svc(id);
    if (!s || s.status !== "available") { location.hash = "#services"; return; }
    setActive("services");
    loading();
    await load(true);   // fresh, so a place we've just verified can be booked straight away
    if (!cache.places.length) {
      sessionStorage.setItem("mb-after-place", "#book/" + id);
      view.innerHTML = `<div class="top-row"><div><h1>First, your place</h1><p class="muted" style="margin:0">Tell us which place to inspect, then pick a time.</p></div></div>${placeForm()}`;
      wirePlaceForm();
      return;
    }
    view.innerHTML = `
      <a href="#service/${s.id}" class="small">← Back to ${esc(s.name)}</a>
      <div class="top-row" style="margin-top:10px"><div><h1>Book: ${esc(s.name)}</h1><p class="muted" style="margin:0">Takes about a minute. Times are Kolkata time (IST).</p></div></div>
      ${F.flowHtml()}
      <form class="book-layout" id="book-form" novalidate>
        <div>
          <div class="card form-sec"><h3>1. Which place</h3>
            <label class="fld">Place<select name="property_id">${cache.places.map((p) => `<option value="${p.id}">${esc(p.label)}${p.locality ? ", " + esc(p.locality) : ""}</option>`).join("")}</select></label>
            <p class="muted small" id="place-desc" style="margin:-4px 0 8px"></p>
            <a class="small" href="#place/new" data-after="#book/${s.id}">+ Add another place</a></div>
          <div class="card form-sec"><h3>2. When</h3>
            <div class="row-2">
              <label class="fld">Visit date<input type="date" name="visit_date" min="${minDate()}" value="${minDate()}" required></label>
              <label class="fld">Time slot (IST)<select name="time_slot">${SLOTS.map((t) => `<option>${t}</option>`).join("")}</select></label>
            </div>
            <p class="muted small" id="when-local" style="margin:-4px 0 0"></p></div>
          <div class="card form-sec"><h3>3. Getting in</h3>
            <div class="chips" role="radiogroup" aria-label="Who opens the door">
              ${KEY_KINDS.map((k, n) => `<label class="chip"><input type="radio" name="key_holder_kind" value="${k}" ${n === 0 ? "checked" : ""}><span>${k}</span></label>`).join("")}</div>
            <p class="muted small" id="spare-note" hidden style="margin:12px 0 0">Choose this if we already hold a spare key for this place, or you'll send one before the visit. We'll be in touch about where to send it. Add someone nearby below if you like.</p>
            <div class="row-2" style="margin-top:14px">
              <label class="fld"><span id="kc-label">Their name</span><input name="key_contact_name" maxlength="80" placeholder="e.g. Bikash da"></label>
              <label class="fld">Their phone<input name="key_contact_phone" type="tel" maxlength="20" placeholder="+91 …"></label>
            </div>
            <p class="muted small" style="margin:0">We message them before the visit with the time and who's coming.</p></div>
          <div class="card form-sec" id="proof-sec"><h3>4. Papers for this place</h3><div id="proof-body"></div></div>
          <div class="card form-sec"><h3>5. Anything to look at closely?</h3>
            <div class="chips">${FOCUS.map((f) => `<label class="chip"><input type="checkbox" name="focus" value="${f}"><span>${f}</span></label>`).join("")}</div>
            <label class="fld" style="margin-top:14px">Notes for your sakha (optional)<textarea name="notes" rows="3" maxlength="1000" placeholder="e.g. Please check the bedroom 2 damp patch again"></textarea></label></div>
          <div class="card form-sec"><h3>6. Your summary</h3>
            <label class="fld">Language<select name="summary_language"><option>English</option><option>Bengali</option><option>Hindi</option></select></label></div>
          <div class="card form-sec" id="promise-sec"><h3>7. Your promises</h3>
            <div class="chips" style="flex-direction:column">${promiseBoxes(BOOKING_PROMISES, "promise")}</div></div>
        </div>
        <div class="card summary" id="price-box" aria-live="polite">
          <p class="muted small" style="margin:0">Working out your price…</p>
        </div>
      </form>`;
    const form = document.getElementById("book-form");
    const box = document.getElementById("price-box");
    let current = null, base = null;
    const autoTried = new Set();   // places where the launch code was tried by itself, once
    // Shows the price box for the quote, with the code box wired up.
    const showBox = () => {
      box.innerHTML = priceBox(s, current);
      const later = document.getElementById("papers-later");
      if (later) later.hidden = true;
      const inp = document.getElementById("code-in"), apply = document.getElementById("code-apply"), rm = document.getElementById("code-remove");
      if (rm) rm.addEventListener("click", (e) => { e.preventDefault(); current = base; showBox(); });
      if (!inp) return;
      const msg = document.getElementById("code-msg");
      const go = async (quiet) => {
        const code = inp.value.toUpperCase().replace(/\s+/g, "");
        if (!code) { inp.focus(); return; }
        apply.disabled = true; msg.textContent = "Checking…";
        const placeId = form.querySelector("[name=property_id]").value;
        const { data, error } = await sb.rpc("check_offer_code", { p_code: code, p_property: placeId });
        apply.disabled = false;
        if (error) { msg.textContent = "Couldn't check the code: " + error.message; return; }
        if (!data || !data.ok) { msg.textContent = (data && data.error) || "That code doesn't work."; return; }
        if (!base || placeId !== base.property_id) return;
        current = withCode(base, data.code);
        showBox();
        if (!quiet) toast("Code applied: your first inspection is free.");
      };
      apply.addEventListener("click", () => go());
      // While paid inspections aren't open, the launch code is the way to book: try it straight away.
      if (!paidOpen() && C.launchCode && base && !autoTried.has(base.property_id)) { autoTried.add(base.property_id); go(true); }
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
    };
    const showPrice = async () => {
      const sel = form.querySelector("[name=property_id]"), id = sel.value, pl = cache.places.find((p) => p.id === id);
      document.getElementById("place-desc").innerHTML = pl ? `${esc(placeDesc(pl))} · ${esc(roomsDesc(pl))} · <a href="#place/${pl.id}" data-after="#book/${s.id}">edit</a>` : "";
      const st = (pl && pl.ownership_status) || "none";
      document.getElementById("proof-body").innerHTML = !pl ? "" : `<div style="margin:0 0 8px"><span class="tag ${PROOF[st][1]} verify-tag">${esc(PROOF[st][0])}</span></div><p class="small" style="margin:0">${papersNote(pl)}${papersOpen(pl)
          ? ` <a href="#place/${pl.id}/papers" data-after="#book/${s.id}">${esc(papersLinkText(pl))}</a>.</p>
            ${st === "free_ok" ? "" : `<p class="muted small" style="margin:8px 0 0">It takes a few minutes: the assessment number from your property tax bill, your electricity consumer number, your deed's number, year and office, photos or PDFs of your tax bill, electricity bill and ID, and two photos from the deed.</p>
            <p class="muted small" id="papers-later" hidden style="margin:8px 0 0"></p>`}` : "</p>"}
        ${placeOkToBook(pl) ? "" : `<p class="small not-bookable" style="margin:10px 0 0"><b>You can book once this place is verified.</b> We'll email you as soon as it is.</p>`}`;
      current = base = null;
      box.innerHTML = `<p class="muted small" style="margin:0">Working out your price…</p>`;
      let q;
      try { q = await quote(id); } catch (e) { box.innerHTML = `<p class="muted small" style="margin:0">Couldn't work out the price: ${esc(e.message)}</p>`; return; }
      if (sel.value !== id) return;
      current = base = q;
      showBox();   // a free first inspection says the papers are needed now
    };
    form.querySelector("[name=property_id]").addEventListener("change", showPrice);
    showPrice();
    const syncWhen = () => {
      const fd = new FormData(form), spare = fd.get("key_holder_kind") === SPARE_KEY;
      const w = F.visitWhen({ visit_date: fd.get("visit_date"), time_slot: fd.get("time_slot") }, myTz());
      document.getElementById("when-local").textContent = w.local ? "That's " + w.local + "." : "";
      document.getElementById("spare-note").hidden = !spare;
      document.getElementById("kc-label").textContent = spare ? "Someone nearby (optional)" : "Their name";
    };
    form.addEventListener("change", (e) => { if (e.target.name !== "property_id") syncWhen(); });
    form.addEventListener("input", (e) => { if (e.target.name === "visit_date") syncWhen(); });
    syncWhen();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (e.submitter && e.submitter.id === "code-apply") return;
      const fd = new FormData(form);
      const body = {
        service_id: s.id, property_id: fd.get("property_id"), visit_date: fd.get("visit_date"), time_slot: fd.get("time_slot"),
        key_holder_kind: fd.get("key_holder_kind"), key_contact_name: String(fd.get("key_contact_name") || "").trim(),
        key_contact_phone: String(fd.get("key_contact_phone") || "").trim(), focus: fd.getAll("focus"),
        notes: String(fd.get("notes") || "").trim(), summary_language: fd.get("summary_language"),
      };
      if (current && current.by_code) body.offer_code = current.by_code;
      const spare = body.key_holder_kind === SPARE_KEY;
      if ((!spare || body.key_contact_name || body.key_contact_phone) && (!body.key_contact_name || !body.key_contact_phone)) {
        toast(spare ? "Add both the name and phone of the person nearby, or leave both empty." : "Please add the key holder's name and phone.");
        form.querySelector(`[name="${body.key_contact_name ? "key_contact_phone" : "key_contact_name"}"]`).focus();
        return;
      }
      const bpl = cache.places.find((p) => p.id === body.property_id), bst = (bpl && bpl.ownership_status) || "none";
      if (bst === "declined") { toast("We couldn't confirm this place is yours, so we can't book it. Write to us if you think that's wrong."); return; }
      if (!current) { toast("Wait a moment for the price to load."); return; }
      if (!current.free && !paidOpen()) { toast("Paid inspections open soon. With a launch code, your first inspection is free."); return; }
      if (!placeOkToBook(bpl)) { toast("You can book an inspection once your place is verified. We'll email you as soon as it is."); const ps = document.getElementById("proof-sec"); if (ps.scrollIntoView) ps.scrollIntoView({ block: "center" }); return; }
      if (!current.free && bst === "free_ok") { toast("We still need to check the deed for this place. You can book a paid inspection once it's fully verified."); return; }
      const untick = [...form.querySelectorAll("[name=promise]")].find((c) => !c.checked);
      if (untick) { toast("Tick the three boxes in section 7 first."); if (untick.scrollIntoView) untick.scrollIntoView({ block: "center" }); untick.focus(); return; }
      body.declare_version = BOOKING_PROMISES.version;
      const btn = form.querySelector("button[type=submit]"), label = btn.textContent;
      btn.disabled = true;
      btn.textContent = current.free ? "Booking…" : "Starting payment…";
      await pay(body, () => { btn.disabled = false; btn.textContent = label; }, current);
    });
  }

  // Creates (or reuses) the order, opens Razorpay Checkout, then confirms on the server.
  async function pay(body, done, quoted) {
    const { data, error } = await sb.functions.invoke("create-order", { body });
    if (error) {
      const msg = await fnError(error);
      toast(msg);
      done && done();
      try { const b = await error.context.clone().json(); if (b.ref) { await load(true); location.hash = "#booking/" + b.ref; } } catch (e) {}
      return;
    }
    await load(true);
    if (data.free) { location.hash = "#booking/" + data.ref + "/paid"; return; }
    if (quoted && data.amount !== quoted.amount_paise && !data.repriced) toast("The price changed to " + rs(data.amount) + " since the page loaded.");
    if (data.repriced) toast("The price changed to " + rs(data.amount) + ", since you've had other inspections since you started this booking.");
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

  // ---------- Walkthrough recordings from the inspector's phone ----------
  const fmtWhen = (iso, tz) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: tz || "Asia/Kolkata" });
  const mins = (s) => s == null ? "" : s < 60 ? s + " sec" : Math.round(s / 60) + " min";
  const metres = (a, b) => {
    const r = (x) => (x * Math.PI) / 180, R = 6371000;
    const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
  };
  const mapLink = (lat, lng) => `https://www.google.com/maps?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
  const distText = (m) => (m < 1000 ? m + " m" : (m / 1000).toFixed(1) + " km");

  // The owner's card: every finished recording, ready to play the moment it's uploaded.
  function walkCard(videos, inspName, tz) {
    if (!videos.length) return "";
    return `<div class="card walk-card" style="margin-top:14px">
      <h3 style="margin:0 0 4px">Walkthrough video${videos.length > 1 ? "s" : ""}</h3>
      <p class="muted small" style="margin:0 0 10px">Recorded in one take by your sakha${inspName ? ", " + esc(inspName) + "," : ""} straight from their phone. It's yours to watch any time.</p>
      ${videos.map((v) => `<div class="walk-row" data-video="${esc(v.id)}">
        <div class="small"><b>${esc(fmtWhen(v.started_at, tz))}</b>${v.duration_s ? " · " + esc(mins(v.duration_s)) : ""}</div>
        <button class="btn btn-primary" data-act="play-walk" data-id="${esc(v.id)}" data-mime="${esc(v.mime)}"${v.storage === "drive" ? ' data-drive="1"' : ""} style="margin-top:8px">▶ Play</button></div>`).join("")}
    </div>`;
  }
  // at: seconds into the video to start from (a photo or room chip), or 0.
  const driveAt = (url, at) => at > 0 ? url + "?t=" + Math.floor(at) : url;
  async function playWalk(btn, at = 0) {
    btn.disabled = true;
    // A Drive video opens in Google Drive itself, so none of it passes through our server. The tab is
    // opened now, while the tap still counts, or the browser would block it after the wait.
    const tab = btn.dataset.drive ? window.open("", "_blank") : null;
    const { data, error } = await sb.functions.invoke("video-access", { body: btn.dataset.test ? { action: "test_play", test_id: btn.dataset.id } : { action: "play", video_id: btn.dataset.id } });
    if (error || !data || !(data.url || data.open)) {
      try { tab && tab.close(); } catch (e) {}
      let msg = "Couldn't open the video.";
      try { const j = await error.context.json(); if (j.error) msg = j.error; } catch (e) {}
      toast(msg); btn.disabled = false; return;
    }
    if (data.kind === "drive") {
      if (tab) { try { tab.opener = null; tab.location.href = driveAt(data.open, at); } catch (e) {} }
      const who = data.as ? ` Sign in to Google as <b>${esc(data.as)}</b> if it asks.` : "";
      btn.outerHTML = `<a class="btn btn-primary" data-drive-open href="${esc(data.open)}" target="_blank" rel="noopener noreferrer" style="margin-top:8px">▶ Watch in Google Drive</a>
        <p class="small muted" style="margin:6px 0 0">It opens in Google Drive, or its app on a phone.${who} A video sent in the last hour may still be getting ready there.</p>`
        + (data.share_error ? `<p class="small" style="margin:6px 0 0;color:var(--bad,#b3261e)">Not shared with the owner yet: ${esc(data.share_error)}</p>` : "");
      return;
    }
    try { tab && tab.close(); } catch (e) {}
    const canPlay = document.createElement("video").canPlayType(data.mime || btn.dataset.mime);
    btn.outerHTML = `<div class="video-box" style="margin-top:8px"><video controls playsinline preload="metadata" src="${esc(data.url)}"></video></div>`
      + (canPlay ? "" : `<p class="small" style="margin:6px 0 0">If it doesn't play here, <a href="${esc(data.url)}" target="_blank" rel="noopener noreferrer">download the video</a> and open it on a computer.</p>`);
  }

  // The admin's card: each recording with the phone's times and places, to check it was made there and then.
  function walkAdminCard(videos, earlier, b) {
    const ready = videos.filter((v) => v.status === "ready");
    return `<div class="card" style="margin-top:14px"><h3 style="margin:0 0 4px">Walkthrough recordings</h3>
      ${!videos.length ? `<p class="muted small" style="margin:0">None yet. The sakha records from their phone link (Sakhas page), and it shows here and on the owner's booking as soon as it's uploaded.</p>`
      : videos.map((v) => {
        const start = v.start_lat != null ? { lat: v.start_lat, lng: v.start_lng } : null;
        const end = v.end_lat != null ? { lat: v.end_lat, lng: v.end_lng } : null;
        const ref = earlier.filter((x) => x.start_lat != null && x.id !== v.id);
        const near = start && ref.length ? Math.min(...ref.map((x) => metres(start, { lat: x.start_lat, lng: x.start_lng }))) : null;
        const dayOff = Math.abs(Date.parse(v.started_at) - Date.parse(b.visit_date + "T06:30:00Z")) > 2 * 864e5;
        return `<div data-walk="1" data-rec="${esc(v.rec_key || v.id)}" style="border-top:1px solid var(--line);padding-top:10px;margin-top:10px">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="tag ${v.status === "ready" ? "green" : "grey"}">${v.status === "ready" ? "Uploaded" : v.status === "uploading" ? "Uploading" : String(v.object_key || "").startsWith("discarded/") ? "Deleted by the sakha" : "Dropped"}</span>
            <b class="small">${esc(fmtWhen(v.started_at))} IST</b><span class="muted small">phone clock${v.duration_s ? " · " + esc(mins(v.duration_s)) : ""}${v.bytes ? " · " + Math.round(v.bytes / 1048576) + " MB" : ""}</span></div>
          <div class="small" style="margin-top:6px">${String(v.object_key || "").startsWith("discarded/") ? `Deleted on the phone to record again at ${esc(fmtWhen(v.received_at))} IST (our clock). Nothing of it was sent.` : `Upload ${v.completed_at ? "finished " + esc(fmtWhen(v.completed_at)) : "started " + esc(fmtWhen(v.received_at))} IST (our clock)`}</div>
          <div class="small">${start ? `Start: <a href="${esc(mapLink(start.lat, start.lng))}" target="_blank" rel="noopener noreferrer">map</a>${v.start_accuracy_m ? " ±" + Math.round(v.start_accuracy_m) + " m" : ""}` : "Start: no location"}
            · ${end ? `End: <a href="${esc(mapLink(end.lat, end.lng))}" target="_blank" rel="noopener noreferrer">map</a>${start ? " (" + distText(metres(start, end)) + " from start)" : ""}` : "End: no location"}</div>
          ${near != null ? `<div class="small ${near > 300 ? "" : "muted"}">${near > 300 ? "⚠ " : ""}${distText(near)} from earlier recordings at this place</div>` : ""}
          ${dayOff ? `<div class="small">⚠ Recorded more than 2 days from the visit date</div>` : ""}
          ${!start && !end ? `<div class="small">⚠ The phone gave no location</div>` : ""}
          ${v.status === "ready" ? `<button class="btn btn-accent" data-act="play-walk" data-id="${esc(v.id)}" data-mime="${esc(v.mime)}"${v.storage === "drive" ? ' data-drive="1"' : ""} style="margin-top:8px">▶ Play</button>` : ""}
          ${v.status === "ready" ? roomChips(v.room_marks, v.rec_key || v.id) : ""}
        </div>`;
      }).join("")}
      ${ready.length ? `<p class="muted small" style="margin:10px 0 0">The owner can already watch ${ready.length > 1 ? "these" : "it"} on their booking.</p>` : ""}</div>`;
  }

  // ---------- Photos the sakha took while recording ----------
  // Grouped by room (meter readings on their own), each with the moment in the video it was taken.
  const clockOf = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.round(s || 0) % 60).padStart(2, "0")}`;
  const photoMap = {};
  async function loadPhotos(body) {
    const { data, error } = await sb.functions.invoke("video-access", { body: { action: "photos", ...body } });
    if (error || !data || !Array.isArray(data.photos)) return null;
    for (const p of data.photos) photoMap[p.id] = p;
    return data.photos;
  }
  function byRoom(photos) {
    const groups = new Map();
    for (const p of photos) { const k = p.kind === "meter" ? "Meter reading" : p.room || "Other"; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
    return [...groups.entries()].sort((a, b) => (a[0] === "Meter reading") - (b[0] === "Meter reading"));
  }
  // where: "booking" (admin, can attach and delete) or "test" (admin, can delete).
  // Beside the meter reading photos on a visit: the consumer number from the papers, and the admin's tick.
  function meterPanel(m) {
    return `<div class="meter-check" data-booking="${esc(m.booking)}">
      <div class="small" style="margin:6px 0">Consumer number on the electricity bill: ${m.consumer ? `<b>${esc(m.consumer)}</b>${m.supplier ? " (" + esc(SUPPLIERS[m.supplier] || "") + ")" : ""}` : "<i>not sent with this place's papers</i>"}</div>
      <label class="chip" style="align-items:flex-start;text-align:left;width:100%"><input type="checkbox" data-act="meter-match" ${m.match ? "checked" : ""} ${m.consumer ? "" : "disabled"}>
        <span><b>Consumer number on the meter matches the electricity bill</b><br><span class="muted small">Open the meter photo and compare. The number is often painted or stuck on the meter or its box.${m.at ? " Ticked " + esc(fmtWhen(m.at)) + " IST." : ""}</span></span></label></div>`;
  }
  function photosHtml(photos, where, meter) {
    if (meter && !photos.some((p) => p.kind === "meter")) {
      const none = `<div class="ph-room"><div class="small"><b>⚡ Meter reading</b> <span class="muted">· 0</span></div><p class="muted small" style="margin:4px 0">No meter reading photo from this visit yet.</p>${meterPanel(meter)}</div>`;
      return (photos.length ? photosHtml(photos, where) : "") + none;
    }
    if (!photos.length) return `<p class="muted small" style="margin:0">${where === "test" ? "No photos in this test." : "No photos yet. The sakha takes them with the Photo button while recording, and marks each one Problem or Meter."}</p>`;
    return byRoom(photos).map(([room, list]) => `<div class="ph-room"><div class="small"><b>${room === "Meter reading" ? "⚡ " : ""}${esc(room)}</b> <span class="muted">· ${list.length}</span></div>
      ${room === "Meter reading" && meter ? meterPanel(meter) : ""}
      <div class="ph-grid">${list.map((p) => `<figure class="ph" data-photo="${esc(p.id)}">
        <a href="${esc(p.url || "")}" target="_blank" rel="noopener noreferrer"><img src="${esc(p.url || "")}" alt="${esc(room)} photo" loading="lazy"></a>
        <figcaption class="small">${p.rec_key ? `<button class="linkish" type="button" data-act="photo-jump" data-rec="${esc(p.rec_key)}" data-at="${Number(p.at_s) || 0}">▶ ${clockOf(p.at_s)}</button>` : ""}
          ${p.note ? `<div>“${esc(p.note)}”</div>` : ""}
          ${where === "booking" ? `<button class="linkish" type="button" data-act="photo-attach" data-id="${esc(p.id)}">Attach to a finding</button>` : ""}
          <button class="linkish danger" type="button" data-act="photo-del" data-id="${esc(p.id)}">Delete</button></figcaption></figure>`).join("")}</div></div>`).join("");
  }
  // Chapters under a recording: where each room starts, to jump straight there.
  const roomChips = (marks, rec) => Array.isArray(marks) && marks.length ? `<div class="ph-chapters small">${marks.map((m) => `<button class="chip-btn" type="button" data-act="photo-jump" data-rec="${esc(rec)}" data-at="${Number(m.s) || 0}">${esc(m.r)} ${clockOf(m.s)}</button>`).join("")}</div>` : "";
  // Opens the recording with that rec_key (if it isn't playing yet) and moves it to the moment.
  async function jumpTo(btn) {
    const at = Number(btn.dataset.at) || 0;
    const box = [...document.querySelectorAll("[data-walk][data-rec]")].find((x) => x.dataset.rec === btn.dataset.rec);
    if (!box) { toast("That recording isn't on this page."); return; }
    // A Drive recording opens in Google Drive at that moment.
    const driveLink = box.querySelector("[data-drive-open]");
    if (driveLink) { window.open(driveAt(driveLink.href, at), "_blank", "noopener"); return; }
    const drivePlay = box.querySelector('[data-act="play-walk"][data-drive]');
    if (drivePlay) { await playWalk(drivePlay, at); return; }
    let vid = box.querySelector("video");
    if (!vid) {
      const play = box.querySelector('[data-act="play-walk"]');
      if (!play) { toast("That recording isn't uploaded yet."); return; }
      await playWalk(play); vid = box.querySelector("video");
      if (!vid) return;
    }
    const go = () => { try { vid.currentTime = at; } catch (e) { /* not seekable yet */ } vid.play().catch(() => {}); };
    if (vid.readyState >= 1) go(); else vid.addEventListener("loadedmetadata", go, { once: true });
    box.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }
  // The little pictures under a finding (admin's editor and the owner's report).
  const findingThumbs = (ids) => (ids || []).filter((id) => photoMap[id]).map((id) => `<a class="f-thumb" href="${esc(photoMap[id].url || "")}" target="_blank" rel="noopener noreferrer"><img src="${esc(photoMap[id].url || "")}" alt="Photo"></a>`).join("");
  function refreshFindingThumbs() {
    document.querySelectorAll("#findings .f-row").forEach((row) => {
      const ids = (row.dataset.p || "").split(",").filter(Boolean);
      const box = row.querySelector(".f-photos");
      if (box) box.innerHTML = ids.map((id) => photoMap[id] ? `<span class="f-ph"><img src="${esc(photoMap[id].url || "")}" alt="Photo"><button type="button" data-act="f-photo-off" data-id="${esc(id)}" aria-label="Take this photo off">✕</button></span>` : "").join("");
    });
  }

  // Each item to watch or to fix shows how urgent it is and who usually fixes it, with a button that
  // only records interest: we don't offer repairs yet.
  function reportFindings(rep, wants) {
    return (rep.findings || []).map((f, i) => {
      const row = `<div class="finding"><span>${ICON[f.s] || "•"}</span><span>${esc(f.t)}</span></div>`
        + (Array.isArray(f.p) && f.p.length ? `<div class="f-thumbs" data-photos="${esc(f.p.join(","))}" style="margin:-4px 0 10px 30px"></div>` : "");
      if (f.s !== "watch" && f.s !== "bad") return row;
      const wanted = wants.some((x) => x.item_no === i);
      return row + `<div class="fix-line" style="margin:0 0 12px 30px">
        <div class="muted small">${esc(URGENCY[urgencyOf(f)])} · usually ${esc(TRADES[tradeOf(f)][1])}</div>
        ${wanted ? `<p class="small" style="margin:6px 0 0">✓ You'd want us to fix this. We don't offer repairs yet. We'll tell you when we do.</p>`
          : `<button class="btn btn-ghost small" type="button" data-act="want-fix" data-i="${i}" style="padding:6px 12px;margin-top:6px">I'd want mamaBARI to fix this</button>`}</div>`;
    }).join("");
  }

  // The door check: when, and how, the inspector was let in to record.
  const doorWhen = (b, tz) => b.door_verified_at ? new Date(b.door_verified_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: tz || myTz() }) : "";
  const doorLine = (b) => !b.door_verified_at ? ""
    : b.door_verified_how === "admin" ? `Your sakha was checked in at the door by mamaBARI on ${doorWhen(b)}.`
    : `Your sakha was checked in at the door with your code on ${doorWhen(b)}.`;

  // Beta: the owner writes a quote request in a pop-up on their report, and the site emails it to a
  // repair professional. Replies go straight to the owner, who gets a copy.
  const quoteSubject = (b) => "mamaBARI repair quote request: " + b.ref;
  function quoteBody(rep, b, pl, picked) {
    const items = picked.map((i, n) => { const f = rep.findings[i]; return `${n + 1}. ${f.t} (${URGENCY[urgencyOf(f)].toLowerCase()}; usually ${TRADES[tradeOf(f)][1]})`; });
    const where = pl ? joinNew([pl.label, areaLine(pl)]) : "Kolkata";
    const name = (me.profile && me.profile.full_name) || "";
    return `Hello,\n\nPlease send me a quotation for these repairs at my place:\n\n${items.join("\n")}\n\nPlace: ${where}\nFrom my mamaBARI inspection report, ref ${b.ref}${b.visit_date ? ", visit on " + fmtDate(b.visit_date) : ""}.\n\nPlease include labour and materials, and when you could do the work.\n\nThank you${name ? ",\n" + name : ""}`;
  }
  const quoteItems = (rep) => (rep.findings || []).map((f, i) => [f, i]).filter(([f]) => f.s === "watch" || f.s === "bad");
  function quoteCard(rep, b, quotes) {
    if (!quoteItems(rep).length || !quoteAddr) return "";
    const last = quotes[0];
    const when = last && fmtDate(last.created_at.slice(0, 10));
    return `<div class="card" id="quote-card" style="margin-top:14px">
      <h3 style="margin:0 0 4px">Get repair quotations <span class="tag teal" style="margin-left:6px">Beta</span></h3>
      <p class="muted small" style="margin:0 0 10px">Send the things to fix to a trusted sakha (repair professional), who replies to you by email with a quotation. Nothing is booked until you agree with them.</p>
      ${last ? `<p class="small quote-status" style="margin:0 0 10px">${last.sent_at ? "✓ You asked for a quotation on " + esc(when) + ". It went to our sakha (repair professional), with a copy to you." : "Sending your request from " + esc(when) + "…"}</p>` : ""}
      <button class="btn btn-primary" type="button" data-act="quote-open">${last ? "Ask again" : "Request repair quotations"}</button>
    </div>`;
  }
  function quoteSheet(rep, b) {
    const email = (me.profile && me.profile.email) || (me.user && me.user.email) || "";
    return `<button class="close" type="button" data-act="quote-close" aria-label="Close">✕</button>
      <form class="txt" id="quote-form" novalidate>
        <h2 id="sheet-title" style="margin:0 0 4px">Request repair quotations <span class="tag teal" style="margin-left:6px">Beta</span></h2>
        <p class="muted small" style="margin:0 0 14px">A trusted sakha (repair professional) replies to <b>${esc(email)}</b> with a quotation. You get a copy of what you send.</p>
        <div class="kv small" style="margin:0 0 12px"><div><b>To</b>Sakha (repair professional)</div><div><b>Subject</b>${esc(quoteSubject(b))}</div></div>
        <h4 style="margin:0 0 6px">What to fix</h4>
        ${quoteItems(rep).map(([f, i]) => `<label class="small" style="display:flex;gap:8px;align-items:flex-start;margin:0 0 6px"><input type="checkbox" class="q-item" value="${i}" checked> <span>${ICON[f.s]} ${esc(f.t)}</span></label>`).join("")}
        <label class="fld" style="margin-top:12px">Your message. Change anything you like.<textarea id="q-body" rows="11" maxlength="5000"></textarea></label>
        <div class="cta"><button class="btn btn-primary" type="submit" data-act="quote-send">Send request</button><button class="btn btn-ghost" type="button" data-act="quote-close">Cancel</button></div>
      </form>`;
  }

  // ---------- Feedback on the sakha (optional, after the visit) ----------
  const fbAutoAsked = new Set();
  function fbCard(insp, fb) {
    const name = esc(insp.name);
    if (fb && fb.stars) return `<div class="card" id="fb-card" style="margin-top:14px"><div class="muted small">Your feedback</div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-top:6px">
        <div>You rated <b>${name}</b> ${starsHtml(fb.stars)}${fb.liked && fb.liked.length ? `<div class="muted small">${esc(likedText(fb.liked))}</div>` : ""}${fb.comment ? `<div class="small" style="margin-top:4px">“${esc(fb.comment)}”</div>${fb.shared && !fb.hidden_by_admin ? `<div class="muted small">Other owners of ${name} can see this note, without your name.</div>` : ""}` : ""}</div>
        <button class="btn btn-ghost" type="button" data-act="fb-open">Change</button></div></div>`;
    return `<div class="card" id="fb-card" style="margin-top:14px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <div><b>How was ${name}?</b><div class="muted small">Optional. It takes a few seconds.</div></div>
      <div class="star-pick mini" aria-label="Rate ${name}">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-act="fb-open" data-s="${n}" aria-label="${n} ${n === 1 ? "star" : "stars"}">★</button>`).join("")}</div></div>`;
  }
  function openFeedback(b, insp, fb, preset, done) {
    const first = esc(String(insp.name).split(/\s+/)[0]);
    openSheet(`<button class="close" type="button" data-act="fb-close" aria-label="Close">✕</button>
      <form class="txt" id="fb-form" novalidate>
        <div class="fb-head"><span class="ph" id="fb-photo" aria-hidden="true">🧑</span>
          <h2 id="sheet-title" style="margin:0 0 4px">How was your visit with ${esc(insp.name)}?</h2>
          <p class="muted small" style="margin:0">Optional. It helps us send the right sakha to every place.</p></div>
        <div class="star-pick" role="radiogroup" aria-label="Stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-checked="false" data-s="${n}" aria-label="${n} ${n === 1 ? "star" : "stars"}">★</button>`).join("")}</div>
        <div class="star-word" id="fb-word">${STAR_WORDS[0]}</div>
        <div class="fb-more" id="fb-more">
          <h4 style="margin:18px 0 8px">What went well? <span class="muted small" style="font-weight:400">Pick any</span></h4>
          <div class="chips">${Object.entries(FB_THINGS).map(([k, t]) => `<label class="chip"><input type="checkbox" name="liked" value="${k}"><span>${esc(t)}</span></label>`).join("")}</div>
          <label class="fld" style="margin-top:14px">Anything to say about ${first}? (optional)<textarea name="comment" rows="3" maxlength="600" placeholder="e.g. Filmed every room slowly and showed the damp patch up close"></textarea></label>
          <p class="muted small" style="margin:-6px 0 0">Other owners who get ${first} as their sakha will see your stars and this note, but not your name.</p>
        </div>
        <div class="cta"><button class="btn btn-primary" type="submit" data-act="fb-send" disabled>Send</button><button class="btn btn-ghost" type="button" data-act="fb-close">Not now</button></div>
      </form>`);
    sheet.classList.add("form");
    const f = document.getElementById("fb-form"), btns = [...f.querySelectorAll(".star-pick button")], send = f.querySelector('[data-act="fb-send"]');
    let stars = 0, sent = false;
    const paint = (n) => btns.forEach((x) => x.classList.toggle("on", Number(x.dataset.s) <= n));
    const set = (n) => {
      stars = n; paint(n);
      btns.forEach((x) => x.setAttribute("aria-checked", String(Number(x.dataset.s) === n)));
      document.getElementById("fb-word").textContent = STAR_WORDS[n];
      document.getElementById("fb-more").classList.add("open");
      send.disabled = false;
    };
    btns.forEach((x) => {
      x.addEventListener("click", () => set(Number(x.dataset.s)));
      x.addEventListener("mouseenter", () => paint(Number(x.dataset.s)));
      x.addEventListener("mouseleave", () => paint(stars));
    });
    if (fb && fb.stars) {
      set(fb.stars);
      f.querySelectorAll('input[name="liked"]').forEach((x) => { x.checked = (fb.liked || []).includes(x.value); });
      f.querySelector("[name=comment]").value = fb.comment || "";
    }
    if (preset) set(preset);
    sheet.querySelectorAll('[data-act="fb-close"]').forEach((x) => x.addEventListener("click", () => {
      closeSheet();
      if (!fb && !sent) sb.rpc("skip_sakha_feedback", { p_booking: b.id }).then(() => {});
    }));
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!stars) { toast("Tap a star first."); return; }
      send.disabled = true; send.textContent = "Sending…";
      const liked = [...f.querySelectorAll('input[name="liked"]:checked')].map((x) => x.value);
      const { error: err } = await sb.rpc("submit_sakha_feedback", { p_booking: b.id, p_stars: stars, p_liked: liked, p_comment: f.querySelector("[name=comment]").value });
      if (err) { send.disabled = false; send.textContent = "Send"; toast(err.message); return; }
      sent = true; closeSheet();
      toast("Thank you. That helps us a lot.");
      done();
    });
    if (insp.photo_path) signedUrl("inspector-photos", insp.photo_path).then((url) => {
      const ph = document.getElementById("fb-photo");
      if (url && ph) ph.outerHTML = `<img src="${esc(url)}" alt="">`;
    });
  }

  async function renderBooking(ref, justPaid) {
    setActive("inspections");
    loading();
    await load();
    const b = cache.bookings.find((x) => x.ref === ref);
    if (!b) { toast("Booking not found."); location.hash = "#inspections"; return; }
    const s = svc(b.service_id), rep = reportFor(b.id);
    const pl = cache.places.find((p) => p.id === b.property_id);
    const wants = rep ? ((await sb.from("repair_interest").select("item_no").eq("booking_id", b.id)).data || []) : [];
    const quotes = rep ? ((await sb.from("repair_quote_requests").select("created_at, sent_at").eq("booking_id", b.id).order("created_at", { ascending: false })).data || []) : [];
    const insp = b.inspector_id && cache.inspectors.find((i) => i.id === b.inspector_id);
    const fbAsk = !!insp && ["visited", "report_ready"].includes(b.status);
    const [fbRow, inspStats] = await Promise.all([
      fbAsk ? sb.from("sakha_feedback").select("*").eq("booking_id", b.id).maybeSingle().then((r) => r.data) : null,
      insp ? sb.rpc("sakha_stats").then((r) => r.data || []) : [],
    ]);
    const inspStat = insp && statsOf(inspStats, insp.id);
    const w = F.visitWhen(b, myTz());
    const proofSt = (pl && pl.ownership_status) || "none";
    const proofOk = proofSt === "verified" || (proofSt === "free_ok" && b.free_offer);
    const steps = [
      b.free_offer ? [b.offer_code ? "Booked free with code " + b.offer_code : "Booked free (launch offer)", b.status !== "cancelled", fmtDate(b.created_at.slice(0, 10))]
        : ["Paid", b.status !== "awaiting_payment" && b.status !== "cancelled", b.paid_at ? fmtDate(b.paid_at.slice(0, 10)) : ""],
      ["Papers for your place checked", proofOk, proofOk ? "" : "We send your sakha (property inspector) once they're checked"],
      ["Time confirmed" + (b.key_contact_name ? " with " + b.key_contact_name : ""), ["scheduled", "visited", "report_ready"].includes(b.status), ""],
      ["Visit" + (insp ? " by " + insp.name : ""), ["visited", "report_ready"].includes(b.status), w.ist + (w.local ? " · " + w.local : "")],
      ["Video and " + (b.summary_language || "English") + " summary", b.status === "report_ready", "Within 48 hours of the visit"],
    ];
    const active = ["paid", "scheduled", "visited"].includes(b.status);
    const redoOpen = rep && !b.redo_requested_at && Date.now() - new Date(rep.published_at).getTime() < 7 * 864e5;
    view.innerHTML = `
      <a href="#inspections" class="small">← All inspections</a>
      ${justPaid ? `<div class="confirm" style="margin-top:14px"><div class="tick">✓</div><h1 style="font-size:1.9rem">${b.free_offer ? "Booked: your first inspection is free" : "Booked and paid"}</h1><p class="muted">Ref ${esc(b.ref)} · ${b.free_offer ? "Free" : inr(b.amount_paise / 100)}</p>${!proofOk ? `<p class="small">We send your sakha (property inspector) once we've checked your papers for this place.</p>` : ""}</div>` : ""}
      <div class="top-row" style="margin-top:12px"><div><h1>${esc(s ? s.name : "Booking")}</h1>
        <p class="muted" style="margin:0">${esc(placeName(b.property_id))} · ${esc(w.ist)} · Ref ${esc(b.ref)}</p></div>${tag(b.status, b)}</div>
      ${pl && active && !proofOk && proofSt !== "uploaded" ? `<div class="card" style="border-color:var(--teal)"><b>${proofSt === "declined" ? "We couldn't confirm this place is yours" : proofSt === "rejected" ? "We need a bit more for this place" : proofSt === "free_ok" ? "Send the deed for this place" : "Add the papers for this place"}</b>
        <div class="small" style="margin-top:4px">${papersNote(pl)}</div>
        ${papersOpen(pl) ? `<a class="btn btn-primary" style="margin-top:12px" href="#place/${pl.id}/papers" data-after="#booking/${esc(b.ref)}">${esc(papersLinkText(pl))}</a>` : ""}</div>` : ""}
      ${active ? `<div class="safe-grid">
        <div class="card" id="door-card">${b.door_verified_at ? `<div class="muted small">At the door</div><p style="margin:6px 0 0"><b>✓ Checked in</b></p><div class="muted small">${esc(doorLine(b))} Recording was unlocked from then.</div>`
          : `<div class="muted small">Your visit code</div><div class="visit-code">${esc(b.visit_code || "—")}</div>
          ${b.live_link && b.status !== "visited" ? `<a class="btn btn-primary" style="margin:6px 0 10px" href="${esc(b.live_link)}" target="_blank" rel="noopener noreferrer">Join meeting</a>` : ""}
          <div class="muted small">At the start of the visit, join the call at the door. Check your sakha's face and ID card against their photo here, then read this code out to them. It unlocks their recording, so keep it to yourself until then.${b.live_link ? "" : " The call link shows here before the visit."}</div>`}</div>
        <div class="card"><div class="muted small">Your sakha (property inspector)</div>
          ${insp ? `<div class="insp-card" style="margin-top:8px"><span class="ph" id="insp-photo" aria-hidden="true">🧑</span><div><b>${esc(insp.name)}</b>
            <div class="small" style="margin:2px 0">${sakhaStatLine(inspStat)}</div>
            <div class="small">${insp.status === "verified" ? `<span class="ok-badge">✓ Verified</span>` : insp.status === "provisional" ? `<span class="muted">New with us: the key holder stays with them for the whole visit.</span>` : ""}</div></div></div>
            <div id="insp-notes"></div>`
            : `<p class="small" style="margin:8px 0 0">We'll show your sakha's name and photo here before the visit.</p>`}</div>
        <div class="card"><div class="muted small">${w.exact ? "Visit time" : "Visit window"}</div>
          <div style="margin-top:6px"><b>${esc(w.ist)}</b>${w.local ? `<div class="small">${esc(w.local)}</div>` : ""}</div>
          ${b.status !== "visited" && !b.door_verified_at ? `<p class="muted small" style="margin:10px 0 0">${b.live_link ? "The call takes a minute: you check your sakha and read them your code, then they hang up and record the walkthrough." : "A link for a short call at the door shows here before the visit, so you can see your sakha arrive."}</p>` : ""}</div>
      </div>` : ""}
      <div id="walk-slot"></div>
      ${b.status === "awaiting_payment" ? `<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;border-color:var(--teal)">
        ${paidOpen() ? `<div><b>Not paid yet.</b><div class="muted small">We'll set up the visit once it's paid.</div></div>
        <button class="btn btn-primary" data-act="pay" data-ref="${esc(b.ref)}">Pay ${inr(b.amount_paise / 100)}</button>`
        : `<div><b>Not booked yet.</b><div class="muted small">${b.visit_no === 1 ? "Paid inspections open soon. Add a launch code below and your first inspection is free." : "Paid inspections open soon. This booking stays saved until then."}</div></div>`}
        ${b.visit_no === 1 ? `<details class="small" style="flex-basis:100%"${paidOpen() ? "" : " open"}><summary>Have a code?</summary>
          <div style="margin-top:8px;gap:8px;display:flex;max-width:360px">
            <input id="retry-code" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Code" aria-label="Code" value="${esc(C.launchCode || "")}" style="flex:1;text-transform:uppercase">
            <button class="btn" data-act="pay-code" data-ref="${esc(b.ref)}">Use code</button></div>
          <p class="muted small" style="margin:6px 0 0">A launch code makes your first inspection free. We need your papers for the place first.</p></details>` : ""}</div>` : ""}
      ${rep ? `<div class="card report-card">
          <div id="vid-slot"></div>
          <h2 style="font-size:1.5rem;margin:16px 0 6px">${esc(rep.headline || "Inspection summary")}</h2>
          ${b.door_verified_at ? `<p class="muted small" style="margin:0 0 10px">✓ ${esc(doorLine(b))}</p>` : ""}
          ${reportFindings(rep, wants)}
          ${dustBlock(rep.dust)}
          ${rep.summary ? `<div class="report-text">${esc(rep.summary).replace(/\n/g, "<br>")}</div>` : ""}
          <p class="muted small" style="margin:14px 0 0">This report shows how your place looked on the day of the visit. It isn't proof of who owns it.</p>
          <div style="margin-top:16px"><a class="btn btn-primary" href="#service/inspection">Book the next check</a></div>
          ${b.redo_requested_at ? `<p class="small" style="margin:14px 0 0">You asked for a free redo on ${esc(fmtDate(b.redo_requested_at.slice(0, 10)))}: “${esc(b.redo_note)}”. We'll be in touch to set it up.</p>`
            : redoOpen ? `<details style="margin-top:14px"><summary class="small" style="cursor:pointer;color:var(--teal)">A room missed? Ask for a free redo</summary>
              <form id="redo-form" class="form-sec" style="margin-top:10px" novalidate>
                <label class="fld">Which room, and what was missed<textarea name="note" rows="2" maxlength="500" placeholder="e.g. The second balcony wasn't filmed"></textarea></label>
                <button class="btn btn-accent" type="submit">Ask for a redo</button>
                <p class="muted small" style="margin:8px 0 0">Free within 7 days of the report.</p></form></details>` : ""}
        </div>${quoteCard(rep, b, quotes)}`
      : b.status !== "cancelled" && b.status !== "awaiting_payment" ? `<ul class="timeline card" style="padding:20px 20px 20px 44px">${steps.map(([t, done, sub]) => `<li class="${done ? "done" : ""}"><b>${done ? "✓ " : ""}${esc(t)}</b>${sub ? `<div class="muted small">${esc(sub)}</div>` : ""}</li>`).join("")}</ul>` : ""}
      ${fbAsk ? fbCard(insp, fbRow) : ""}
      ${b.adjustment_paise ? `<div class="card" style="margin-top:14px;border-color:var(--teal)"><b>${b.adjustment_paise > 0 ? rs(b.adjustment_paise) + " to top up" : rs(-b.adjustment_paise) + " to be refunded"}</b>
        <div class="muted small">Your sakha counted ${b.onsite_detail ? esc(b.onsite_detail.bedrooms + b.onsite_detail.living_rooms + b.onsite_detail.kitchens + b.onsite_detail.bathrooms) + " rooms and " + esc(Number(b.onsite_detail.sqft).toLocaleString("en-IN")) + " sq ft" : "a different size"}, so this inspection comes to ${rs(b.adjusted_amount_paise)} instead of ${rs(b.amount_paise)}. We'll be in touch about the difference.</div></div>` : ""}
      <div class="card" style="margin-top:14px"><div class="kv" style="margin-top:0">
        <div><b>Price</b>${b.free_offer ? "Free" : rs(b.amount_paise)}${b.visit_no ? `<br><span class="muted small">Your ${ord(b.visit_no)} inspection${b.offer_code ? ", free with code " + esc(b.offer_code) : b.free_offer || (b.price_detail && b.price_detail.offer) ? ", launch offer" : b.price_detail && b.price_detail.intro ? ", introductory price" : ""}</span>` : ""}</div>
        <div><b>Opens the door</b>${esc(keyText(b))}</div>
        <div><b>Their phone</b>${esc(b.key_contact_phone || "—")}</div>
        <div><b>Papers</b>${esc(PROOF[proofSt][0])}</div>
        <div><b>Look closely at</b>${esc((b.focus || []).join(", ") || "Everything")}</div>
        <div><b>Notes</b>${esc(b.notes || "—")}</div>
      </div></div>`;
    view.querySelectorAll('[data-act="want-fix"]').forEach((btn) => btn.addEventListener("click", async () => {
      btn.disabled = true;
      const { error: err } = await sb.rpc("mark_repair_interest", { p_booking: b.id, p_item: Number(btn.dataset.i) });
      if (err) { btn.disabled = false; toast(err.message); return; }
      toast("Noted. We don't offer repairs yet. We'll tell you when we do."); renderBooking(ref);
    }));
    const qc = document.getElementById("quote-card");
    if (qc) qc.querySelector('[data-act="quote-open"]').addEventListener("click", () => {
      openSheet(quoteSheet(rep, b));
      sheet.classList.add("form");
      const qf = document.getElementById("quote-form"), qb = document.getElementById("q-body");
      const picked = () => [...qf.querySelectorAll(".q-item:checked")].map((x) => Number(x.value));
      const fill = () => { if (!qb.dataset.edited) qb.value = quoteBody(rep, b, pl, picked()); };
      fill();
      qb.addEventListener("input", () => { qb.dataset.edited = "1"; });
      qf.querySelectorAll(".q-item").forEach((x) => x.addEventListener("change", fill));
      sheet.querySelectorAll('[data-act="quote-close"]').forEach((x) => x.addEventListener("click", () => { closeSheet(); }));
      qf.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!picked().length) { toast("Tick at least one thing to fix."); return; }
        if (!qb.value.trim()) { toast("Write your message first."); return; }
        const btn = qf.querySelector('[data-act="quote-send"]');
        btn.disabled = true; btn.textContent = "Sending…";
        const { error: err } = await sb.rpc("send_quote_request", { p_booking: b.id, p_items: picked(), p_body: qb.value });
        if (err) { btn.disabled = false; btn.textContent = "Send request"; toast(err.message); return; }
        closeSheet();
        toast("Got it. We’re sending your request now, and you’ll get a copy by email.");
        renderBooking(ref);
      });
    });
    const rf = document.getElementById("redo-form");
    if (rf) rf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const note = String(new FormData(rf).get("note") || "").trim();
      if (!note) { toast("Say which room was missed."); return; }
      const { error: err } = await sb.rpc("request_redo", { p_booking: b.id, p_note: note });
      if (err) { toast(err.message); return; }
      await load(true); toast("Got it. We'll be in touch to set up the redo."); renderBooking(ref);
    });
    if (fbAsk) {
      const openFb = (preset) => openFeedback(b, insp, fbRow, preset, () => renderBooking(ref));
      view.querySelectorAll('[data-act="fb-open"]').forEach((x) => x.addEventListener("click", () => openFb(Number(x.dataset.s) || 0)));
      // Ask once, a moment after the report opens. Closing it means "not now" and we don't ask again here.
      if (b.status === "report_ready" && !fbRow && !fbAutoAsked.has(b.id)) {
        fbAutoAsked.add(b.id);
        const here = location.hash;
        setTimeout(() => { if (location.hash === here && !sheetBg.classList.contains("open")) openFb(0); }, 1500);
      }
    }
    if (insp && (inspStat && inspStat.ratings)) sb.rpc("sakha_comments", { p_inspector: insp.id }).then(({ data }) => {
      const slot = document.getElementById("insp-notes");
      if (slot && data && data.length) slot.innerHTML = sakhaNotes(data);
    });
    if (insp && insp.photo_path) {
      const url = await signedUrl("inspector-photos", insp.photo_path), ph = document.getElementById("insp-photo");
      if (url && ph) ph.outerHTML = `<img src="${esc(url)}" alt="${esc(insp.name)}">`;
    }
    if (rep) { const slot = document.getElementById("vid-slot"); slot.innerHTML = await videoBlock(rep); }
    if (rep && (rep.findings || []).some((f) => Array.isArray(f.p) && f.p.length)) {
      loadPhotos({ booking_id: b.id }).then((ph) => {
        if (!ph) return;
        document.querySelectorAll(".f-thumbs[data-photos]").forEach((el) => { el.innerHTML = findingThumbs(el.dataset.photos.split(",")); });
      });
    }
    const { data: vids } = await sb.from("visit_videos").select("id, started_at, duration_s, mime, storage").eq("booking_id", b.id).eq("status", "ready").order("started_at");
    const ws = document.getElementById("walk-slot");
    if (ws && vids && vids.length) ws.innerHTML = walkCard(vids, insp && insp.name, myTz());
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
        <label class="fld">Your time zone (we show visit times in it)${tzField(p.time_zone || F.browserTz())}</label>
        <button class="btn btn-primary" type="submit">Save</button>
      </form>
      <button class="btn btn-accent" data-act="signout" style="margin-top:14px">Sign out</button>`;
    document.getElementById("acct-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target), row = {};
      ["full_name", "phone", "lives_in", "time_zone"].forEach((k) => (row[k] = String(fd.get(k) || "").trim() || null));
      if (row.time_zone && !F.validTz(row.time_zone)) { toast("Pick a time zone from the list, like America/New_York."); return; }
      const { data, error } = await sb.from("profiles").update(row).eq("id", me.user.id).select().single();
      if (error) { toast("Couldn't save: " + error.message); return; }
      me.profile = data; fillSidebar(); toast("Saved.");
    });
  }

  function tzField(cur) {
    const all = Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : [];
    if (!all.length) return `<input name="time_zone" maxlength="64" value="${esc(cur)}" placeholder="e.g. America/New_York">`;
    if (cur && !all.includes(cur)) all.unshift(cur);
    return `<select name="time_zone">${all.map((z) => `<option ${z === cur ? "selected" : ""}>${esc(z)}</option>`).join("")}</select>`;
  }

  // ---------- Admin: every booking, and the report editor ----------
  // ---------- Admin guide ----------
  // Every admin how-to lives here, once. The Admin guide page shows them all, and each admin
  // screen shows its own one folded up at the top, so nothing needs a separate document.
  const ext = (href, label) => `<a href="${href}" target="_blank" rel="noopener">${label}</a>`;
  const GUIDE = {
    daily: { title: "Each day", body: `<ol>
      <li><b>Places to check:</b> clear that count first, so free visits can go ahead.</li>
      <li><b>To schedule:</b> give each booking a sakha and a time.</li>
      <li><b>Reports to write:</b> check the video, write the summary, press <b>Publish to owner</b>.</li>
      <li>A locked visit code shows at the top of Admin. Call the sakha and the owner, then sort it on the booking.</li></ol>` },
    sakha: { title: "Checking a new sakha", href: "#admin/inspectors", body: `
      <p><b>Statuses:</b> Applied (no visits) → Verified (any visit). You verify each sakha yourself: meet them and check their Aadhaar. Police clearance is optional for now. Paused and Removed stop visits and their phone link.</p>
      <p><b>Phone test first:</b> under <b>Phone camera test for applicants</b>, send the test link on WhatsApp. It's one link for everyone. They type their name and record a walk around their home with the live camera, for as long as they like. Watch it there: the picture should be sharp and steady, and you should hear them clearly. The size and phone show on the row.</p><ol>
      <li>Under <b>Add a sakha</b>, add their name, WhatsApp number and photo. They start as Applied.</li>
      <li>Meet them in person. Under <b>Checks</b>, set <b>Met in person on</b>.</li>
      <li>Scan their Aadhaar QR code with UIDAI's Aadhaar QR Scanner app (${ext("https://uidai.gov.in/en/qr-code-reader", "UIDAI's page")}). It must say verified, and the photo and name must match them. Save the last 4 digits. You can keep their card under <b>Checks</b>.</li>
      <li>Change to <b>Verified</b> and press <b>Save checks and change status</b>. Then <b>Create phone link</b> and send it on WhatsApp.</li>
      <li>Optional for now: if they apply for police clearance on the ${ext("https://pcc.wb.gov.in", "West Bengal police portal")}, record it under <b>Police clearance</b>, and the date when it comes.</li></ol>` },
    place: { title: "Checking a place", href: "#admin/places", body: `
      <p><b>Statuses:</b> Papers sent → OK for free visit (the free first inspection only) → Fully verified (any visit). Needs more asks the owner for something. Decline is only for a place that isn't theirs.</p>
      <p><b>Before the free visit</b></p><ol>
      <li>Press <b>Open the tax bill</b> and <b>Open the ID</b>. For an e-Aadhaar, scan its QR code with UIDAI's Aadhaar QR Scanner app: it must say verified.</li>
      <li>Look up the assessment number (KMC: the assessee number) on that municipality's tax website (for KMC, press <b>Open the KMC bill page</b>). The holding number, if sent, can help find it. This is a name check: the owner on the record must match the ID. Tick <b>Tax record names the owner</b>.</li>
      <li>Press <b>Open the electricity bill</b>. It must be recent, for this place's address, and in the owner's name or a family member's that the papers explain. Tick <b>Electricity bill matches</b>. Papers sent before the bill was asked for: press Needs more and ask for one.</li>
      <li>Write the names on the ID and the tax record. For a close spelling, let the father's or husband's name decide. Tick <b>ID matches</b>. Papers in a late parent's name: check the heir, will or agent papers and tick that box, or press Needs more.</li>
      <li>Make a three-way call with the owner and the key holder (both numbers are on the place's page). The key holder must say they hold the keys, expect the visit and name the owner. Tick <b>Call with the key holder done</b>.</li>
      <li>Press <b>OK for free visit</b>.</li></ol>
      <p><b>In the background, before a paid visit</b> (owners send two photos of the deed: its first page and the page naming the buyers)</p><ol start="7">
      <li>Look at the two deed pages side by side on the place's page. The buyers named must match the ID and the tax record. Write the name on the deed and tick <b>Deed names the owner</b>. A place sent before 18 Dec has the full deed under <b>Open the deed</b> instead.</li>
      <li>Optional, for deeds from about 2000 on: search the deed number or the owner's name on wbregistration.gov.in under e-Services, and later years for a sale. Tick <b>Deed found</b> and <b>No later sale</b> if you did.</li>
      <li>Press <b>Fully verified</b>.</li></ol>
      <p>Two people claim it, or it was sold later: press Needs more, take no paid booking and get a title search. <b>Back to Papers sent</b> undoes a status set by mistake. A place marked <b>Deed missing</b> was sent before the deed was required: press Needs more and ask the owner for it.</p>` },
    visit: { title: "Giving a sakha a visit", body: `<ol>
      <li>Under <b>Visit</b>, pick the sakha. Only Verified sakhas can be picked. Their card shows their stars and visits done. The place must be OK for free visit (free first inspection) or Fully verified.</li>
      <li>Set the time, press <b>Save visit</b>, then <b>Send on WhatsApp</b>.</li>
      <li>At the door they enter the visit code on a call with the owner. If they're locked out, press <b>Let them try again</b> or <b>Check them in myself</b>.</li>
      <li>After the visit, check the video, write the summary and press <b>Publish to owner</b>. The owner is then asked once to rate the sakha, and their rating shows here and on the Sakhas page.</li></ol>` },
    codes: { title: "Codes and prices", href: "#admin/pricing", body: `<ul>
      <li>A code like BARIFREE makes a first inspection free, once per owner, after they send their papers. Add or switch off codes under <b>Codes for a free first inspection</b>.</li>
      <li>Payments are on Razorpay test keys, so no real money moves. Leave <b>Owners can pay</b> off until real payments are switched on.</li>
      <li>Price changes apply to new bookings only.</li>
      <li>A sakha gets ₹500 per visit, free or paid. Change it under <b>Sakha's pay</b>.</li></ul>` },
    setup: { title: "Keeping messages and videos working", href: "#admin/setup", body: `<ul>
      <li>Google must stay connected to the storage account. It saves videos, sends owners' emails and makes the Meet links.</li>
      <li>If it shows an error or Meet links are off, press <b>Connect again</b>, sign in as the storage account and tick every box. <b>Send me a test email</b> checks it.</li>
      <li>Anything not sent shows under <b>Recent messages</b>. Press <b>Send the unsent ones again</b>.</li>
      <li>Sakhas get their visits on WhatsApp, one tap from each booking.</li>
      <li>Set the <b>Help number for sakhas</b>. Their <b>Call for help</b> button rings it, apart from <b>Join meeting</b>.</li></ul>` },
  };
  const guideBox = (key) => `<details class="card guide-box" style="margin:0 0 14px;max-width:760px"><summary class="small" style="cursor:pointer"><b>How to: ${GUIDE[key].title.toLowerCase()}</b></summary>
    <div class="guide small">${GUIDE[key].body}<p style="margin:8px 0 0"><a href="#admin/guide">All admin steps</a></p></div></details>`;
  function renderAdminGuide() {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    view.innerHTML = `<a href="#admin" class="small">← All bookings</a>
      <div class="top-row" style="margin-top:12px"><div><h1>Admin guide</h1><p class="muted" style="margin:0">Everything you do as admin, in short steps. Each screen also shows its own steps at the top.</p></div></div>
      ${Object.entries(GUIDE).map(([k, g]) => `<div class="card guide" id="guide-${k}" style="margin-bottom:14px;max-width:760px"><h3 style="margin-top:0">${g.title}${g.href ? ` <a class="small" href="${g.href}" style="font-weight:400">Open</a>` : ""}</h3>${g.body}</div>`).join("")}`;
  }

  async function renderAdmin() {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    loading();
    const { data, error } = await sb.from("bookings")
      .select("ref, status, visit_date, time_slot, visit_at, service_id, created_at, amount_paise, visit_no, free_offer, offer_code, adjustment_paise, redo_requested_at, inspector_id, door_code_locked_at, door_verified_at, profiles(full_name, email), properties(label, locality, ownership_status)")
      .order("visit_date", { ascending: true });
    if (error) { view.innerHTML = `<div class="card">${esc(error.message)}</div>`; return; }
    const { count: toCheck } = await sb.from("properties").select("id", { count: "exact", head: true }).or("ownership_status.eq.uploaded,and(ownership_status.eq.free_ok,deed_doc_path.not.is.null)");
    const { count: quoteCount } = await sb.from("repair_quote_requests").select("id", { count: "exact", head: true });
    const groups = [
      ["To schedule", ["paid"]], ["Upcoming visits", ["scheduled"]], ["Reports to write", ["visited"]],
      ["Report sent", ["report_ready"]], ["Not paid", ["awaiting_payment"]], ["Cancelled", ["cancelled"]],
    ];
    const lockedRows = (data || []).filter((b) => b.door_code_locked_at && !b.door_verified_at && ["scheduled", "visited"].includes(b.status));
    view.innerHTML = `<div class="top-row"><div><h1>Admin</h1><p class="muted" style="margin:0">Every booking. Open one to schedule it or attach the video and your summary.</p></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><a class="btn ${toCheck ? "btn-primary" : "btn-accent"}" href="#admin/places">Places to check${toCheck ? " (" + toCheck + ")" : ""}</a><a class="btn btn-accent" href="#admin/repairs">Repairs${quoteCount ? " (" + quoteCount + " quote " + (quoteCount === 1 ? "request" : "requests") + ")" : ""}</a><a class="btn btn-accent" href="#admin/inspectors">Sakhas</a><a class="btn btn-accent" href="#admin/pricing">Prices and area rates</a><a class="btn btn-accent" href="#admin/setup">Setup and messages</a><a class="btn btn-accent" href="#admin/guide">Admin guide</a></div></div>
      ${lockedRows.length ? `<div class="card" style="border-color:var(--teal);margin-bottom:14px"><b>🔒 Visit code locked on ${lockedRows.length === 1 ? "a visit" : lockedRows.length + " visits"}</b>
        <p class="small" style="margin:4px 0 8px">The sakha typed a wrong code 5 times, so they can't record. Call them and the owner, then let them try again or check them in yourself.</p>
        ${lockedRows.map((b) => `<a class="btn btn-accent" href="#admin/${esc(b.ref)}">${esc(b.ref)}</a>`).join(" ")}</div>` : ""}
      ${groups.map(([title, st]) => {
        const rows = data.filter((b) => st.includes(b.status));
        if (!rows.length) return "";
        return `<div class="section-title"><h2>${title}</h2><span class="muted small">${rows.length}</span></div>
          ${rows.map((b) => `<a class="insp-row" href="#admin/${esc(b.ref)}" style="text-decoration:none;color:inherit">
            <div class="grow"><h4>${esc(F.visitWhen(b).ist)} · ${esc(b.ref)}</h4>
            <div class="muted small">${esc((b.profiles && (b.profiles.full_name || b.profiles.email)) || "")} · ${esc(b.properties ? b.properties.label + (b.properties.locality ? ", " + b.properties.locality : "") : "")} · ${b.free_offer ? "free" : rs(b.amount_paise)}${b.visit_no ? " · visit " + b.visit_no : ""}${b.adjustment_paise ? (b.adjustment_paise > 0 ? " · top-up " : " · refund ") + rs(Math.abs(b.adjustment_paise)) : ""}${adminFlags(b)}</div></div>
            ${tag(b.status, b)}</a>`).join("")}`;
      }).join("") || `<div class="card"><p class="muted" style="margin:0">No bookings yet.</p></div>`}`;
  }

  function adminFlags(b) {
    const f = [], st = b.properties && b.properties.ownership_status;
    if (b.free_offer && b.status !== "cancelled") f.push(b.offer_code ? "free with code " + b.offer_code : "free first inspection");
    if (st === "uploaded") f.push("papers to check");
    if (st === "free_ok" && !b.free_offer && PAID.includes(b.status) && b.status !== "report_ready") f.push("deed to check before this paid visit");
    if (PAID.includes(b.status) && b.status !== "report_ready" && st === "rejected") f.push("waiting on the owner's papers");
    if (PAID.includes(b.status) && b.status !== "report_ready" && st === "declined") f.push("place declined");
    if (PAID.includes(b.status) && b.status !== "report_ready" && (!st || st === "none")) f.push("no papers yet");
    if (["paid", "scheduled"].includes(b.status) && !b.inspector_id) f.push("no sakha");
    if (b.redo_requested_at) f.push("redo asked");
    if (b.door_code_locked_at && !b.door_verified_at && ["scheduled", "visited"].includes(b.status)) f.push("visit code locked");
    return f.length ? ` · <b style="color:var(--teal)">${f.join(", ")}</b>` : "";
  }

  // ---------- WhatsApp to inspectors, sent with one tap from the admin's own phone ----------
  const inspectPageUrl = (key) => new URL("inspect.html", location.href.split("#")[0]).href + "#k=" + key;
  // wa.me wants digits only, with the country code. A 10-digit Indian number gets 91 in front.
  function waDigits(num) {
    const d = String(num || "").replace(/\D/g, "");
    if (!d) return "";
    return d.length === 10 ? "91" + d : d.replace(/^0+/, "");
  }
  const waHref = (num, text) => "https://wa.me/" + waDigits(num) + "?text=" + encodeURIComponent(text);
  const FILM = "One unbroken video of every room, balcony and the stairwell, then close-ups of any damp, cracks, taps, the meter reading and the locks.";
  const FILM_BN = "প্রতিটা ঘর, বারান্দা আর সিঁড়ির একটানা একটা ভিডিও, মাঝে না থামিয়ে। তারপর কাছ থেকে দেখাবেন: স্যাঁতসেঁতে দাগ, ফাটল, কল, মিটারের রিডিং আর তালাগুলো।";

  // ---------- Bengali wording for the WhatsApp messages ----------
  const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
  const bnNum = (n) => String(n).replace(/[0-9]/g, (d) => BN_DIGITS[d]);
  const BN_DAYS = ["রবিবার", "সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার"];
  const BN_MONTHS = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];
  const SLOT_H = { "9 am – 12 pm": [9, 12], "12 – 3 pm": [12, 15], "3 – 6 pm": [15, 18] };
  const BN_KIND = { "Building caretaker": "কেয়ারটেকার", "Neighbour": "প্রতিবেশী", "Relative or friend": "আত্মীয় বা বন্ধু", "Society office": "সোসাইটি অফিস" };
  const BN_FOCUS = {
    "Damp or seepage": "স্যাঁতসেঁতে ভাব বা জল চুঁইয়ে পড়া", "Taps and drains": "কল আর ড্রেন",
    "Electricals and meter": "ইলেকট্রিকের লাইন আর মিটার", "Doors and locks": "দরজা আর তালা",
    "Windows and balcony": "জানলা আর বারান্দা", "General cleanliness": "সাধারণ পরিষ্কার-পরিচ্ছন্নতা",
    "AC": "এসি", "Geyser": "গিজার", "Appliances": "ফ্রিজ, ওয়াশিং মেশিন আর অন্য যন্ত্রপাতি", "Water pump and tank": "জলের পাম্প আর ট্যাঙ্ক",
    "Gas, look only": "গ্যাস (শুধু দেখবেন)", "Pests and birds": "ইঁদুর, আরশোলা আর পাখি", "Dust and cleanliness": "ধুলো আর পরিষ্কার-পরিচ্ছন্নতা",
  };
  // A Kolkata clock time in Bengali: "সকাল ৯টা", "বিকেল ৪:৩০".
  function bnClock(d) {
    const k = new Date(d.getTime() + 5.5 * 3600e3), h = k.getUTCHours(), m = k.getUTCMinutes();
    const part = h < 4 ? "রাত" : h < 6 ? "ভোর" : h < 12 ? "সকাল" : h < 16 ? "দুপুর" : h < 18 ? "বিকেল" : h < 20 ? "সন্ধ্যা" : "রাত";
    const h12 = h % 12 || 12;
    return part + " " + (m ? bnNum(h12) + ":" + bnNum(String(m).padStart(2, "0")) : bnNum(h12) + "টা");
  }
  function bnDay(d) {
    const k = new Date(d.getTime() + 5.5 * 3600e3);
    return `${BN_DAYS[k.getUTCDay()]}, ${bnNum(k.getUTCDate())} ${BN_MONTHS[k.getUTCMonth()]}`;
  }
  // When the visit is, in Bengali: "শনিবার, ১৯ ডিসেম্বর, সকাল ৯টা থেকে দুপুর ১২টা".
  function bnWhen(b) {
    if (b.visit_at) { const d = new Date(b.visit_at); return bnDay(d) + ", " + bnClock(d); }
    const h = SLOT_H[b.time_slot];
    if (!b.visit_date) return F.visitWhen(b, null).ist;
    const at = (hr) => new Date(b.visit_date + "T" + String(hr).padStart(2, "0") + ":00:00+05:30");
    return h ? `${bnDay(at(h[0]))}, ${bnClock(at(h[0]))} থেকে ${bnClock(at(h[1]))}` : bnDay(at(12));
  }
  const keyTextBn = (b) => b.key_holder_kind === SPARE_KEY ? "আমাদের কাছে রাখা চাবি" + (b.key_contact_name ? ", আর " + b.key_contact_name : "")
    : (b.key_contact_name || "—") + (BN_KIND[b.key_holder_kind] ? " (" + BN_KIND[b.key_holder_kind] + ")" : b.key_holder_kind ? " (" + b.key_holder_kind + ")" : "");

  // A Google Meet room for the call at the door, made by the storage Google account.
  async function makeMeet(bookingId) {
    const { data, error } = await sb.functions.invoke("integrations", { body: { action: "meet_link", booking_id: bookingId } });
    if (data && data.url) return { url: data.url };
    let msg = data && data.error;
    if (!msg && error && error.context && typeof error.context.json === "function") { try { msg = (await error.context.json()).error; } catch (e) { /* below */ } }
    return { error: msg || "Google Meet didn't answer. Try Make a Meet link again." };
  }
  // ---------- Addresses ----------
  // A flat or floor number confuses map search, so the map gets the building, street, area and pin only.
  // Older places have everything in one address line, so bits that name a flat or floor are taken out.
  const FLAT_BIT = /^(flat|apt\.?|apartment|unit|room|suite|#)\s*(no\.?|number)?\s*[\w\/-]+$|\bfloor\b/i;
  const streetOnly = (addr) => String(addr || "").split(/,|\n/)
    .map((s) => s.trim().replace(/^(flat|apt\.?|apartment|unit)\s*(no\.?|number)?\s*[\w\/-]*\d[\w\/-]*\s+/i, ""))
    .filter((s) => s && !FLAT_BIT.test(s)).join(", ");
  const joinNew = (parts) => parts.filter(Boolean).reduce((out, x) => out.toLowerCase().includes(String(x).toLowerCase()) ? out : (out ? out + ", " : "") + x, "");
  // City or town and district: older places have neither, and were all in Kolkata.
  const cityOf = (p) => p.city || (p.district && p.district !== "Kolkata" ? "" : "Kolkata");
  const cityPin = (p) => (p.city || p.pincode) ? [cityOf(p), p.pincode].filter(Boolean).join(" ") : "";
  const areaLine = (p) => joinNew([p.locality, cityPin(p), p.district]);
  const fullAddress = (p) => joinNew([p.flat_no, p.building, p.address, p.locality, cityPin(p), p.district]);
  const mapQuery = (p) => joinNew([p.building, streetOnly(p.address), p.locality, cityOf(p), p.district, p.pincode, p.district && "West Bengal"]);
  const mapUrl = (p) => "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(mapQuery(p));

  function visitMessage(b, name, key, lang) {
    const pl = b.properties || {}, bn = lang === "bn";
    const where = joinNew([pl.label, fullAddress(pl)]);
    const phone = b.key_contact_phone ? ", " + b.key_contact_phone : "";
    if (bn) {
      const lines = [
        `mamaBARI · নতুন ভিজিট${name ? " · " + name : ""}`,
        "",
        "কবে: " + bnWhen(b),
        "কোথায়: " + (where || "—"),
        ...(mapQuery(pl) ? ["ম্যাপ: " + mapUrl(pl)] : []),
        "চাবি: " + keyTextBn(b) + phone,
      ];
      if ((b.focus || []).length) lines.push("ভালো করে দেখবেন: " + b.focus.map((f) => BN_FOCUS[f] || f).join(", "));
      if (b.notes) lines.push("মালিকের কথা: " + b.notes);
      lines.push("", "কী ভিডিও করবেন: " + FILM_BN);
      if (b.live_link) lines.push("", "দরজায় ছোট্ট কল (Google Meet): " + b.live_link);
      lines.push("দরজায় পৌঁছে কলে ঢুকবেন আর মালিককে আপনার মুখ আর আইডি কার্ড দেখাবেন। মালিক ভিজিট কোডটা বলবেন। পেজে কোডটা লিখলে রেকর্ডিং চালু হবে।");
      lines.push("", key ? "আপনার পেজ, যেখানে ভিজিটের খবর দেখবেন আর ভিডিও রেকর্ড করে আপলোড করবেন (লিঙ্কটা কাউকে দেবেন না): " + inspectPageUrl(key)
        : "ভিজিটের খবর দেখতে আর ভিডিও রেকর্ড করে আপলোড করতে আপনার mamaBARI পেজটা খুলুন।");
      return lines.join("\n");
    }
    const lines = [
      `mamaBARI · New visit${name ? " for " + name : ""}`,
      "",
      "When: " + F.visitWhen(b, null).ist,
      "Where: " + (where || "—"),
      ...(mapQuery(pl) ? ["Map: " + mapUrl(pl)] : []),
      "Keys: " + keyText(b) + phone,
    ];
    if ((b.focus || []).length) lines.push("Look closely at: " + b.focus.join(", "));
    if (b.notes) lines.push("Owner's note: " + b.notes);
    lines.push("", "What to film: " + FILM);
    if (b.live_link) lines.push("", "Call at the door (Google Meet): " + b.live_link);
    lines.push("At the door, join the call and show the owner your face and ID card. The owner reads you the visit code. Type it on your page to unlock recording.");
    lines.push("", key ? "Your page, to see the visit and record and upload the video (keep it private): " + inspectPageUrl(key)
      : "Open your mamaBARI page to see the visit and record and upload the video.");
    return lines.join("\n");
  }
  // What the person opening the door gets: when and who's coming. Never the visit code: only the owner has it.
  function caretakerMessage(b, insp, inspNum, lang) {
    const pl = b.properties || {}, o = b.profiles || {};
    const where = joinNew([pl.label, fullAddress(pl)]);
    const first = (b.key_contact_name || "").trim();
    if (lang === "bn") {
      const lines = [
        "mamaBARI · পরিদর্শন",
        "",
        `নমস্কার${first ? " " + first : ""}, ${o.full_name ? "মালিক " + o.full_name + "-এর হয়ে " : ""}আমাদের সখা (প্রপার্টি ইন্সপেক্টর) ${insp.name} ${pl.label || "বাড়িটা"} দেখতে আসছেন।`,
        "",
        "কবে: " + bnWhen(b),
        "কোথায়: " + (where || "—"),
        ...(mapQuery(pl) ? ["ম্যাপ: " + mapUrl(pl)] : []),
      ];
      if (inspNum) lines.push(`সখা: ${insp.name}, ${inspNum}`);
      lines.push("", "অনুগ্রহ করে ওই সময়ে চাবি নিয়ে থাকবেন। সময়টায় অসুবিধা থাকলে আমাদের জানাবেন।");
      lines.push("সখা মালিকের জন্য প্রতিটা ঘরের ভিডিও করবেন, কোনো জিনিস সরাবেন না বা নেবেন না। ধন্যবাদ!");
      return lines.join("\n");
    }
    const lines = [
      "mamaBARI · Inspection visit",
      "",
      `Hello${first ? " " + first : ""}, our sakha (property inspector) ${insp.name} is coming to check ${pl.label || "the place"}${o.full_name ? " for its owner, " + o.full_name : ""}.`,
      "",
      "When: " + F.visitWhen(b, null).ist,
      "Where: " + (where || "—"),
    ];
    if (inspNum) lines.push(`Sakha: ${insp.name}, ${inspNum}`);
    lines.push("", "Please be there with the keys, or let us know if this time doesn't suit you.");
    lines.push("The sakha films each room for the owner and doesn't move or take anything. Thank you!");
    return lines.join("\n");
  }
  // A ready WhatsApp message with an English / Bengali choice. msgs = { en, bn }; the choice is remembered per card.
  const waLangOf = (id) => { try { return localStorage.getItem("mb-wa-lang-" + id) === "bn" ? "bn" : "en"; } catch (e) { return "en"; } };
  function waCard(id, title, intro, msgs, num, extra) {
    const lang = waLangOf(id), msg = msgs[lang];
    return `<div class="card form-sec" style="margin-top:14px" data-wa="${id}">
      <h3>${title}</h3>
      <p class="muted small" style="margin:0 0 10px">${intro}</p>
      <div class="chips" role="radiogroup" aria-label="Language" style="margin-bottom:10px">
        <label class="chip"><input type="radio" name="wa-lang-${id}" value="en" ${lang === "en" ? "checked" : ""}><span>English</span></label>
        <label class="chip"><input type="radio" name="wa-lang-${id}" value="bn" ${lang === "bn" ? "checked" : ""}><span>বাংলা</span></label>
      </div>
      <textarea readonly rows="9" style="width:100%;font-size:13px" onfocus="this.select()">${esc(msg)}</textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <a class="btn btn-primary" data-wa-send href="${esc(waHref(num, msg))}" target="_blank" rel="noopener noreferrer">Send on WhatsApp</a>
        <button class="btn btn-accent" type="button" data-act="copy-wa">Copy message</button>${extra ? extra.button : ""}</div>
      ${extra ? extra.note : ""}</div>`;
  }
  async function waVisitCard(b, insp) {
    const slot = document.getElementById("wa-visit");
    if (!slot) return;
    const [{ data: key }, { data: contact }] = await Promise.all([
      sb.rpc("inspector_link_key", { p_inspector: insp.id }),
      sb.from("inspector_contacts").select("whatsapp").eq("inspector_id", insp.id).maybeSingle(),
    ]);
    if (!document.body.contains(slot)) return;
    const num = contact && contact.whatsapp;
    const msgs = { insp: { num, en: visitMessage(b, insp.name, key, "en"), bn: visitMessage(b, insp.name, key, "bn") } };
    const inspCard = waCard("insp", `Send the visit to ${esc(insp.name)} on WhatsApp`,
      `The time, the address, who has the keys, what to film and ${key ? "their phone page link, where they record and upload the video" : "a note to open their phone page"}. One tap opens it in WhatsApp on your phone${num ? ", in their chat" : ". Pick their chat there, or add their WhatsApp number on the Sakhas page so it opens straight in it"}.`,
      msgs.insp, num, key ? null : {
        button: `<button class="btn btn-ghost" type="button" data-act="wa-make-link" data-id="${esc(insp.id)}">Add their phone link</button>`,
        note: `<p class="muted small" style="margin:8px 0 0">${esc(insp.name)} has no phone link I can put in the message. Adding one makes a new link, and any old link of theirs stops working.</p>`,
      });
    const ktNum = b.key_contact_phone && waDigits(b.key_contact_phone).length >= 10 ? b.key_contact_phone : "";
    let ktCard = "";
    if (b.key_contact_name || ktNum) {
      msgs.kt = { num: ktNum, en: caretakerMessage(b, insp, num, "en"), bn: caretakerMessage(b, insp, num, "bn") };
      ktCard = waCard("kt", `Tell ${esc(b.key_contact_name || "the key holder")} on WhatsApp`,
        `When, who's coming${num ? " with their number" : ""} and a polite ask to be there with the keys. The visit code stays out: only the owner has it.${ktNum ? " One tap opens it in their chat." : " The booking has no phone number for them, so pick their chat in WhatsApp."}`,
        msgs.kt, ktNum);
    }
    slot.innerHTML = inspCard + ktCard + `<p class="muted small" style="margin:8px 0 0">Pick English or বাংলা on each message before you tap Send. Each button opens the message in WhatsApp on this device. It goes from whichever WhatsApp account you pick if your phone asks. Send again whenever the time or the sakha changes. The owner's emails go out on their own.</p>`;
    slot._booking = b; slot._insp = insp; slot._msgs = msgs;
    slot.onchange = (e) => {
      const r = e.target;
      if (!r.name || !r.name.startsWith("wa-lang-")) return;
      const card = r.closest("[data-wa]"), m = slot._msgs[card.dataset.wa];
      if (!m) return;
      card.querySelector("textarea").value = m[r.value];
      card.querySelector("[data-wa-send]").href = waHref(m.num, m[r.value]);
      try { localStorage.setItem("mb-wa-lang-" + card.dataset.wa, r.value); } catch (err) {}
    };
  }

  // How far an inspector can go. The database works this out the same way and has the last word.
  // What each sakha status allows, in one line, for the admin.
  const SAKHA_ALLOWS = {
    applied: "No visits until you meet them, check their Aadhaar and set them to Verified.",
    verified: "Any visit. Owners see Verified.",
    paused: "Not sent anywhere, and their phone link stops working.",
    removed: "No longer with us. Their phone link stops working.",
  };
  // When a status changed, by whom, and the note.
  const statusHistory = (rows, names) => rows.length ? `<details style="margin-top:10px"><summary class="small" style="cursor:pointer"><b>History</b> <span class="muted">(${rows.length})</span></summary>
      <ul class="small" style="padding-left:18px;margin:8px 0 0">${rows.map((r) => `<li>${esc(fmtWhen(r.changed_at))} IST · ${r.old_status ? esc(names[r.old_status] || r.old_status) + " → " : ""}<b>${esc(names[r.new_status] || r.new_status)}</b> · ${esc(r.changed_by_name || "")}${r.note ? ": “" + esc(r.note) + "”" : ""}</li>`).join("")}</ul></details>` : "";
  const POLICE = { not_started: "Not applied yet", applied: "Applied, waiting", clear: "Clear", issue: "Something came up" };

  async function renderAdminBooking(ref) {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    loading();
    const { data: b, error } = await sb.from("bookings")
      .select("*, profiles(full_name, email, phone, lives_in, time_zone, owner_terms_at), properties(*)")
      .eq("ref", ref).maybeSingle();
    if (error || !b) { toast("Booking not found."); location.hash = "#admin"; return; }
    const [{ data: rep }, { data: inspectors }, { data: busy }, { data: sStats }, { data: fb }] = await Promise.all([
      sb.from("reports").select("*").eq("booking_id", b.id).maybeSingle(),
      sb.from("inspectors").select("*").order("name"),
      sb.from("bookings").select("inspector_id").not("inspector_id", "is", null).neq("status", "cancelled").neq("id", b.id),
      sb.rpc("sakha_stats"),
      sb.from("sakha_feedback").select("*").eq("booking_id", b.id).maybeSingle(),
    ]);
    const optStat = (i) => { const st = statsOf(sStats, i.id); return st && (st.visits || st.ratings) ? ` · ${st.ratings ? "★" + Number(st.avg_stars).toFixed(1) : "no reviews"} · ${st.visits} done` : " · new"; };
    const visitsOf = (id) => (busy || []).filter((x) => x.inspector_id === id).length;
    const canPick = (i) => i.status === "verified";
    const pickNote = (i) => canPick(i) ? "" : i.status === "applied" ? " (not verified yet)" : " (" + (SAKHA_ST[i.status] || ["?"])[0].toLowerCase() + ")";
    const w = F.visitWhen(b, b.profiles && b.profiles.time_zone);
    const proofSt = (b.properties && b.properties.ownership_status) || "none";
    const placeOk = proofSt === "verified" || (proofSt === "free_ok" && b.free_offer);
    const r = rep || { findings: [] };
    const o = b.profiles || {}, pl = b.properties || {};
    view.innerHTML = `
      <a href="#admin" class="small">← All bookings</a>
      <div class="top-row" style="margin-top:12px"><div><h1>${esc(b.ref)}</h1>
        <p class="muted" style="margin:0">${esc(w.ist)} · ${inr(b.amount_paise / 100)}${b.razorpay_payment_id ? " · " + esc(b.razorpay_payment_id) : ""}</p>
        ${w.local ? `<p class="muted small" style="margin:2px 0 0">Owner's time: ${esc(w.local)}</p>` : ""}</div>${tag(b.status, b)}</div>
      <div class="card"><div class="kv" style="margin-top:0">
        <div><b>Owner</b>${esc(o.full_name || "—")}<br>${esc(o.email || "")}${o.phone ? "<br>" + esc(o.phone) : ""}${o.lives_in ? "<br>Lives in " + esc(o.lives_in) : ""}${o.time_zone ? "<br>Time zone " + esc(o.time_zone) : ""}</div>
        <div><b>Place</b>${esc(pl.label || "")}${pl.bedrooms != null ? "<br>" + esc(placeDesc(pl)) + "<br>" + esc(roomsDesc(pl)) + "<br>" + esc(OCCUPANCY[pl.occupancy] || "") : ""}<br>${esc(fullAddress(pl))}${mapQuery(pl) ? ` · <a href="${esc(mapUrl(pl))}" target="_blank" rel="noopener">Map</a>` : ""}</div>
        <div><b>Opens the door</b>${esc(keyText(b))}<br>${esc(b.key_contact_phone || "")}</div>
        <div><b>Look closely at</b>${esc((b.focus || []).join(", ") || "Everything")}${b.notes ? "<br>“" + esc(b.notes) + "”" : ""}<br>Summary in ${esc(b.summary_language || "English")}</div>
        <div><b>Promises ticked</b>${b.declared_at ? "Booking: " + esc(fmtWhen(b.declared_at)) + " IST" : "Booking: none (made before 29 Dec 2026)"}<br>${o.owner_terms_at ? "Sign-up: " + esc(fmtWhen(o.owner_terms_at)) + " IST" : "Sign-up: not yet"}</div>
      </div></div>

      <div class="safe-grid">
        <div class="card" id="door-admin"><div class="muted small">Visit code</div><div class="visit-code">${esc(b.visit_code || "—")}</div>
          <div class="muted small">Only the owner has this. On the call at the door they check the sakha and read it out, and it unlocks the sakha's recording. Don't send it to the sakha or the key holder.</div>
          <p class="small" style="margin:8px 0 0">${b.door_verified_at ? `<b>✓ Checked in ${esc(doorWhen(b, "Asia/Kolkata"))} IST</b>${b.door_verified_how === "admin" ? " (by an admin)" : " (owner's code)"}`
            : b.door_code_locked_at ? `<b style="color:var(--teal)">🔒 Locked after 5 wrong codes</b>` : b.door_code_tries ? `${b.door_code_tries} wrong ${b.door_code_tries === 1 ? "try" : "tries"} so far` : "Not checked in yet"}</p>
          ${!b.door_verified_at && b.inspector_id && ["scheduled", "visited"].includes(b.status) ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">${b.door_code_locked_at ? `<button class="btn btn-accent" type="button" data-act="door-unlock" data-id="${esc(b.id)}" data-ref="${esc(b.ref)}">Let them try again</button>` : ""}<button class="btn btn-ghost" type="button" data-act="door-admin" data-id="${esc(b.id)}" data-ref="${esc(b.ref)}">Check them in myself</button></div>
          <p class="muted small" style="margin:6px 0 0">Check them in yourself only once you've seen them at the door, for example on a call with the owner.</p>` : ""}</div>
        <div class="card"><div class="muted small">Papers for this place</div>
          <div style="margin:6px 0"><span class="tag ${PROOF[proofSt][1]}">${esc(PROOF[proofSt][0])}</span></div>
          <a class="btn btn-accent" href="#admin/place/${esc(pl.id)}">${proofSt === "uploaded" ? "Check the papers" : "Open the checks"}</a>
          ${!placeOk ? `<div class="muted small" style="margin-top:8px">${proofSt === "free_ok" ? "This place is only OK for a free visit. Fully verify it before sending a sakha on this paid one." : "No sakha can be assigned until you set the place to OK for free visit (free bookings) or Fully verified."}</div>` : ""}</div>
        <div class="card"><div class="muted small">Redo</div>
          ${b.redo_requested_at ? `<p class="small" style="margin:6px 0 0"><b>Asked ${esc(fmtDate(b.redo_requested_at.slice(0, 10)))}</b><br>“${esc(b.redo_note)}”</p>` : `<p class="muted small" style="margin:6px 0 0">No redo asked for.</p>`}</div>
      </div>

      ${b.inspector_id && ["visited", "report_ready"].includes(b.status) ? `<div class="card" style="margin-top:14px"><div class="muted small">Owner's feedback on the sakha</div>
        ${fb && fb.stars ? `<p style="margin:6px 0 0">${starsHtml(fb.stars)} <b>${esc(STAR_WORDS[fb.stars])}</b></p>${fb.liked && fb.liked.length ? `<div class="small">Went well: ${esc(likedText(fb.liked))}</div>` : ""}${fb.comment ? `<div class="small" style="margin-top:4px">“${esc(fb.comment)}”</div>` : ""}`
          : `<p class="muted small" style="margin:6px 0 0">${fb && fb.skipped ? "The owner closed the feedback pop-up without rating." : "Not rated yet. Owners are asked once, when the report opens."}</p>`}</div>` : ""}
      <div id="walk-admin"></div>
      <div class="card" id="photos-admin" style="margin-top:14px"><h3 style="margin:0 0 4px">Photos from the visit</h3><p class="muted small" style="margin:0">Loading…</p></div>
      ${pricingCard(b, pl)}
      <form class="card form-sec" id="sched-form" style="margin-top:14px" novalidate>
        <h3>Visit</h3>
        ${guideBox("visit")}
        <div class="row-2">
          <label class="fld">Status<select name="status">${["awaiting_payment", "paid", "scheduled", "visited", "report_ready", "cancelled"].map((s) => `<option value="${s}" ${s === b.status ? "selected" : ""}>${esc(STATUS[s][0])}</option>`).join("")}</select></label>
          <label class="fld">Sakha (property inspector)<select name="inspector_id" ${!placeOk && !b.inspector_id ? "disabled" : ""}><option value="">Not assigned</option>${(inspectors || []).filter((i) => i.status !== "removed" || i.id === b.inspector_id).map((i) => `<option value="${esc(i.id)}" ${i.id === b.inspector_id ? "selected" : ""} ${!canPick(i) && i.id !== b.inspector_id ? "disabled" : ""}>${esc(i.name)}${esc(pickNote(i))}${esc(optStat(i))}</option>`).join("")}</select>
            ${!placeOk && !b.inspector_id ? `<span class="muted small" style="display:block;margin-top:4px">Check the place's papers first. <a href="#admin/place/${esc(pl.id)}">Check them</a></span>` : ""}</label>
        </div>
        <div id="sakha-pick-card" style="margin:-4px 0 14px"></div>
        <div class="row-2">
          <label class="fld">Visit date<input type="date" name="visit_date" value="${esc(b.visit_date)}"></label>
          <label class="fld">Time slot<select name="time_slot">${SLOTS.map((t) => `<option ${t === b.time_slot ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        </div>
        <div class="row-2">
          <label class="fld">Exact time, Kolkata (optional)<input type="datetime-local" name="visit_at" value="${esc(F.istInputValue(b.visit_at))}"></label>
          <div class="fld">Call at the door (Google Meet)<input type="url" name="live_link" maxlength="500" value="${esc(b.live_link)}" placeholder="Made for you when you save" aria-label="Call at the door (Google Meet)">
            <button class="btn btn-ghost" type="button" data-act="meet-make" data-id="${esc(b.id)}" style="margin-top:6px">${b.live_link ? "Make a new Meet link" : "Make a Meet link now"}</button></div>
        </div>
        <button class="btn btn-accent" type="submit">Save visit</button>
        <p class="muted small" style="margin:8px 0 0">When you save with a sakha, a Google Meet link is made for the call at the door if there isn't one. The owner sees their sakha, the time in their own time zone and a Join the call at the door button.</p>
      </form>
      <div id="wa-visit"></div>

      <form class="card form-sec" id="report-form" style="margin-top:14px" novalidate>
        <h3>Report ${r.published_at ? '<span class="tag green" style="margin-left:6px">Published</span>' : '<span class="tag grey" style="margin-left:6px">Draft</span>'}</h3>
        <label class="fld">Headline<input name="headline" maxlength="160" value="${esc(r.headline)}" placeholder="e.g. Mostly fine. One damp patch to watch."></label>
        <div class="fld" style="margin-bottom:6px">Findings</div>
        <p class="muted small" style="margin:0 0 8px">For anything to watch or to fix, say how urgent it is and who usually fixes it. The owner sees both.</p>
        <div id="findings">${(r.findings || []).map(findingRow).join("")}</div>
        <button class="btn btn-accent" type="button" data-act="add-finding" style="margin:6px 0 14px">+ Add a finding</button>
        <div class="fld" style="margin-bottom:6px">Dust in each room</div>
        <p class="muted small" style="margin:0 0 8px">${dustOf(r.dust).length ? "1 clean, 2 some dust, 3 heavy dust. The owner sees each room's rating." : dustOf(b.sakha_dust).length ? "Filled in from what the sakha marked after recording. Check it against the video. The owner sees each room's rating." : "1 clean, 2 some dust, 3 heavy dust. The sakha hasn't marked any yet. The owner sees each room's rating."}</p>
        <div id="dust-rows">${(dustOf(r.dust).length ? dustOf(r.dust) : dustOf(b.sakha_dust)).map(dustRow).join("")}</div>
        <button class="btn btn-accent" type="button" data-act="add-dust" style="margin:2px 0 14px">+ Add a room</button>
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

    Promise.all([
      sb.from("visit_videos").select("*").eq("booking_id", b.id).order("started_at"),
      sb.from("visit_videos").select("id, start_lat, start_lng, bookings!inner(property_id)").eq("bookings.property_id", pl.id).eq("status", "ready").neq("booking_id", b.id),
    ]).then(([mine, other]) => {
      const slot = document.getElementById("walk-admin");
      if (slot && !mine.error) slot.innerHTML = walkAdminCard(mine.data || [], [...(other.data || []), ...(mine.data || []).filter((v) => v.status === "ready")], b);
    });
    loadPhotos({ booking_id: b.id }).then((ph) => {
      const box = document.getElementById("photos-admin");
      if (!box) return;
      box.innerHTML = `<h3 style="margin:0 0 4px">Photos from the visit</h3>
        <p class="muted small" style="margin:0 0 10px">Taken by the sakha while recording. ▶ opens the video at that moment. Attach a photo to a finding and the owner sees it under that finding once you publish. Owners see no other photos.</p>`
        + (ph ? photosHtml(ph, "booking", { booking: b.id, consumer: pl.elec_consumer_no, supplier: pl.elec_supplier, match: b.meter_match, at: b.meter_checked_at }) : `<p class="warn small">Couldn't load the photos. Reload the page.</p>`);
      refreshFindingThumbs();
    });

    const insp = (inspectors || []).find((i) => i.id === b.inspector_id);
    if (insp && ["paid", "scheduled"].includes(b.status)) waVisitCard(b, insp);

    // The card under the sakha picker: their status, stars and visits, so the choice is easy to make.
    const pickSel = document.querySelector('#sched-form select[name="inspector_id"]'), pickBox = document.getElementById("sakha-pick-card");
    const showPick = async () => {
      const i = (inspectors || []).find((x) => x.id === pickSel.value);
      if (!i) { pickBox.innerHTML = ""; return; }
      const st = statsOf(sStats, i.id), top = st && st.top_liked && st.top_liked.length ? likedText(st.top_liked) : "";
      pickBox.innerHTML = `<div class="sakha-mini" data-id="${esc(i.id)}"><span class="ph" aria-hidden="true">🧑</span><div>
        <div><b>${esc(i.name)}</b> <span class="tag ${(SAKHA_ST[i.status] || SAKHA_ST.applied)[1]}">${esc((SAKHA_ST[i.status] || SAKHA_ST.applied)[0])}</span></div>
        <div class="small">${sakhaStatLine(st)}</div>${top ? `<div class="muted small">Owners liked: ${esc(top)}</div>` : ""}</div></div>`;
      const url = i.photo_path && await signedUrl("inspector-photos", i.photo_path);
      const card = pickBox.querySelector(".sakha-mini");
      if (url && card && card.dataset.id === i.id) card.querySelector(".ph").outerHTML = `<img src="${esc(url)}" alt="">`;
    };
    pickSel.addEventListener("change", showPick);
    showPick();
    document.getElementById("sched-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const live = String(fd.get("live_link") || "").trim();
      if (live && !/^https:\/\/[^\s<>"]+$/.test(live)) { toast("The Meet link should start with https://"); return; }
      const patch = { status: fd.get("status"), inspector_id: fd.get("inspector_id") || null, visit_date: fd.get("visit_date"),
        time_slot: fd.get("time_slot"), visit_at: F.fromIstInput(fd.get("visit_at")), live_link: live || null };
      const pick = patch.inspector_id && (inspectors || []).find((i) => i.id === patch.inspector_id);
      if (pick && patch.inspector_id !== b.inspector_id) {
        if (!placeOk) { toast(proofSt === "free_ok" ? "This place is only OK for a free visit. Fully verify it before sending a sakha on a paid one." : "Check this place's papers before assigning a sakha."); return; }
        if (["paused", "removed"].includes(pick.status)) { toast(pick.name + " is " + pick.status + ". Pick another sakha."); return; }
        if (!canPick(pick)) { toast(pick.name + " isn't Verified yet. Meet them, check their Aadhaar and set them to Verified, or pick another sakha."); return; }
      }
      let meetNote = "";
      if (!patch.live_link && patch.inspector_id && ["paid", "scheduled"].includes(patch.status)) {
        const m = await makeMeet(b.id);
        if (m.url) patch.live_link = m.url; else meetNote = " No Meet link: " + m.error;
      }
      const { error: err } = await sb.from("bookings").update(patch).eq("id", b.id);
      if (err) { toast("Couldn't save: " + err.message); return; }
      const changed = patch.inspector_id && ["paid", "scheduled"].includes(patch.status) && (patch.inspector_id !== b.inspector_id
        || patch.visit_date !== b.visit_date || patch.time_slot !== b.time_slot || (patch.visit_at || null) !== (b.visit_at ? new Date(b.visit_at).toISOString() : null));
      toast((changed ? "Visit saved. Send it to the sakha with the WhatsApp button below." : "Visit saved.") + meetNote);
      await renderAdminBooking(ref);
      if (changed) { const c = document.getElementById("wa-visit"); if (c && c.scrollIntoView) c.scrollIntoView({ behavior: "smooth", block: "center" }); }
    });

    document.getElementById("onsite-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target), n = (k) => Number(fd.get(k));
      const args = { p_booking: b.id, p_bedrooms: n("bedrooms"), p_living: n("living_rooms"), p_kitchens: n("kitchens"),
        p_bathrooms: n("bathrooms"), p_sqft: n("sqft"), p_update_place: fd.get("update_place") === "on" };
      if (!(args.p_sqft >= 100 && args.p_sqft <= 20000)) { toast("Add the area in sq ft (100 to 20,000)."); return; }
      const { data: res, error: err } = await sb.rpc("apply_onsite_count", args);
      if (err) { toast("Couldn't save: " + err.message); return; }
      toast(res.adjustment_paise > 0 ? "Saved. The owner owes " + rs(res.adjustment_paise) + " more."
        : res.adjustment_paise < 0 ? "Saved. Refund " + rs(-res.adjustment_paise) + " to the owner." : "Saved. No change to the price.");
      renderAdminBooking(ref);
    });

    const form = document.getElementById("report-form");
    let submitter = null;
    form.querySelectorAll("button[type=submit]").forEach((btn) => btn.addEventListener("click", () => (submitter = btn)));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const publish = Number((submitter || {}).dataset ? submitter.dataset.publish : 0);
      const fd = new FormData(form);
      const findings = [...form.querySelectorAll("#findings .f-row")].map((row) => {
        const f = { s: row.querySelector(".f-s").value, t: row.querySelector(".f-t").value.trim() };
        if (f.s !== "ok") { f.u = row.querySelector(".f-u").value; f.k = row.querySelector(".f-k").value || tradeGuess(f.t); }
        const ids = (row.dataset.p || "").split(",").filter(Boolean).slice(0, 12);
        if (ids.length) f.p = ids;
        return f;
      }).filter((f) => f.t);
      const url = String(fd.get("video_url") || "").trim();
      if (url && !/^https:\/\//.test(url)) { toast("The video link should start with https://"); return; }
      const dust = [];
      form.querySelectorAll("#dust-rows .d-row").forEach((row) => {
        const room = row.querySelector(".d-room").value.trim().replace(/\s+/g, " ").slice(0, 40), level = Number(row.querySelector(".d-level").value);
        if (room && DUST[level] && !dust.some((d) => d.room === room)) dust.push({ room, level });
      });
      const row = { booking_id: b.id, headline: String(fd.get("headline") || "").trim() || null, summary: String(fd.get("summary") || "").trim() || null, findings, dust, video_url: url || null };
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
  // Price, inspector pay, and the inspector's on-site count with any top-up or refund.
  function pricingCard(b, pl) {
    const q = b.price_detail || {}, o = b.onsite_detail || {};
    const v = (k) => (o[k] != null ? o[k] : pl[k]);
    const opt = (a, z, cur) => Array.from({ length: z - a + 1 }, (_, i) => `<option ${a + i === Number(cur) ? "selected" : ""}>${a + i}</option>`).join("");
    return `<div class="card" style="margin-top:14px"><h3 style="margin-top:0">Price</h3>
      <div class="kv" style="margin-top:0">
        <div><b>Owner paid</b>${b.free_offer ? "Nothing: free first inspection" : rs(b.amount_paise)}${b.visit_no ? `<br><span class="muted small">Their ${ord(b.visit_no)} inspection${b.free_offer ? (b.offer_code ? ", free with code " + esc(b.offer_code) : ", launch offer") + ". Check the place's papers before setting it up." : q.offer ? ", launch offer" : q.intro ? ", introductory" : ""}</span>` : ""}</div>
        <div><b>Sakha's pay</b>${b.inspector_paise != null ? rs(b.inspector_paise) : "—"}</div>
        ${q.rooms != null ? `<div><b>Worked out from</b>${esc(q.rooms)} rooms, ${esc(Number(q.sqft).toLocaleString("en-IN"))} sq ft, ${inr(q.rate_per_sqft)}/sq ft (${q.rate_source === "pincode" ? esc(q.rate_locality || q.pincode) : "citywide"}), ×${Number(q.multiplier).toFixed(1)}</div>` : ""}
        ${b.adjusted_amount_paise != null ? `<div><b>After the on-site count</b>${rs(b.adjusted_amount_paise)}<br><span class="small">${b.adjustment_paise > 0 ? "Owner owes " + rs(b.adjustment_paise) : b.adjustment_paise < 0 ? "Refund " + rs(-b.adjustment_paise) : "No difference"}</span></div>` : ""}
      </div>
      <form id="onsite-form" class="form-sec" style="margin-top:14px" novalidate>
        <h4 style="margin:0 0 8px">What the sakha counted on site</h4>
        <div class="row-2">
          <label class="fld">Bedrooms<select name="bedrooms">${opt(0, 10, v("bedrooms"))}</select></label>
          <label class="fld">Bathrooms<select name="bathrooms">${opt(0, 10, v("bathrooms"))}</select></label>
        </div>
        <div class="row-2">
          <label class="fld">Living and dining rooms<select name="living_rooms">${opt(0, 6, v("living_rooms"))}</select></label>
          <label class="fld">Kitchens<select name="kitchens">${opt(0, 4, v("kitchens"))}</select></label>
        </div>
        <div class="row-2">
          <label class="fld">Carpet area (sq ft)<input type="number" name="sqft" min="100" max="20000" value="${esc(o.sqft != null ? o.sqft : pl.carpet_sqft)}"></label>
          <label class="chip" style="align-self:end;margin-bottom:14px"><input type="checkbox" name="update_place" checked><span>Also correct the owner's place</span></label>
        </div>
        <button class="btn btn-accent" type="submit">Save count and work out the difference</button>
        <p class="muted small" style="margin:8px 0 0">Introductory and launch-offer inspections keep the price the owner paid. Collect a top-up or send a refund from your Razorpay dashboard.</p>
      </form></div>`;
  }

  // ---------- Admin: checking each place's papers ----------
  // ---------- Repairs: interest by trade, and quote requests (beta). We don't offer repairs yet. ----------
  async function renderAdminRepairs() {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    loading();
    const [ints, qs, st] = await Promise.all([
      sb.from("repair_interest").select("item_text, item_level, trade, owner_id, created_at, bookings(ref), properties(label, locality)").order("created_at", { ascending: false }),
      sb.from("repair_quote_requests").select("items, sent_to, sent_at, reply_to, created_at, bookings(ref), properties(label, locality, pincode, city, district), profiles(full_name, email, phone)").order("created_at", { ascending: false }),
      sb.from("pricing_settings").select("quote_email").eq("id", 1).maybeSingle(),
    ]);
    const error = ints.error || qs.error || st.error;
    if (error) { view.innerHTML = `<div class="card">${esc(error.message)}</div>`; return; }
    if (!["#admin/repairs", "#admin/fixes"].includes(location.hash)) return;
    const by = {};
    ints.data.forEach((x) => { const k = TRADES[x.trade] ? x.trade : "other"; (by[k] = by[k] || { taps: 0, owners: new Set() }).taps++; by[k].owners.add(x.owner_id); });
    const ranked = Object.entries(by).sort((p, q) => q[1].taps - p[1].taps);
    view.innerHTML = `<a href="#admin" class="small">← All bookings</a>
      <div class="top-row" style="margin-top:12px"><div><h1>Repairs</h1><p class="muted" style="margin:0">We don't offer repairs yet. Owners tap "I'd want mamaBARI to fix this" on report items, so you can see which repair service to build first. Quote requests (beta) go by email to the address below.</p></div></div>
      <form class="card form-sec" id="quote-addr" novalidate>
        <label class="fld">Where quote requests go<input name="quote_email" type="email" maxlength="200" value="${esc((st.data && st.data.quote_email) || "")}" required></label>
        <p class="muted small" style="margin:0 0 10px">The site sends each request from the connected Google account, with the subject "mamaBARI repair quote request: " and the booking ref. The owner is the Reply-To and gets a copy, so the reply goes straight to them.</p>
        <button class="btn btn-primary" type="submit">Save address</button></form>
      <div class="section-title"><h2>Interest by trade</h2><span class="muted small">${ints.data.length} ${ints.data.length === 1 ? "tap" : "taps"}</span></div>
      ${ranked.length ? `<div class="card"><table class="small" style="width:100%;border-collapse:collapse"><thead><tr><th style="text-align:left">Trade</th><th style="text-align:right">Items</th><th style="text-align:right">Owners</th></tr></thead>
        <tbody>${ranked.map(([k, v]) => `<tr data-trade="${esc(k)}"><td>${esc(TRADES[k][0])}</td><td style="text-align:right">${v.taps}</td><td style="text-align:right">${v.owners.size}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="card"><p class="muted" style="margin:0">No taps yet.</p></div>`}
      <div class="section-title"><h2>Quote requests (beta)</h2><span class="muted small">${qs.data.length}</span></div>
      ${qs.data.length ? qs.data.map((x) => { const o = x.profiles || {}, pl = x.properties || {}; return `<div class="card quote-req" style="margin-bottom:12px">
        <div class="kv" style="margin-top:0">
          <div><b>Asked</b>${esc(fmtDate(x.created_at.slice(0, 10)))}</div>
          <div><b>Owner</b>${esc(o.full_name || "")}${o.email ? `<br><span class="small">${esc(o.email)}</span>` : ""}${o.phone ? `<br><span class="small">${esc(o.phone)}</span>` : ""}</div>
          <div><b>Place</b>${esc(joinNew([pl.label, areaLine(pl)]))}</div>
          <div><b>Booking</b>${x.bookings ? `<a href="#admin/${esc(x.bookings.ref)}">${esc(x.bookings.ref)}</a>` : "—"}</div>
          <div><b>Sent to</b>${esc(x.sent_to)}<br><span class="small">${x.sent_at ? "✓ Sent, replies go to the owner" : "Not sent yet"}</span></div>
        </div>
        <ul class="small" style="margin:10px 0 0;padding-left:18px">${(x.items || []).map((f) => `<li>${esc(f.t)} <span class="muted">(${esc(URGENCY[urgencyOf(f)].toLowerCase())}; ${esc((TRADES[f.k] || TRADES.other)[0])})</span></li>`).join("")}</ul></div>`; }).join("")
        : `<div class="card"><p class="muted" style="margin:0">No quote requests yet.</p></div>`}
      ${ints.data.length ? `<details class="card" style="margin-top:14px"><summary class="small" style="cursor:pointer">Every tap (${ints.data.length})</summary>
        ${ints.data.map((x) => `<div class="small" style="margin-top:8px">${ICON[x.item_level] || "•"} ${esc(x.item_text)} <span class="muted">· ${esc((TRADES[x.trade] || TRADES.other)[0])} · ${esc(x.properties ? x.properties.label : "")} · ${x.bookings ? esc(x.bookings.ref) : ""} · ${esc(fmtDate(x.created_at.slice(0, 10)))}</span></div>`).join("")}</details>` : ""}`;
    document.getElementById("quote-addr").addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = String(new FormData(e.target).get("quote_email") || "").trim();
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(v)) { toast("That doesn't look like an email address."); return; }
      const { error: err } = await sb.from("pricing_settings").update({ quote_email: v }).eq("id", 1);
      if (err) { toast(err.message); return; }
      toast("Saved. New quote requests go to " + v + "."); renderAdminRepairs();
    });
  }

  async function renderAdminPlaces() {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    loading();
    const { data, error } = await sb.from("properties")
      .select("id, label, locality, pincode, city, district, ownership_status, deed_doc_path, papers_sent_at, ownership_checked_at, created_at, profiles(full_name, email)")
      .order("papers_sent_at", { ascending: true, nullsFirst: false });
    if (error) { view.innerHTML = `<div class="card">${esc(error.message)}</div>`; return; }
    if (location.hash !== "#admin/places") return;
    const groups = [["To check", "uploaded"], ["Deed to check", "free_ok+deed"], ["Deed missing: ask the owner for it", "free_ok"], ["Needs more from the owner", "rejected"], ["Papers not sent", "none"], ["Fully verified", "verified"], ["Declined", "declined"]];
    const deedMissing = (p) => !p.deed_doc_path && ["uploaded", "free_ok", "rejected"].includes(p.ownership_status);
    const groupOf = (p) => { const s = p.ownership_status || "none"; return s === "free_ok" && p.deed_doc_path ? "free_ok+deed" : s; };
    view.innerHTML = `<a href="#admin" class="small">← All bookings</a>
      <div class="top-row" style="margin-top:12px"><div><h1>Places</h1><p class="muted" style="margin:0">Check each owner's papers before anyone is sent. OK for free visit lets a sakha go on the free first inspection only. Fully verified allows any visit.</p></div></div>
      ${groups.map(([title, st]) => {
        const rows = data.filter((p) => groupOf(p) === st);
        if (!rows.length) return "";
        return `<div class="section-title"><h2>${title}</h2><span class="muted small">${rows.length}</span></div>
          ${rows.map((p) => `<a class="insp-row" href="#admin/place/${esc(p.id)}" style="text-decoration:none;color:inherit">
            <div class="grow"><h4>${esc(p.label)}</h4>
            <div class="muted small">${esc((p.profiles && (p.profiles.full_name || p.profiles.email)) || "")} · ${esc(areaLine(p))}${p.papers_sent_at ? " · sent " + esc(fmtDate(p.papers_sent_at.slice(0, 10))) : ""}</div></div>
            ${deedMissing(p) ? `<span class="tag red deed-missing">Deed missing</span> ` : ""}<span class="tag ${PROOF[p.ownership_status || "none"][1]}">${esc(PLACE_ST[p.ownership_status || "none"])}</span></a>`).join("")}`;
      }).join("") || `<div class="card"><p class="muted" style="margin:0">No places yet.</p></div>`}`;
  }

  async function renderAdminPlace(id) {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    loading();
    const [{ data: pl, error }, { data: rv }, { data: bks }, { data: hist }] = await Promise.all([
      sb.from("properties").select("*, profiles(full_name, email, phone, lives_in)").eq("id", id).maybeSingle(),
      sb.from("ownership_reviews").select("*").eq("property_id", id).maybeSingle(),
      sb.from("bookings").select("ref, status, amount_paise, free_offer, razorpay_payment_id, key_contact_name, key_contact_phone, created_at").eq("property_id", id).order("created_at", { ascending: false }),
      sb.from("status_log").select("*").eq("kind", "place").eq("subject_id", id).order("changed_at", { ascending: false }),
    ]);
    if (error || !pl) { toast("Place not found."); location.hash = "#admin/places"; return; }
    const r = rv || {}, o = pl.profiles || {}, st = pl.ownership_status || "none";
    const urls = await Promise.all(PAPER_FILES.map(([, col]) => signedUrl("ownership-docs", pl[col])));
    const oldFile = !pl.deed_doc_path && pl.ownership_doc_path ? await signedUrl("ownership-docs", pl.ownership_doc_path) : null;
    if (location.hash !== "#admin/place/" + id) return;
    const key = (bks || []).find((b) => b.key_contact_phone);
    const paid = (bks || []).filter((b) => b.razorpay_payment_id);
    const tick = (name, label, sub) => `<label class="chip" style="align-items:flex-start;text-align:left;width:100%;margin-bottom:8px"><input type="checkbox" name="${name}" ${r[name] ? "checked" : ""}><span><b>${label}</b>${sub ? `<br><span class="muted small">${sub}</span>` : ""}</span></label>`;
    const txt = (name, label, ph) => `<label class="fld">${label}<input name="${name}" maxlength="120" value="${esc(r[name])}" ${ph ? `placeholder="${ph}"` : ""}></label>`;
    const copy = (v) => (v ? ` <button class="btn btn-ghost" type="button" data-act="copy-text" data-text="${esc(v)}" style="padding:2px 10px">Copy</button>` : "");
    const file = (u, t) => (u ? `<a class="btn btn-accent" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t}</a>` : "");
    const ext = (u, t, cls) => `<a class="btn ${cls || "btn-accent"}" href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`;
    const isPic = (path) => /\.(jpe?g|png|webp)$/i.test(path || "");
    const deedPage = (u, path, title) => `<figure style="margin:0"><b class="small">${title}</b>${!u ? `<p class="muted small">Not sent</p>`
      : isPic(path) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer"><img src="${esc(u)}" alt="${title}" loading="lazy" style="display:block;width:100%;max-height:420px;object-fit:contain;border:1px solid var(--line);border-radius:10px;margin-top:6px;background:#fff"></a>`
      : `<p style="margin:6px 0 0">${file(u, "Open " + title.toLowerCase())}</p>`}</figure>`;
    const deedPages = pl.deed_names_path ? `<div class="deed-pages" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:14px">
        ${deedPage(urls[0], pl.deed_doc_path, "Deed first page")}${deedPage(urls[5], pl.deed_names_path, "Page naming the buyers")}</div>
      <p class="muted small" style="margin:6px 0 0">Check the buyers named here match the ID and the tax record, then tick Deed names the owner below. Tap a page to open it full size.</p>` : "";
    view.innerHTML = `
      <a href="#admin/places" class="small">← All places</a>
      <div class="top-row" style="margin-top:12px"><div><h1>${esc(pl.label)}</h1>
        <p class="muted" style="margin:0">${esc(o.full_name || o.email || "")} · ${esc(areaLine(pl))}</p></div>
        <span>${!pl.deed_doc_path && ["uploaded", "free_ok", "rejected"].includes(st) ? `<span class="tag red deed-missing">Deed missing</span> ` : ""}<span class="tag ${PROOF[st][1]}">${esc(PLACE_ST[st])}</span></span></div>
      <div class="card"><div class="kv" style="margin-top:0">
        <div><b>Owner</b>${esc(o.full_name || "—")}<br>${esc(o.email || "")}${o.phone ? "<br>" + esc(o.phone) : ""}${o.lives_in ? "<br>Lives in " + esc(o.lives_in) : ""}</div>
        <div><b>Address</b>${esc(fullAddress(pl) || "—")}${mapQuery(pl) ? `<br><a href="${esc(mapUrl(pl))}" target="_blank" rel="noopener">Open in maps</a>` : ""}</div>
        <div><b>City and district</b><form id="area-form" class="area-form" novalidate style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">
          <input name="city" maxlength="60" value="${esc(pl.city)}" placeholder="City or town" aria-label="City or town" style="flex:1 1 120px;min-width:0">
          <select name="district" aria-label="District" style="flex:1 1 140px;min-width:0"><option value="">District</option>${DISTRICTS.map((d) => `<option ${pl.district === d ? "selected" : ""}>${d}</option>`).join("")}</select>
          <button class="btn btn-ghost" type="submit" style="padding:4px 12px">Save</button></form>
          ${pl.city || pl.district ? "" : `<span class="muted small">Not given: added before we asked. Fill it in from the papers or ask the owner.</span>`}</div>
        <div><b>Property tax</b>${taxNums(pl).length ? esc(muniName(pl)) + "<br>" + taxNums(pl).map(([k, v]) => esc(k[0].toUpperCase() + k.slice(1)) + " " + esc(v) + copy(v)).join("<br>") : pl.tax_doc_path ? esc(muniName(pl) || "") + `<br><span class="small">The owner sent only the bill. Read the number off it and add it here.</span>` : "Not sent"}
          ${pl.tax_doc_path ? `<form id="tax-form" novalidate style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">
            <input name="assessment" maxlength="40" value="${esc(isKmc(pl) ? holdingOf(pl) : pl.assessment_no)}" placeholder="${isKmc(pl) ? "Assessee No. (12 digits)" : "Assessment number"}" aria-label="Assessment number" style="flex:1 1 140px;min-width:0">
            ${isKmc(pl) ? "" : `<input name="holding" maxlength="40" value="${esc(pl.holding_no)}" placeholder="Holding number (if any)" aria-label="Holding number" style="flex:1 1 120px;min-width:0">`}
            <button class="btn btn-ghost" type="submit" style="padding:4px 12px">Save</button></form>` : ""}</div>
        <div><b>Electricity bill</b>${pl.elec_consumer_no ? esc(SUPPLIERS[pl.elec_supplier] || "") + " consumer number " + esc(pl.elec_consumer_no) + copy(pl.elec_consumer_no) : pl.papers_sent_at ? "Not sent: the papers came before the bill was asked for. Press Needs more to ask for it." : "Not sent"}</div>
        <div><b>Deed</b>${pl.deed_no ? esc(pl.deed_no) + copy(pl.deed_no) + "<br>" + esc(pl.deed_year) + ", " + esc(pl.deed_office) : pl.papers_sent_at ? "Missing: sent before the deed was required. Press Needs more to ask the owner for it." : "Not sent"}</div>
        <div><b>ID sent</b>${esc(ID_KINDS[pl.id_doc_kind] || "—")}</div>
        <div><b>Sent</b>${pl.papers_sent_at ? esc(fmtWhen(pl.papers_sent_at)) + " IST" + (pl.owner_declared_at ? "<br>Declaration ticked" : "") : "—"}</div>
      </div>
      ${deedPages}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">${pl.deed_names_path ? "" : file(urls[0], "Open the deed")}${file(urls[1], "Open the tax bill")}${file(urls[2], "Open the ID")}${file(urls[4], "Open the electricity bill")}${file(urls[3], "Open the other papers")}${file(oldFile, "Open the earlier proof file")}</div>
      ${urls.some(Boolean) || oldFile ? `<p class="muted small" style="margin:8px 0 0">These links work for an hour.</p>` : ""}</div>

      <div class="safe-grid">
        <div class="card"><b>Deed: registration record</b> <span class="muted small">(optional, deeds from about 2000 on)</span>
          <ol class="small" style="padding-left:18px;margin:8px 0 12px">
            <li>On the West Bengal registration website, open e-Services, then Searching Deed.</li>
            <li>Search by name (the owner's name, year ${esc(pl.deed_year || "of the deed")}) or by the deed number.</li>
            <li>Check the deed number, date, office and the buyers' names match the photos they sent.</li>
            <li>Search their name in later years too, to see they haven't sold it.</li></ol>
          ${ext("https://wbregistration.gov.in/", "Open wbregistration.gov.in")}</div>
        ${!pl.municipality || pl.municipality === "kmc" ? `<div class="card"><b>KMC tax record</b> <span class="muted small">(a name check)</span>
          <ol class="small" style="padding-left:18px;margin:8px 0 12px">
            <li>Open the KMC bill page and enter the assessee number.</li>
            <li>Check the owner named on the record matches the ID (and the deed, once sent).</li>
            <li>Finds nothing? On the KMC portal open Online Services, Assessment-Collection, then Assessee Information Search, and search by ward, street and premises.</li></ol>
          <div style="display:flex;gap:8px;flex-wrap:wrap">${ext("https://www.kmcgov.in/KMCPortal/jsp/PDDemandPrint.jsp", "Open the KMC bill page")}${ext("https://www.kmcgov.in/KMCPortal/HomeAction.do", "KMC portal", "btn-ghost")}</div></div>`
          : `<div class="card"><b>${esc(muniName(pl))} tax record</b> <span class="muted small">(a name check)</span>
          <ol class="small" style="padding-left:18px;margin:8px 0 0">
            <li>On ${esc(muniName(pl))}'s property tax website, look up assessment number ${esc(pl.assessment_no || holdingOf(pl))}${pl.holding_no && pl.assessment_no ? " (holding number " + esc(pl.holding_no) + ")" : ""}.</li>
            <li>Check the owner named on the record matches the ID (and the deed, once sent).</li>
            <li>The record may not show the street address. The electricity bill covers that.</li></ol></div>`}
        <div class="card"><b>Electricity bill</b> <span class="muted small">(the address check)</span>
          <ol class="small" style="padding-left:18px;margin:8px 0 0">
            <li>Press <b>Open the electricity bill</b>. It should be from the last few months.</li>
            <li>Check the address is this place, and the name is the owner's or a family member's that the papers explain.</li>
            <li>On the visit, compare its consumer number with the sakha's meter reading photo. The tick for that is on the booking.</li></ol></div>
        <div class="card"><b>Call and payment</b>
          <p class="small" style="margin:8px 0">Three-way call with the owner${o.phone ? " (" + esc(o.phone) + ")" : ""} and ${key ? esc(key.key_contact_name || "the key holder") + " (" + esc(key.key_contact_phone) + ")" : "whoever holds the key"}. Ask the key holder whether they hold the keys, whether they expect the visit, and who the owner is. If someone lives there, they have to agree on the call.</p>
          <p class="small" style="margin:0">${paid.length ? "Razorpay payment" + (paid.length > 1 ? "s" : "") + ": " + paid.map((b) => esc(b.razorpay_payment_id)).join(", ") + ". Open it in Razorpay to see the payer's name." : "No card or UPI payments for this place yet."}</p></div>
      </div>
      <p class="muted small">These open the government websites, which only work well from India. If a page has moved, start from the site's home page.</p>

      <div style="margin-top:14px">${guideBox("place")}</div>
      <form class="card form-sec" id="review-form" style="margin-top:14px;max-width:760px" novalidate>
        <h3>Your checks</h3>
        <div class="row-2">${txt("name_on_id", "Name on the ID")}${txt("name_on_deed", "Name on the deed")}</div>
        <div class="row-2">${txt("name_on_tax", "Name on the tax record")}${txt("name_payer", "Payer's name (if they paid)")}</div>
        <p class="muted small" style="margin:-6px 0 14px">Bengali spellings vary, like Chowdhury and Chaudhuri. If a name is unclear, the father's or husband's name on the papers settles it.</p>
        ${tick("deed_name_match", "Deed names the owner", "The buyers named on the deed match the ID and the tax record")}
        ${tick("deed_found", "Deed found on the registration website", "Optional: number, date, office and names match")}
        ${tick("no_later_sale", "No later sale", "Optional: no later deed where this owner sold it")}
        ${tick("kmc_match", "Tax record names the owner", "The owner named on the municipal record for this assessment number matches the ID (and the deed, once sent)")}
        ${tick("bill_match", "Electricity bill matches", "Recent, the address is this place, and the name is the owner's or a family member's the papers explain" + (pl.elec_bill_path ? "" : ". Only when they sent one"))}
        ${tick("id_match", "ID matches", "The name on the ID matches the tax record (and the deed, once sent). For an e-Aadhaar, scan its QR with UIDAI's Aadhaar QR Scanner app first")}
        ${tick("extra_ok", "Heir, will or agent papers checked", "Only when the papers aren't in their name")}
        ${tick("call_done", "Call with the key holder done", "They hold the keys, expect the visit and name the owner. Anyone living there agreed.")}
        ${tick("payment_match", "Payer's name matches", "Only when they paid")}
        <label class="fld" style="margin-top:10px">Notes from the call<textarea name="call_note" rows="3" maxlength="1000" placeholder="Who you spoke to, when, and what they said">${esc(r.call_note)}</textarea></label>
        <label class="fld">Private notes<textarea name="internal_note" rows="2" maxlength="2000" placeholder="Only admins see these">${esc(r.internal_note)}</textarea></label>
        <button class="btn btn-accent" type="submit" value="save">Save checks</button>
        <h3 style="margin-top:24px">Status <span class="tag ${PROOF[st][1]}" style="margin-left:6px">${esc(PLACE_ST[st])}</span></h3>
        <label class="fld">Note to the owner<textarea name="owner_note" rows="2" maxlength="600" placeholder="Needed for Needs more and Decline. They see it on their dashboard.">${esc(pl.ownership_note)}</textarea></label>
        <ul class="muted small" style="padding-left:18px;margin:-6px 0 12px">
          <li><b>OK for free visit:</b> ID, tax bill and electricity bill checked; tax record names the owner, electricity bill and ID match, call with the key holder done, names on the ID and tax record written down. A sakha can go on the free first inspection only.</li>
          <li><b>Fully verified:</b> also the deed: the buyers it names match the owner, name on the deed written down. Looking it up on the registration website is optional. Any visit.</li>
          <li><b>Needs more:</b> most mismatches. Ask for exactly what's missing, like the mutation certificate or a clearer tax bill.</li>
          <li><b>Decline:</b> only when it isn't theirs. They can't book this place after that.</li></ul>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="btn btn-accent" type="submit" value="free_ok">OK for free visit</button>
          <button class="btn btn-primary" type="submit" value="verified">Fully verified</button>
          <button class="btn btn-accent" type="submit" value="rejected">Needs more</button>
          <button class="btn btn-ghost" type="submit" value="declined">Decline</button>
          ${!["none", "uploaded"].includes(st) && pl.papers_sent_at ? `<button class="btn btn-ghost" type="submit" value="uploaded">Back to Papers sent</button>` : ""}</div>
        <p class="muted small" style="margin:10px 0 0">You can change the status again at any time. Each change is kept below with who made it and when.</p>
        ${statusHistory(hist || [], PLACE_ST)}
      </form>
      ${(bks || []).length ? `<div class="section-title"><h2>Bookings for this place</h2></div>${bks.map((b) => `<a class="insp-row" href="#admin/${esc(b.ref)}" style="text-decoration:none;color:inherit"><div class="grow"><h4>${esc(b.ref)}</h4><div class="muted small">${b.free_offer ? "free" : rs(b.amount_paise)}</div></div>${tag(b.status, b)}</a>`).join("")}` : ""}`;
    document.getElementById("area-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const af = e.target.elements, c = af.city.value.trim(), d = af.district.value;
      if (c && c.length < 2) { toast("Write the city or town in full."); af.city.focus(); return; }
      const { error: ae } = await sb.rpc("set_place_area", { p_property: id, p_city: c || null, p_district: d || null });
      toast(ae ? "Couldn't save: " + ae.message : "City and district saved.");
      if (!ae) renderAdminPlace(id);
    });
    const taxForm = document.getElementById("tax-form");
    if (taxForm) taxForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const tf = taxForm.elements;
      const { error: te } = await sb.rpc("set_tax_numbers", { p_property: id, p_assessment: tf.assessment.value, p_holding: tf.holding ? tf.holding.value : null });
      toast(te ? "Couldn't save: " + te.message : "Tax numbers saved.");
      if (!te) renderAdminPlace(id);
    });
    const form = document.getElementById("review-form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = e.submitter, what = (btn && btn.value) || "save", fd = new FormData(form);
      const t = (k) => String(fd.get(k) || "").trim() || null;
      const row = { property_id: id, updated_at: new Date().toISOString() };
      ["deed_name_match", "deed_found", "no_later_sale", "kmc_match", "bill_match", "id_match", "extra_ok", "call_done", "payment_match"].forEach((k) => (row[k] = fd.get(k) === "on"));
      ["name_on_id", "name_on_deed", "name_on_tax", "name_payer", "call_note", "internal_note"].forEach((k) => (row[k] = t(k)));
      if ((what === "free_ok" || what === "verified") && !holdingOf(pl)) { toast("Add the tax bill's number under Property tax first, read off the bill."); const a = document.querySelector("#tax-form [name=assessment]"); if (a) a.focus(); return; }
      if ((what === "rejected" || what === "declined") && !t("owner_note")) { toast("Add a note to the owner saying what's needed or why."); form.querySelector('[name="owner_note"]').focus(); return; }
      const all = form.querySelectorAll("button"); all.forEach((x) => (x.disabled = true));
      const free = () => all.forEach((x) => (x.disabled = false));
      const sv = await sb.from("ownership_reviews").upsert(row, { onConflict: "property_id" });
      if (sv.error) { toast("Couldn't save: " + sv.error.message); free(); return; }
      if (what === "save") { toast("Checks saved."); free(); return; }
      if (what === "declined" && btn.dataset.sure !== "1") {
        btn.dataset.sure = "1"; btn.textContent = "Yes, decline this place"; free();
        toast("Checks saved. Press again to decline. The owner can't book this place after that.");
        return;
      }
      const { error: err } = await sb.rpc("review_ownership", { p_property: id, p_decision: what, p_note: t("owner_note") });
      if (err) { toast(err.message); free(); return; }
      toast(what === "verified" ? "Fully verified. You can assign a sakha to any of its bookings now."
        : what === "free_ok" ? "OK for free visit. You can assign a sakha to its free first inspection."
        : what === "rejected" ? "Set to Needs more. The owner sees your note on their dashboard."
        : what === "uploaded" ? "Back to Papers sent." : "Declined. The owner sees your note.");
      renderAdminPlace(id);
    });
  }

  // Phone tests for applicants: one shared link that records a walk around their own home with the live camera.
  const testPageUrl = (key) => new URL("phone-test.html", location.href.split("#")[0]).href + "#s=" + key;
  const testShareMsg = (url) => `mamaBARI phone camera test: open this on your phone, type your name and record a walk around your home: ${url}`;
  const testShareBox = (key) => {
    const url = testPageUrl(key);
    return `<label class="fld" style="margin-top:10px">The test link. It's the same for everyone.
        <input readonly value="${esc(url)}" onfocus="this.select()"></label>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn btn-primary" href="${esc("https://wa.me/?text=" + encodeURIComponent(testShareMsg(url)))}" target="_blank" rel="noopener noreferrer">Send on WhatsApp</a>
        <button class="btn btn-accent" type="button" data-act="copy-text" data-text="${esc(url)}">Copy</button>
        <button class="btn btn-ghost small" type="button" data-act="test-reset">Change link</button></div>`;
  };
  function phoneTestCard(tests, share) {
    const now = Date.now();
    const state = (x) => x.status === "ready" ? `<span class="tag green">Video in</span>`
      : x.status === "uploading" ? `<span class="tag">Sending</span>`
      : Date.parse(x.expires_at) < now ? `<span class="tag grey">Ran out</span>`
      : x.opened_at ? `<span class="tag">Opened</span>` : `<span class="tag grey">Not opened</span>`;
    const rows = tests.map((x) => `<div class="test-row" data-test="${esc(x.id)}" data-walk="1" data-rec="${esc(x.id)}" style="border-top:1px solid var(--line);padding:10px 0">
        <div class="small"><b>${x.name ? esc(x.name) : `<span class="muted">No name yet</span>`}</b> ${state(x)}</div>
        <div class="muted small">Link made ${esc(fmtDate(x.created_at))}${x.completed_at ? ` · recorded ${esc(fmtDate(x.started_at || x.completed_at))}` : x.status !== "ready" && Date.parse(x.expires_at) >= now ? ` · works until ${esc(new Date(x.expires_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }))}` : ""}</div>
        ${x.started_at ? `<div class="small">${x.duration_s ? esc(mins(x.duration_s)) : "?"}${x.width ? ` · ${x.width}×${x.height}${x.frame_rate ? ` at ${Math.round(x.frame_rate)} fps` : ""}` : ""}${x.bytes ? ` · ${Math.round(x.bytes / 1048576)} MB` : ""}${x.device ? ` · ${esc(x.device)}` : ""}</div>` : ""}
        ${x.status === "ready" ? `<button class="btn btn-primary" data-act="play-walk" data-test="1" data-id="${esc(x.id)}" data-mime="${esc(x.mime || "")}"${x.storage === "drive" ? ' data-drive="1"' : ""} style="margin-top:8px">▶ Play</button>` : ""}
        ${x.status === "ready" ? roomChips(x.room_marks, x.id) : ""}
        ${x.started_at ? `<div class="test-photos" data-test-photos="${esc(x.id)}" style="margin-top:8px"></div>` : ""}
        <button class="btn btn-ghost small" type="button" data-act="test-del" data-id="${esc(x.id)}" style="margin-top:8px">Delete</button>
      </div>`).join("");
    return `<div class="card form-sec" id="phone-tests" style="max-width:720px;margin-top:14px">
      <h3>Phone camera test for applicants</h3>
      <p class="muted small" style="margin-top:0">Send this link to anyone who wants to be a sakha. On their phone they type their name and record a walk around their own home with the live camera, with no time limit, (they can't send a saved video). Each video shows here on its own row. <b>Change link</b> makes a new one and the old one stops working.</p>
      <div class="link-out">${share && share.key ? testShareBox(share.key) : `<p class="warn small">Couldn't load the test link. Reload the page.</p>`}</div>
      ${rows || `<p class="muted small" style="margin:10px 0 0">No tests yet.</p>`}
    </div>`;
  }

  async function renderAdminInspectors() {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    loading();
    const { data: list, error } = await sb.from("inspectors").select("*").is("deleted_at", null).order("name");
    if (error) { view.innerHTML = `<div class="card">${esc(error.message)}</div>`; return; }
    const [photos, links, contacts, vetting, hist, visits, sStats, reviews, tests, share] = await Promise.all([
      Promise.all(list.map((i) => signedUrl("inspector-photos", i.photo_path))),
      sb.rpc("inspector_link_status").then((r) => r.data || []),
      sb.from("inspector_contacts").select("inspector_id, telegram_chat_id, telegram_name, telegram_linked_at, whatsapp").then((r) => r.data || []),
      sb.from("inspector_vetting").select("*").then((r) => r.data || []),
      sb.from("status_log").select("*").eq("kind", "sakha").order("changed_at", { ascending: false }).then((r) => r.data || []),
      sb.from("bookings").select("inspector_id, status").not("inspector_id", "is", null).neq("status", "cancelled").then((r) => r.data || []),
      sb.rpc("sakha_stats").then((r) => r.data || []),
      sb.from("sakha_feedback").select("booking_id, inspector_id, stars, liked, comment, shared, hidden_by_admin, created_at, bookings(ref)").not("stars", "is", null).order("created_at", { ascending: false }).limit(500).then((r) => r.data || []),
      sb.from("camera_tests").select("id, name, created_at, expires_at, opened_at, status, mime, storage, started_at, completed_at, bytes, duration_s, width, height, frame_rate, device, camera, room_marks")
        .order("created_at", { ascending: false }).limit(50).then((r) => r.data || []),
      sb.functions.invoke("video-access", { body: { action: "test_share" } }).then((r) => r.data || null).catch(() => null),
    ]);
    const linkOf = (id) => links.find((l) => l.inspector_id === id);
    const tgOf = (id) => contacts.find((c) => c.inspector_id === id && c.telegram_chat_id);
    const waOf = (id) => (contacts.find((c) => c.inspector_id === id) || {}).whatsapp || "";
    const vetOf = (id) => vetting.find((v) => v.inspector_id === id) || {};
    const visitsOf = (id) => visits.filter((b) => b.inspector_id === id).length;
    const names = Object.fromEntries(Object.entries(SAKHA_ST).map(([k, v]) => [k, v[0]]));
    const statusBox = (i) => {
      const st = SAKHA_ST[i.status] ? i.status : "applied";
      return `<div class="sakha-status" style="border:1px solid var(--line);border-radius:12px;padding:12px;margin:0 0 14px">
        <div class="small"><b>Status</b> <span class="tag ${SAKHA_ST[st][1]}" data-status="${st}">${SAKHA_ST[st][0]}</span></div>
        <p class="muted small" style="margin:6px 0 10px">${esc(SAKHA_ALLOWS[st])}</p>
        <div class="row-2"><label class="fld">Change to<select name="new_status">${Object.entries(SAKHA_ST).map(([k, v]) => `<option value="${k}" ${k === st ? "selected" : ""}>${v[0]}</option>`).join("")}</select></label>
          <label class="fld">Note (needed to pause or remove)<input name="status_note" maxlength="600" placeholder="e.g. Met them and checked their Aadhaar"></label></div>
        <button class="btn btn-accent" type="button" data-act="sakha-status">Save checks and change status</button>
        ${statusHistory(hist.filter((h) => h.subject_id === i.id), names)}</div>`;
    };
    const reviewsBox = (rows, st) => rows.length ? `<details style="margin:0 0 14px"><summary class="small" style="cursor:pointer"><b>Owner reviews</b> <span class="muted">(${rows.length})</span>${st && st.top_liked && st.top_liked.length ? ` <span class="muted">· liked most: ${esc(likedText(st.top_liked))}</span>` : ""}</summary>
        <ul class="small" style="padding-left:0;list-style:none;margin:8px 0 0">${rows.slice(0, 20).map((r) => `<li style="margin:0 0 8px">${starsHtml(r.stars)} <span class="muted">${esc(fmtDate(r.created_at.slice(0, 10)))}${r.bookings ? " · " + esc(r.bookings.ref) : ""}</span>${r.liked && r.liked.length ? `<br>${esc(likedText(r.liked))}` : ""}${r.comment ? `<br>“${esc(r.comment)}”<br><span class="muted">${!r.shared ? "Private: sent before notes were shown to other owners." : r.hidden_by_admin ? "Hidden from other owners." : "Other owners of this sakha see it, without the owner's name."}</span>${r.shared ? ` <button class="btn btn-ghost" type="button" style="padding:2px 10px;font-size:.8rem" data-act="fb-hide" data-b="${esc(r.booking_id)}" data-hide="${r.hidden_by_admin ? "0" : "1"}">${r.hidden_by_admin ? "Show it again" : "Hide from owners"}</button>` : ""}` : ""}</li>`).join("")}</ul></details>` : `<p class="muted small" style="margin:0 0 14px">No owner reviews yet.</p>`;
    const vetBox = (i) => {
      const v = vetOf(i.id), d = (k) => `value="${esc(v[k])}"`;
      return `<details class="vet" ${i.status !== "verified" ? "open" : ""} style="margin:0 0 14px"><summary class="small" style="cursor:pointer"><b>Checks</b></summary>
        <div class="row-2" style="margin-top:12px">
          <label class="fld">1. Met in person on<input type="date" name="met_on" ${d("met_on")}></label>
          <label class="fld">2. Aadhaar QR checked on<input type="date" name="aadhaar_checked_on" ${d("aadhaar_checked_on")}></label></div>
        <p class="muted small" style="margin:-6px 0 12px">Meet them, take a photo, and pay only into a bank account in their own name. Scan the QR on their Aadhaar with UIDAI's free Aadhaar QR scanner and check the photo and name.</p>
        <label class="fld">Last 4 digits of the Aadhaar<input name="aadhaar_last4" inputmode="numeric" maxlength="4" ${d("aadhaar_last4")} placeholder="Only the last 4"></label>
        <div class="aadhaar-box" style="border:1px solid var(--line);border-radius:12px;padding:12px;margin:0 0 14px">
          <b class="small">Aadhaar card</b> <span class="muted small">Only admins can see it. Owners and sakhas never do.</span>
          ${v.aadhaar_card_path ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 0">
            <button class="btn btn-ghost" type="button" data-act="aad-view">View card</button>
            <button class="btn btn-accent" type="button" data-act="aad-face">Use the face as their photo</button>
            <button class="btn btn-ghost" type="button" data-act="aad-del">Delete card</button></div>` : ""}
          <label class="fld" style="margin:10px 0 0">${v.aadhaar_card_path ? "Replace the card" : "The card (PDF, or a JPG or PNG photo)"}<input type="file" name="aadhaar_card" accept="application/pdf,image/jpeg,image/png,image/webp"></label>
          <p class="muted small" style="margin:4px 0 0">A masked e-Aadhaar PDF, with only the last 4 digits showing, is best. A PDF is kept as it is, password and all. It's saved when you press Save.</p></div>
        <div class="row-2">
          <label class="fld">3. Police clearance (optional for now)<select name="police_status">${Object.entries(POLICE).map(([k, t]) => `<option value="${k}" ${(v.police_status || "not_started") === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          <label class="fld">Applied on<input type="date" name="police_applied_on" ${d("police_applied_on")}></label></div>
        <div class="row-2">
          <label class="fld">Police clearance came through on<input type="date" name="police_verified_on" value="${esc(i.police_verified_on)}"></label>
          <label class="fld">Notes (only admins see these)<input name="vet_note" maxlength="2000" ${d("note")}></label></div>
        <p class="muted small" style="margin:0">Verified needs steps 1 and 2 done. Step 3 is optional for now. No visits before Verified. Owners don't see the police check.</p>
      </details>`;
    };
    if (location.hash !== "#admin/inspectors") return; // they moved on while this loaded
    const order = ["verified", "applied", "paused", "removed"];
    const sorted = [...list].sort((x, y) => order.indexOf(x.status) - order.indexOf(y.status) || x.name.localeCompare(y.name));
    const photoOf = (i) => photos[list.indexOf(i)];
    view.innerHTML = `
      <a href="#admin" class="small">← All bookings</a>
      <div class="top-row" style="margin-top:12px"><div><h1>Sakhas</h1><p class="muted" style="margin:0">Everyone who works for mamaBARI is a sakha. For now they're all property inspectors. You set each one's status: Applied, Verified, Paused or Removed. Only Verified sakhas can be given visits. Owners see their sakha's name, photo and Verified.</p></div></div>
      ${guideBox("sakha")}
      ${sorted.map((i) => `<form class="card form-sec insp-edit" data-id="${esc(i.id)}" style="max-width:720px" novalidate>
        <div class="insp-card">${photoOf(i) ? `<img src="${esc(photoOf(i))}" alt="">` : `<span class="ph" aria-hidden="true">🧑</span>`}<div class="grow" style="flex:1">
        <label class="fld">Name<input name="name" maxlength="80" value="${esc(i.name)}"></label></div></div>
        <div class="small" style="margin:-4px 0 4px">${sakhaStatLine(statsOf(sStats, i.id))}</div>
        ${reviewsBox(reviews.filter((r) => r.inspector_id === i.id), statsOf(sStats, i.id))}
        <div class="row-2"><label class="fld">${i.photo_path ? "Upload a different photo" : "Upload a photo"} (JPG or PNG, up to 5 MB)<input type="file" name="photo" accept="image/jpeg,image/png,image/webp">${i.photo_path ? `<button class="btn btn-ghost" type="button" data-act="photo-del" style="margin-top:6px;padding:4px 12px">Remove photo</button>` : ""}</label>
          <label class="fld">WhatsApp number<input name="whatsapp" type="tel" inputmode="tel" maxlength="20" value="${esc(waOf(i.id))}" placeholder="e.g. 98300 12345"></label></div>
        ${statusBox(i)}
        ${vetBox(i)}
        <button class="btn btn-accent" type="submit">Save</button>
        <div class="insp-link" style="border-top:1px solid var(--line);margin-top:14px;padding-top:12px">
          <b class="small">Phone link</b>
          <div class="muted small">${linkOf(i.id) ? `Made ${esc(fmtDate(linkOf(i.id).created_at))}${linkOf(i.id).last_used_at ? ", last opened " + esc(fmtWhen(linkOf(i.id).last_used_at)) + " IST" : ", not opened yet"}.` : "No link yet. The sakha opens it on their phone to see their visits and record the walkthrough. Nothing to install."}${["paused", "removed"].includes(i.status) ? " It doesn't work while they're " + esc(SAKHA_ST[i.status][0].toLowerCase()) + "." : ""}</div>
          <button class="btn btn-ghost" type="button" data-act="insp-link" data-id="${esc(i.id)}" data-name="${esc(i.name)}" data-wa="${esc(waOf(i.id))}" style="margin-top:8px">${linkOf(i.id) ? "Create a new link" : "Create phone link"}</button>
          <div class="link-out"></div>
          ${tgOf(i.id) ? `<div class="muted small" style="margin-top:10px"><b>Telegram:</b> connected${tgOf(i.id).telegram_name ? " as " + esc(tgOf(i.id).telegram_name) : ""} on ${esc(fmtDate(tgOf(i.id).telegram_linked_at))}. New and changed visits also reach them there.</div>` : ""}</div>
        <details class="sakha-delete" style="border-top:1px solid var(--line);margin-top:14px;padding-top:12px"><summary class="small" style="cursor:pointer"><b>Delete this sakha</b></summary>
          <p class="muted small" style="margin:8px 0">This can't be undone. Their phone link stops working, and their photo, Aadhaar card image, checks and contact details are deleted. You can't delete someone with a visit coming up: give it to another sakha first. ${(statsOf(sStats, i.id) || {}).visits || (statsOf(sStats, i.id) || {}).ratings ? "They've done visits, so their name stays on those past visits for the owners. They won't show here again." : "They have no past visits, so nothing of theirs is kept."}</p>
          <label class="fld">Type their name to confirm<input name="delete_name" autocomplete="off" placeholder="${esc(i.name)}"></label>
          <button class="btn btn-ghost" type="button" data-act="sakha-delete" style="border-color:var(--bad,#b3261e);color:var(--bad,#b3261e)">Delete ${esc(i.name)}</button></details></form>`).join("")}
      <form class="card form-sec insp-edit" style="max-width:720px;margin-top:14px" novalidate>
        <h3>Add a sakha (property inspector)</h3>
        <label class="fld">Name<input name="name" maxlength="80" placeholder="e.g. R. Das"></label>
        <label class="fld">WhatsApp number<input name="whatsapp" type="tel" inputmode="tel" maxlength="20" placeholder="e.g. 98300 12345"></label>
        <label class="fld">Photo (JPG or PNG, up to 5 MB)<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>
        <button class="btn btn-primary" type="submit">Add sakha</button>
        <p class="muted small" style="margin:8px 0 0">They start as Applied. Their checks and status show once they're added. They can't be given a visit until you set them to Verified.</p></form>
      ${phoneTestCard(tests, share)}`;
    // Each recorded test's photos, grouped by room, under its video (the 10 newest).
    document.querySelectorAll("[data-test-photos]").forEach((el, i) => {
      if (i >= 10) { el.remove(); return; }
      loadPhotos({ test_id: el.dataset.testPhotos }).then((ph) => { if (ph && ph.length) el.innerHTML = photosHtml(ph, "test"); else el.remove(); });
    });
    // Saves the form. Returns the sakha's id, or null if something was wrong.
    async function saveSakha(form) {
      const fd = new FormData(form), id = form.dataset.id;
      const row = { name: String(fd.get("name") || "").trim() };
      if (id) row.police_verified_on = fd.get("police_verified_on") || null;
      if (!row.name) { toast("Add the sakha's name."); return null; }
      const wa = String(fd.get("whatsapp") || "").trim().replace(/[-()]/g, " ").replace(/\s+/g, " ");
      if (wa && !/^\+?[0-9][0-9 ]{7,19}$/.test(wa)) { toast("Check the WhatsApp number: digits only, with + and the country code if it isn't Indian."); return null; }
      const vet = id ? {
        inspector_id: id, met_on: fd.get("met_on") || null, aadhaar_checked_on: fd.get("aadhaar_checked_on") || null,
        aadhaar_last4: String(fd.get("aadhaar_last4") || "").trim() || null, police_status: fd.get("police_status") || "not_started",
        police_applied_on: fd.get("police_applied_on") || null,
        note: String(fd.get("vet_note") || "").trim() || null, updated_at: new Date().toISOString(),
      } : null;
      if (vet && vet.aadhaar_last4 && !/^\d{4}$/.test(vet.aadhaar_last4)) { toast("Put only the last 4 digits of the Aadhaar."); return null; }
      if (vet && vet.police_status === "clear" && !row.police_verified_on) { toast("Add the date the police clearance came through, in step 3."); return null; }
      const saved = id ? await sb.from("inspectors").update(row).eq("id", id).select().single() : await sb.from("inspectors").insert(row).select().single();
      if (saved.error) throw saved.error;
      if (vet) {
        const vs = await sb.from("inspector_vetting").upsert(vet, { onConflict: "inspector_id" });
        if (vs.error) throw vs.error;
        const card = fd.get("aadhaar_card");
        if (card && card.size) {
          if (card.size > 10 * 1024 * 1024) throw new Error("That card is over 10 MB.");
          const isPdf = card.type === "application/pdf" || /\.pdf$/i.test(card.name);
          if (!isPdf && !/^image\/(jpeg|png|webp)$/.test(card.type)) throw new Error("The card has to be a PDF, or a JPG or PNG photo.");
          const small = isPdf ? null : await shrinkPhoto(card, 1600);
          const path = `${id}/${Date.now()}-aadhaar.${isPdf ? "pdf" : small ? "jpg" : (safeName(card.name).split(".").pop() || "jpg")}`;
          const up = await sb.storage.from("sakha-ids").upload(path, small || card, { contentType: isPdf ? "application/pdf" : small ? "image/jpeg" : card.type || "image/jpeg" });
          if (up.error) throw up.error;
          const old = vetOf(id).aadhaar_card_path;
          const r = await sb.from("inspector_vetting").update({ aadhaar_card_path: path }).eq("inspector_id", id);
          if (r.error) throw r.error;
          if (old) await sb.storage.from("sakha-ids").remove([old]);
        }
      }
      if (wa || (id && waOf(id))) {
        const c = await sb.from("inspector_contacts").upsert({ inspector_id: saved.data.id, whatsapp: wa || null, updated_at: new Date().toISOString() }, { onConflict: "inspector_id" });
        if (c.error) throw c.error;
      }
      const file = fd.get("photo");
      if (file && file.size) {
        if (file.size > 5 * 1024 * 1024) throw new Error("That photo is over 5 MB.");
        // Made small (480 px) before it's stored: owners load it on every booking page.
        const small = await shrinkPhoto(file, 480);
        const path = `${saved.data.id}/${Date.now()}-${safeName(file.name).replace(/\.\w+$/, "")}${small ? ".jpg" : "." + (safeName(file.name).split(".").pop() || "jpg")}`;
        const up = await sb.storage.from("inspector-photos").upload(path, small || file, { contentType: small ? "image/jpeg" : file.type || "image/jpeg", cacheControl: "604800" });
        if (up.error) throw up.error;
        const res = await sb.from("inspectors").update({ photo_path: path }).eq("id", saved.data.id);
        if (res.error) throw res.error;
      }
      return saved.data.id;
    }
    // The Aadhaar card image and the profile photo, for each sakha already added.
    const cardOf = async (id) => {
      const { data, error: err } = await sb.storage.from("sakha-ids").download(vetOf(id).aadhaar_card_path);
      if (err) throw err;
      return data;
    };
    const twoTap = (x, ask, run) => x.addEventListener("click", async () => {
      if (!x.dataset.sure) { x.dataset.sure = "1"; x.dataset.was = x.textContent; x.textContent = ask; setTimeout(() => { if (x.isConnected) { delete x.dataset.sure; x.textContent = x.dataset.was; } }, 5000); return; }
      x.disabled = true;
      try { await run(); if (location.hash === "#admin/inspectors") renderAdminInspectors(); }
      catch (err) { toast(err.message || String(err)); x.disabled = false; }
    });
    view.querySelectorAll("form.insp-edit[data-id]").forEach((form) => {
      const id = form.dataset.id, q = (a) => form.querySelector(`[data-act="${a}"]`);
      const isPdfCard = () => /\.pdf$/i.test(vetOf(id).aadhaar_card_path || "");
      if (q("aad-view")) q("aad-view").addEventListener("click", async () => {
        try {
          const blob = await cardOf(id), pdf = isPdfCard();
          const url = URL.createObjectURL(pdf ? new Blob([blob], { type: "application/pdf" }) : blob);
          let pic = url;
          if (pdf) {
            const bmp = await pdfFirstPage(blob);
            if (!bmp) { URL.revokeObjectURL(url); return; }
            const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height; c.getContext("2d").drawImage(bmp, 0, 0);
            pic = c.toDataURL("image/jpeg", 0.85);
          }
          openSheet(`<button class="close" type="button" data-act="sh-close" aria-label="Close">✕</button><div class="txt">
            <h2 id="sheet-title" style="margin:0 0 10px">Aadhaar card</h2><img src="${esc(pic)}" alt="Aadhaar card" style="width:100%;border-radius:8px">
            ${pdf ? `<p class="small" style="margin:8px 0 0">This is the PDF's first page. <a href="${esc(url)}" target="_blank" rel="noopener">Open the whole PDF</a></p>` : ""}
            <p class="muted small">Only admins can see this.</p></div>`);
          sheet.querySelectorAll('[data-act="sh-close"]').forEach((b) => b.addEventListener("click", () => { closeSheet(); setTimeout(() => URL.revokeObjectURL(url), 60000); }));
        } catch (err) { toast("Couldn't open it: " + (err.message || err)); }
      });
      if (q("aad-face")) q("aad-face").addEventListener("click", async () => {
        try {
          const blob = await cardOf(id);
          const img = isPdfCard() ? await pdfFirstPage(blob) : await createImageBitmap(blob);
          if (img) cropFace(id, img);
        } catch (err) { toast("Couldn't open it: " + (err.message || err)); }
      });
      if (q("aad-del")) twoTap(q("aad-del"), "Tap again to delete", async () => {
        const path = vetOf(id).aadhaar_card_path;
        const r = await sb.from("inspector_vetting").update({ aadhaar_card_path: null }).eq("inspector_id", id);
        if (r.error) throw r.error;
        const rm = await sb.storage.from("sakha-ids").remove([path]);
        if (rm.error) throw rm.error;
        toast("Card deleted.");
      });
      const del = q("sakha-delete");
      if (del) del.addEventListener("click", async () => {
        const typed = form.querySelector("[name=delete_name]").value.trim(), i = list.find((x) => x.id === id);
        if (!i || typed.toLowerCase() !== String(i.name).trim().toLowerCase()) { toast("Type their name exactly as it shows to delete them."); form.querySelector("[name=delete_name]").focus(); return; }
        del.disabled = true; del.textContent = "Deleting…";
        const { data, error: err } = await sb.rpc("delete_sakha", { p_inspector: id, p_name: typed });
        if (err) { toast(err.message); del.disabled = false; del.textContent = "Delete " + i.name; return; }
        // The files go too: their photo and Aadhaar card image.
        if (data && data.photo_path) await sb.storage.from("inspector-photos").remove([data.photo_path]);
        if (data && data.card_path) await sb.storage.from("sakha-ids").remove([data.card_path]);
        toast(i.name + " is deleted." + (data && data.kept_history ? " Their name stays on their past visits." : ""));
        if (location.hash === "#admin/inspectors") renderAdminInspectors();
      });
      if (q("photo-del")) twoTap(q("photo-del"), "Tap again to remove", async () => {
        const i = list.find((x) => x.id === id);
        const r = await sb.from("inspectors").update({ photo_path: null }).eq("id", id);
        if (r.error) throw r.error;
        if (i && i.photo_path) await sb.storage.from("inspector-photos").remove([i.photo_path]);
        toast("Photo removed.");
      });
    });
    // A PDF card: pdf.js (kept on our own site, loaded only here) draws its first page as a picture.
    // An e-Aadhaar PDF has a password; the admin types it here and it isn't kept anywhere.
    async function pdfFirstPage(blob) {
      const pdfjs = await (window.mbPdfjs ||= import(new URL("assets/vendor/pdfjs/pdf.min.js", location.href).href));
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("assets/vendor/pdfjs/pdf.worker.min.js", location.href).href;
      const data = new Uint8Array(await blob.arrayBuffer());
      let password, wrong = false;
      for (;;) {
        try {
          const doc = await pdfjs.getDocument({ data: data.slice(), password }).promise;
          const page = await doc.getPage(1), w1 = page.getViewport({ scale: 1 }).width;
          const vp = page.getViewport({ scale: Math.min(4, 1600 / w1) });
          const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
          await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
          const bmp = await createImageBitmap(c);
          doc.destroy();
          return bmp;
        } catch (e) {
          if (!e || e.name !== "PasswordException") throw e;
          password = await askPdfPassword(wrong || e.code === 2); wrong = true;
          if (password == null) return null;
        }
      }
    }
    function askPdfPassword(wrong) {
      return new Promise((done) => {
        openSheet(`<button class="close" type="button" data-act="pw-no" aria-label="Close">✕</button><form class="txt" id="pdf-pw" novalidate>
          <h2 id="sheet-title" style="margin:0 0 6px">This PDF has a password</h2>
          <p class="muted small" style="margin:0 0 10px">${wrong ? "That password didn't open it. " : ""}An e-Aadhaar PDF's password is usually the first 4 letters of the name in capitals, then the birth year. It's only used to open the file here, and isn't saved.</p>
          <label class="fld">PDF password<input type="password" name="pw" autocomplete="off"></label>
          <div class="cta"><button class="btn btn-primary" type="submit">Open</button><button class="btn btn-ghost" type="button" data-act="pw-no">Cancel</button></div></form>`);
        const f = document.getElementById("pdf-pw");
        f.querySelector("[name=pw]").focus();
        f.addEventListener("submit", (e) => { e.preventDefault(); const v = f.querySelector("[name=pw]").value; closeSheet(); done(v); });
        sheet.querySelectorAll('[data-act="pw-no"]').forEach((b) => b.addEventListener("click", () => { closeSheet(); done(null); }));
      });
    }
    // Crop the face from the card into the sakha's small profile photo. The card itself stays private.
    function cropFace(id, img) {
      openSheet(`<button class="close" type="button" data-act="crop-close" aria-label="Close">✕</button><div class="txt">
        <h2 id="sheet-title" style="margin:0 0 4px">Pick their face</h2>
        <p class="muted small" style="margin:0 0 10px">Drag the square onto their face. The slider makes it bigger or smaller. Only the square becomes their photo.</p>
        <canvas id="crop-cv" style="width:100%;touch-action:none;border-radius:8px;cursor:move"></canvas>
        <label class="fld" style="margin-top:10px">Size<input type="range" id="crop-size" min="8" max="100" value="40"></label>
        <div class="cta"><button class="btn btn-primary" type="button" data-act="crop-use">Use as their photo</button><button class="btn btn-ghost" type="button" data-act="crop-close">Cancel</button></div></div>`);
      const cv = document.getElementById("crop-cv"), sz = document.getElementById("crop-size"), ctx = cv.getContext("2d");
      const k = Math.min(1, 1000 / img.width), short = Math.min(img.width, img.height);
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      let cx = img.width * 0.22, cy = img.height * 0.55;
      const side = () => (short * Number(sz.value)) / 100;
      const box = () => { const s = side(); return [Math.max(0, Math.min(img.width - s, cx - s / 2)), Math.max(0, Math.min(img.height - s, cy - s / 2)), s]; };
      const draw = () => {
        const [x, y, s] = box();
        ctx.drawImage(img, 0, 0, cv.width, cv.height);
        ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.beginPath(); ctx.rect(0, 0, cv.width, cv.height); ctx.rect(x * k, y * k, s * k, s * k); ctx.fill("evenodd");
        ctx.strokeStyle = "#f5c518"; ctx.lineWidth = 3; ctx.strokeRect(x * k, y * k, s * k, s * k);
      };
      let down = false;
      const at = (e) => { const r = cv.getBoundingClientRect(); cx = ((e.clientX - r.left) / r.width) * img.width; cy = ((e.clientY - r.top) / r.height) * img.height; draw(); };
      cv.addEventListener("pointerdown", (e) => { down = true; cv.setPointerCapture(e.pointerId); at(e); });
      cv.addEventListener("pointermove", (e) => { if (down) at(e); });
      cv.addEventListener("pointerup", () => { down = false; });
      sz.addEventListener("input", draw);
      draw();
      sheet.querySelectorAll('[data-act="crop-close"]').forEach((b) => b.addEventListener("click", closeSheet));
      const use = sheet.querySelector('[data-act="crop-use"]');
      use.addEventListener("click", async () => {
        use.disabled = true; use.textContent = "Saving…";
        try {
          const [x, y, s] = box(), out = Math.min(480, Math.round(s)), c = document.createElement("canvas");
          c.width = c.height = out;
          c.getContext("2d").drawImage(img, x, y, s, s, 0, 0, out, out);
          const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.88));
          if (!blob) throw new Error("This browser couldn't make the photo.");
          const path = `${id}/${Date.now()}-photo.jpg`;
          const up = await sb.storage.from("inspector-photos").upload(path, blob, { contentType: "image/jpeg", cacheControl: "604800" });
          if (up.error) throw up.error;
          const r = await sb.from("inspectors").update({ photo_path: path }).eq("id", id);
          if (r.error) throw r.error;
          closeSheet(); toast("Photo set from the card.");
          if (location.hash === "#admin/inspectors") renderAdminInspectors();
        } catch (err) { toast("Couldn't save it: " + (err.message || err)); use.disabled = false; use.textContent = "Use as their photo"; }
      });
    }
    view.querySelectorAll('[data-act="fb-hide"]').forEach((x) => x.addEventListener("click", async () => {
      x.disabled = true;
      const { error: err } = await sb.rpc("admin_hide_feedback", { p_booking: x.dataset.b, p_hide: x.dataset.hide === "1" });
      if (err) { toast(err.message); x.disabled = false; return; }
      toast(x.dataset.hide === "1" ? "Hidden from other owners." : "Other owners can see it again.");
      if (location.hash === "#admin/inspectors") renderAdminInspectors();
    }));
    view.querySelectorAll("form.insp-edit").forEach((form) => {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
        try {
          const done = await saveSakha(form);
          if (!done) { btn.disabled = false; return; }
          toast(form.dataset.id ? "Saved." : "Sakha added."); if (location.hash === "#admin/inspectors") renderAdminInspectors();
        } catch (err) { toast("Couldn't save: " + (err.message || err)); btn.disabled = false; }
      });
      const sbtn = form.querySelector('[data-act="sakha-status"]');
      if (sbtn) sbtn.addEventListener("click", async () => {
        const next = form.querySelector("[name=new_status]").value, note = form.querySelector("[name=status_note]").value.trim();
        if (["paused", "removed"].includes(next) && !note) { toast("Add a note saying why."); form.querySelector("[name=status_note]").focus(); return; }
        sbtn.disabled = true;
        try {
          if (!(await saveSakha(form))) { sbtn.disabled = false; return; }
          const { data, error: err } = await sb.rpc("set_sakha_status", { p_inspector: form.dataset.id, p_status: next, p_note: note || null });
          if (err) throw err;
          toast("Status set to " + SAKHA_ST[next][0] + "." + (["paused", "removed", "applied"].includes(next) && data && data.upcoming
            ? " They still have " + data.upcoming + (data.upcoming === 1 ? " visit" : " visits") + " booked: give " + (data.upcoming === 1 ? "it" : "them") + " to another sakha." : ""));
          if (location.hash === "#admin/inspectors") renderAdminInspectors();
        } catch (err) { toast(err.message || String(err)); sbtn.disabled = false; }
      });
    });
  }

  // ---------- Admin: the storage Google account, inspector messages and the message log ----------
  const SETUP_NOTES = {
    "google-ok": "The storage Google account is connected.",
    "google-cancelled": "Connecting was cancelled at Google. Nothing changed.",
    "google-expired": "That took too long or was already used. Press Connect again.",
    "google-missing-permission": "Google didn't give the permissions it needs. Press Connect again and tick every box: Drive files, sending email and Google Meet.",
    "google-no-refresh": "Google didn't give a lasting permission. Remove mamaBARI at myaccount.google.com/connections for the storage account, then press Connect again.",
    "google-failed": "Google refused the connection. Check the client secret in Supabase and try again.",
  };
  const MSG_KIND = { booking_paid: "Booking paid", visit_set: "Sakha set", visit_assigned: "Visit to sakha", video_ready: "Video ready", report_ready: "Summary ready", repair_quote: "Repair quote request" };
  async function renderAdminSetup(note) {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    loading();
    const [{ data: st, error }, { data: ps }] = await Promise.all([
      sb.functions.invoke("integrations", { body: { action: "status" } }),
      sb.from("pricing_settings").select("help_phone, admin_alerts").eq("id", 1).maybeSingle(),
    ]);
    if (!location.hash.startsWith("#admin/setup")) return;
    if (error || !st) { view.innerHTML = `<a href="#admin" class="small">← All bookings</a><div class="card" style="margin-top:12px">Couldn't read the setup. The "integrations" server function may not be deployed yet.</div>`; return; }
    const g = st.google, t = st.telegram;
    const gBody = !g.client_secret_set
      ? `<p class="muted small">Waiting for the Google client secret. Add <b>GOOGLE_CLIENT_ID</b> and <b>GOOGLE_CLIENT_SECRET</b> under Supabase → Edge Functions → Secrets.</p>`
      : g.email
        ? `<p style="margin:0 0 6px">Connected: <b>${esc(g.email)}</b>${g.connected_at ? `, since ${esc(fmtDate(g.connected_at))}` : ""}.</p>
           ${g.ok === true ? `<p class="muted small" style="margin:0">Videos go to its "mamaBARI videos" folder, and owners' emails come from this address.</p>` : `<p class="small" style="color:var(--bad,#b3261e);margin:0">${esc(g.ok)}</p>`}
           ${g.meet ? `<p class="muted small" style="margin:6px 0 0">Google Meet links for the call at the door come from this account too.</p>`
             : `<p class="small" style="margin:8px 0 0"><b>Google Meet links are off.</b> To make a Meet link for each visit: turn on the Google Meet REST API in Google Cloud, then press <b>Connect again</b> and tick the Google Meet box.</p>
                <button class="btn btn-primary" data-act="setup-google" style="margin-top:8px">Connect again</button>`}
           <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn btn-accent" data-act="setup-test-email">Send me a test email</button>
           <button class="btn btn-ghost" data-act="setup-google">Connect a different account</button><button class="btn btn-ghost" data-act="setup-google-off">Disconnect</button></div>`
        : `<p class="muted small" style="margin:0 0 10px">Press Connect and sign in as the storage Google account, not your own. If Google says it hasn't verified the app, choose <b>Advanced</b>, then <b>Go to mamaBARI</b>, and tick every box.</p>
           <button class="btn btn-primary" data-act="setup-google">Connect Google Drive</button>
           <p class="muted small" style="margin:10px 0 0">Google needs this address listed under the OAuth client's Authorized redirect URIs: <code style="word-break:break-all">${esc(st.redirect_uri)}</code></p>`;
    const tBody = t.bot
        ? `<p style="margin:0 0 6px">Bot ready: <b>@${esc(t.bot)}</b>.</p><p class="muted small" style="margin:0">Each sakha presses the Telegram button on their phone page once. After that, new and changed visits reach them there, with their link.</p>
           <button class="btn btn-ghost" data-act="setup-telegram" style="margin-top:12px">Set up again</button>`
        : `<p class="muted small" style="margin:0 0 10px">The token is in. Press the button so Telegram knows where to send sakhas' replies.</p><button class="btn btn-primary" data-act="setup-telegram">Set up bot</button>`;
    const rows = st.recent || [];
    view.innerHTML = `<a href="#admin" class="small">← All bookings</a>
      <div class="top-row" style="margin-top:12px"><div><h1>Setup and messages</h1><p class="muted" style="margin:0">${t.token_set ? "Owners get emails and sakhas get Telegram messages on their own. Both are free." : "Owners get emails on their own, for free. Sakhas get each visit on WhatsApp, one tap from the booking page on your phone."}</p></div></div>
      ${note && SETUP_NOTES[note] ? `<div class="card" style="margin-bottom:14px"><b>${esc(SETUP_NOTES[note])}</b></div>` : ""}
      ${guideBox("setup")}
      <div class="card form-sec" style="max-width:720px"><h3 style="margin-top:0">Videos and owner emails: Google</h3>${gBody}</div>
      ${t.token_set ? `<div class="card form-sec" style="max-width:720px;margin-top:14px"><h3 style="margin-top:0">Sakha messages: Telegram</h3>${tBody}</div>`
        : `<div class="card form-sec" style="max-width:720px;margin-top:14px"><h3 style="margin-top:0">Sakha messages: WhatsApp from your phone</h3>
          <p class="muted small" style="margin:0">When you set a sakha on a booking, its page shows a <b>Send on WhatsApp</b> button with the whole message ready: the time, the address, who has the keys, what to film and their phone page link. One tap opens it in WhatsApp. Add each sakha's number on the <a href="#admin/inspectors">Sakhas</a> page so it opens straight in their chat. Nothing to set up and nothing to pay.</p></div>`}
      <form class="card form-sec" id="help-form" style="max-width:720px;margin-top:14px" novalidate><h3 style="margin-top:0">Help number for sakhas</h3>
        <p class="muted small" style="margin:0 0 8px">The <b>Call for help</b> button on every sakha's phone page rings this number.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end"><label class="fld" style="flex:1;min-width:200px;margin:0">Phone number<input name="help_phone" type="tel" inputmode="tel" maxlength="18" value="${esc((ps && ps.help_phone) || "")}" placeholder="+91 98300 00000"></label>
        <button class="btn btn-accent" type="submit">Save number</button></div></form>
      <div class="card form-sec" style="max-width:720px;margin-top:14px"><h3 style="margin-top:0">Emails to you about every step</h3>
        <p class="muted small" style="margin:0 0 10px">Each time someone signs up, adds a place, sends papers, books, pays, or a visit, video, summary, fix request, rating or sakha test moves on, every admin gets an email from the storage Google account. So does any message that couldn't go out.</p>
        <label class="chip"><input type="checkbox" id="admin-alerts" ${ps && ps.admin_alerts === false ? "" : "checked"}><span>Email me about every step</span></label></div>
      <div class="card" style="max-width:720px;margin-top:14px"><h3 style="margin-top:0">Recent messages</h3>
        ${rows.length ? rows.map((r) => `<div class="insp-row" style="padding:8px 0"><div class="grow">
            <div class="small"><b>${esc(MSG_KIND[r.kind] || r.kind)}</b> · ${esc(r.bookings ? r.bookings.ref : "")}${r.inspectors ? " · " + esc(r.inspectors.name) : ""} · ${esc(fmtWhen(r.created_at))} IST</div>
            <div class="muted small">${r.status === "sent" ? `Sent to ${esc(r.sent_to || r.channel || "")}` : r.status === "skipped" ? `Not sent: ${esc(r.last_error || "")}` : r.status === "failed" ? `Failed ${r.attempts} time${r.attempts === 1 ? "" : "s"}: ${esc(r.last_error || "")}` : "Waiting to send"}</div></div></div>`).join("")
          : `<p class="muted small" style="margin:0">Nothing yet. Messages show here as bookings are paid, visits are set and videos come in.</p>`}
        ${rows.some((r) => r.status === "failed" || r.status === "skipped") ? `<button class="btn btn-accent" data-act="setup-retry" style="margin-top:12px">Send the unsent ones again</button>` : ""}
      </div>`;
  }
  // Save the Call for help number from the Setup page.
  document.addEventListener("submit", async (e) => {
    if (!e.target || e.target.id !== "help-form") return;
    e.preventDefault();
    const raw = String(new FormData(e.target).get("help_phone") || "").trim();
    const v = raw ? raw.replace(/[^\d+ ]/g, "").replace(/\s+/g, " ") : null;
    if (v && !/^\+?[0-9 ]{8,18}$/.test(v)) { toast("Type a phone number, like +91 98300 00000."); return; }
    const { error } = await sb.from("pricing_settings").update({ help_phone: v }).eq("id", 1);
    toast(error ? error.message : v ? "Saved. Sakhas' Call for help rings " + v + "." : "Removed. Call for help is greyed out until you add a number.");
  });
  document.addEventListener("change", async (e) => {
    if (!e.target || e.target.id !== "admin-alerts") return;
    const on = e.target.checked;
    const { error } = await sb.from("pricing_settings").update({ admin_alerts: on }).eq("id", 1);
    toast(error ? error.message : on ? "On. You'll get an email for every step." : "Off. No emails about each step.");
  });
  async function setupAction(act) {
    const a = act.dataset.act;
    if (a === "setup-google-off" && act.dataset.confirm !== "1") { act.dataset.confirm = "1"; act.textContent = "Disconnect: new videos and emails stop"; return; }
    act.disabled = true;
    const action = { "setup-google": "google_start", "setup-google-off": "google_disconnect", "setup-telegram": "telegram_setup", "setup-test-email": "test_email", "setup-retry": "retry" }[a];
    const { data, error } = await sb.functions.invoke("integrations", { body: { action } });
    if (error || !data) {
      let msg = "That didn't work.";
      try { const j = await error.context.json(); if (j.error) msg = j.error; } catch (e) {}
      toast(msg); act.disabled = false; return;
    }
    if (action === "google_start") { location.href = data.url; return; }
    if (action === "test_email") toast("Sent to " + data.to + ". Check that inbox, and spam.");
    if (action === "telegram_setup") toast("Bot @" + data.bot + " is ready.");
    if (action === "google_disconnect") toast("Disconnected.");
    if (action === "retry") toast(`Sent ${data.sent}, not sent ${data.skipped + data.failed}.`);
    if (location.hash === "#admin/setup") renderAdminSetup(); else location.hash = "#admin/setup";
  }

  async function renderAdminPricing() {
    if (!me.profile || !me.profile.is_admin) { location.hash = "#home"; return; }
    setActive("admin");
    loading();
    const [{ data: st, error: e1 }, { data: rates, error: e2 }, { data: codes, error: e3 }, { data: used }] = await Promise.all([
      sb.from("pricing_settings").select("*").eq("id", 1).single(),
      sb.from("area_rates").select("*").order("pincode"),
      sb.from("offer_codes").select("*").order("created_at", { ascending: false }),
      sb.from("bookings").select("offer_code").not("offer_code", "is", null).neq("status", "cancelled"),
    ]);
    if (e1 || e2 || e3) { view.innerHTML = `<div class="card">${esc((e1 || e2 || e3).message)}</div>`; return; }
    const uses = {};
    (used || []).forEach((x) => { uses[x.offer_code] = (uses[x.offer_code] || 0) + 1; });
    const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);   // Kolkata date
    const codeState = (c) => !c.active ? ["Off", "grey"] : c.ends_on && c.ends_on < today ? ["Ended", "grey"]
      : c.max_uses && (uses[c.code] || 0) >= c.max_uses ? ["Used up", "grey"] : ["Working", "green"];
    const r = (p) => p / 100;
    const f = (name, label, val, step) => `<label class="fld">${label}<input type="number" name="${name}" step="${step || 1}" min="0" value="${esc(val)}"></label>`;
    view.innerHTML = `
      <a href="#admin" class="small">← All bookings</a>
      <div class="top-row" style="margin-top:12px"><div><h1>Prices and area rates</h1><p class="muted" style="margin:0">Changes apply to new bookings. Booked ones keep their price.</p></div></div>
      ${guideBox("codes")}
      <div class="card form-sec" style="max-width:720px">
        <h3>Codes for a free first inspection</h3>
        <p class="muted small" style="margin-top:0">An owner types a code when booking and their first inspection is free. Each owner account gets one free inspection, and you still approve the place's papers before anyone goes. A cancelled booking gives its use back.</p>
        <div id="codes">${(codes || []).length ? codes.map((c) => { const [t, tone] = codeState(c); return `<div class="insp-row" data-code="${esc(c.code)}"><div class="grow"><h4>${esc(c.code)}</h4>
          <div class="muted small">Used ${uses[c.code] || 0}${c.max_uses ? " of " + c.max_uses : ""} · ${c.ends_on ? "last day " + fmtDate(c.ends_on) : "no end date"}${c.note ? " · " + esc(c.note) : ""}</div></div>
          <span class="tag ${tone}">${t}</span>
          <button class="btn" data-act="code-toggle" data-code="${esc(c.code)}" data-on="${c.active ? 1 : 0}">${c.active ? "Switch off" : "Switch on"}</button></div>`; }).join("") : `<p class="muted small">No codes yet.</p>`}</div>
        <form id="code-add" novalidate style="margin-top:12px">
          <div class="row-2">
            <label class="fld">Code (letters and numbers)<input name="code" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" style="text-transform:uppercase" placeholder="e.g. FIRSTFREE"></label>
            <label class="fld">Last day it works (optional)<input name="ends_on" type="date" min="${today}"></label></div>
          <div class="row-2">
            <label class="fld">Most uses in total (optional)<input name="max_uses" type="number" min="1" max="100000" placeholder="No limit"></label>
            <label class="fld">Note for you (optional)<input name="note" maxlength="200" placeholder="e.g. Facebook group, Dec"></label></div>
          <button class="btn btn-accent" type="submit">Add code</button>
        </form>
      </div>
      <form class="card form-sec" id="settings-form" style="max-width:720px;margin-top:14px" novalidate>
        ${C.mode === "live" ? "" : `<h3>Paid bookings while payments are in test mode</h3>
        <label class="chip"><input type="checkbox" name="owners_can_pay" ${st.owners_can_pay ? "checked" : ""}><span>Owners can start a paid booking</span></label>
        <p class="muted small" style="margin:6px 0 14px">Off for now: a test checkout takes no real money, so owners can only book their free first inspection with a code, and paid booking buttons say paid inspections open soon. You can still try a test payment yourself. With live Razorpay keys, owners can always pay.</p>`}
        <h3>Launch price for everyone's first inspection</h3>
        <label class="chip"><input type="checkbox" name="first_offer" ${st.first_offer !== false ? "checked" : ""}><span>Each owner's first inspection at a launch price, no code needed</span></label>
        <div class="row-2" style="margin-top:10px">${f("first_price", "First inspection price (₹, 0 for free)", r(st.first_price_paise ?? 75000))}<span></span></div>
        <p class="muted small" style="margin:0">Off for now: free first inspections go by code instead. Untick to end the offer: first inspections then cost the introductory price. Bookings already made keep their price. At ₹0 the owner must send the place's papers to book, and you can only schedule the visit once you've approved them.</p>
        <h3>Introductory price</h3>
        <div class="row-2">${f("intro_visits", "Introductory inspections per owner", st.intro_visits)}${f("intro_price", "Introductory price (₹)", r(st.intro_price_paise))}</div>
        <h3>After that: (base + per room + per sq ft) × value step</h3>
        <div class="row-2">${f("min_price", "Lowest price, never less (₹)", r(st.min_price_paise ?? 149900))}<span></span></div>
        <div class="row-2">${f("base", "Base (₹)", r(st.base_paise))}${f("per_room", "Per room (₹)", r(st.per_room_paise))}</div>
        <div class="row-2">${f("per_sqft", "Per sq ft (₹)", r(st.per_sqft_paise), "0.01")}${f("default_rate_per_sqft", "Citywide rate (₹ per sq ft)", st.default_rate_per_sqft)}</div>
        <h3>Value steps</h3>
        <div class="row-2">${f("band1_lakh", "Lower step: value under (₹ lakh)", st.band1_upto_rupees / 1e5, "0.1")}${f("band1_multiplier", "× multiplier", st.band1_multiplier, "0.05")}</div>
        <div class="row-2">${f("band2_lakh", "Middle step: value up to (₹ lakh)", st.band2_upto_rupees / 1e5, "0.1")}${f("band2_multiplier", "× multiplier", st.band2_multiplier, "0.05")}</div>
        <div class="row-2">${f("top_multiplier", "Above that: × multiplier", st.top_multiplier, "0.05")}<span></span></div>
        <h3>Sakha's pay</h3>
        <div class="row-2">${f("inspector_pay", "Sakha's pay per visit (₹)", r(st.inspector_pay_paise ?? 50000))}<span></span></div>
        <p class="muted small" style="margin:0">The same for every visit, free or paid. Changing it also updates visits that aren't done yet.</p>
        <button class="btn btn-primary" type="submit">Save prices</button>
      </form>
      <div class="card form-sec" style="max-width:720px;margin-top:14px">
        <h3>Going rate by pin code</h3>
        <p class="muted small" style="margin-top:0">Rough rupees per sq ft. Pin codes not listed use the citywide rate.</p>
        <div id="rates">${rates.map(rateRow).join("")}</div>
        <form id="rate-add" class="f-row rate-row" style="margin-top:10px" novalidate>
          <input name="pincode" inputmode="numeric" maxlength="6" placeholder="Pin code" aria-label="Pin code">
          <input name="locality" maxlength="120" placeholder="Area" aria-label="Area">
          <input name="rate" type="number" min="500" placeholder="₹ per sq ft" aria-label="Rupees per sq ft">
          <button class="btn btn-accent" type="submit">Add</button>
        </form>
      </div>`;
    document.getElementById("settings-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target), n = (k) => Number(fd.get(k));
      const paise = (k) => Math.round(n(k) * 100);
      const patch = {
        first_price_paise: paise("first_price"), intro_visits: n("intro_visits"), intro_price_paise: paise("intro_price"), min_price_paise: paise("min_price"), base_paise: paise("base"),
        per_room_paise: paise("per_room"), per_sqft_paise: paise("per_sqft"), default_rate_per_sqft: n("default_rate_per_sqft"),
        band1_upto_rupees: Math.round(n("band1_lakh") * 1e5), band1_multiplier: n("band1_multiplier"),
        band2_upto_rupees: Math.round(n("band2_lakh") * 1e5), band2_multiplier: n("band2_multiplier"),
        top_multiplier: n("top_multiplier"), inspector_pay_paise: paise("inspector_pay"),
      };
      if (Object.values(patch).some((x) => !Number.isFinite(x) || x < 0) || patch.intro_price_paise <= 0) { toast("Check the numbers: none can be blank or negative."); return; }
      if (patch.band2_upto_rupees < patch.band1_upto_rupees) { toast("The middle step has to end above the lower step."); return; }
      const extra = C.mode === "live" ? {} : { owners_can_pay: fd.get("owners_can_pay") === "on" };
      const { error } = await sb.from("pricing_settings").update({ ...patch, ...extra, first_offer: fd.get("first_offer") === "on" }).eq("id", 1);
      toast(error ? "Couldn't save: " + error.message : "Prices saved. New bookings use them.");
    });
    document.getElementById("code-add").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const row = { code: String(fd.get("code") || "").toUpperCase().replace(/\s+/g, ""), ends_on: fd.get("ends_on") || null,
        max_uses: fd.get("max_uses") ? Number(fd.get("max_uses")) : null, note: String(fd.get("note") || "").trim() || null };
      if (!/^[A-Z0-9-]{4,24}$/.test(row.code)) { toast("Use 4 to 24 letters, numbers or dashes for the code."); return; }
      if (row.ends_on && row.ends_on < today) { toast("Pick a last day from today on."); return; }
      if (row.max_uses != null && !(Number.isInteger(row.max_uses) && row.max_uses >= 1)) { toast("Most uses has to be a whole number, 1 or more."); return; }
      const { error } = await sb.from("offer_codes").insert(row);
      if (error) { toast(/duplicate|23505/.test(error.message) ? "That code already exists." : "Couldn't save: " + error.message); return; }
      toast("Code " + row.code + " added."); renderAdminPricing();
    });
    document.getElementById("rate-add").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const row = { pincode: String(fd.get("pincode") || "").trim(), locality: String(fd.get("locality") || "").trim() || null, rate_per_sqft: Number(fd.get("rate")) };
      if (!/^[1-9][0-9]{5}$/.test(row.pincode) || !(row.rate_per_sqft >= 500)) { toast("Add a 6-digit pin code and a rate of at least ₹500."); return; }
      const { error } = await sb.from("area_rates").upsert(row);
      if (error) { toast("Couldn't save: " + error.message); return; }
      toast("Rate saved."); renderAdminPricing();
    });
  }
  function rateRow(x) {
    return `<div class="f-row rate-row" data-pin="${esc(x.pincode)}">
      <input value="${esc(x.pincode)}" disabled aria-label="Pin code">
      <input name="locality" maxlength="120" value="${esc(x.locality)}" aria-label="Area">
      <input name="rate" type="number" min="500" value="${esc(x.rate_per_sqft)}" aria-label="Rupees per sq ft">
      <button type="button" class="btn btn-accent" data-act="rate-save">Save</button>
      <button type="button" class="btn btn-ghost" data-act="rate-del" aria-label="Remove">✕</button></div>`;
  }

  function findingRow(f) {
    f = f || { s: "ok", t: "" };
    const fixable = f.s === "watch" || f.s === "bad";
    const ids = Array.isArray(f.p) ? f.p.filter((x) => typeof x === "string") : [];
    return `<div class="f-row" data-p="${esc(ids.join(","))}">
      <select class="f-s" aria-label="How it looks">${[["ok", "✅ Fine"], ["watch", "🟡 Watch"], ["bad", "🔴 Fix"]].map(([v, l]) => `<option value="${v}" ${v === f.s ? "selected" : ""}>${l}</option>`).join("")}</select>
      <input class="f-t" maxlength="300" value="${esc(f.t)}" placeholder="e.g. Bedroom 2: damp patch on the north wall" aria-label="Finding">
      <button type="button" class="btn btn-ghost" data-act="del-finding" aria-label="Remove">✕</button>
      <div class="f-more" style="grid-column:1/-1;display:${fixable ? "flex" : "none"};gap:8px;flex-wrap:wrap">
        <select class="f-u" aria-label="How urgent" style="flex:1;min-width:150px">${Object.entries(URGENCY).map(([v, l]) => `<option value="${v}" ${v === (fixable ? urgencyOf(f) : "watch") ? "selected" : ""}>${l}</option>`).join("")}</select>
        <select class="f-k" aria-label="Who usually fixes it" style="flex:1;min-width:150px"><option value="">Trade: guess from the words</option>${Object.entries(TRADES).map(([v, l]) => `<option value="${v}" ${v === f.k ? "selected" : ""}>${l[0]}</option>`).join("")}</select>
      </div>
      <div class="f-photos" style="grid-column:1/-1"></div></div>`;
  }

  // A sample report anyone can open from the landing page. Made-up data from data.js, marked as an example.
  function renderSample() {
    const r = (window.OWNER && (window.OWNER.inspections || []).find((x) => x.id === "INS-2026-09")) || null;
    if (!r) { view.innerHTML = `<div class="card"><b>The sample report isn't available.</b><p><a class="btn btn-accent" href="./">Back to mamaBARI</a></p></div>`; return; }
    view.innerHTML = `<div class="card"><span class="tag">Sample · an illustration, not a real place</span>
      <h2 style="margin:10px 0 4px">What a report looks like</h2>
      <p class="muted small">After each visit you get the full video and a short summary like this one in your dashboard.</p></div>
      <div class="card"><video controls playsinline preload="metadata" src="${esc(r.video)}" style="width:100%;border-radius:12px;background:#000"></video>
      <h3 style="margin:12px 0 6px">${esc(r.headline)}</h3>
      ${(r.findings || []).map((f) => `<div class="finding"><span>${ICON[f.s] || "•"}</span><span>${esc(f.t)}</span></div>`).join("")}
      ${dustBlock(r.dust)}
      <p class="muted small" style="margin-top:10px">Real reports also show, for each item to watch or fix, how urgent it is and who usually fixes it.</p></div>
      <div class="card"><a class="btn btn-accent" href="#service/inspection">Book an inspection</a> <a class="btn btn-ghost" href="./">Back to mamaBARI</a></div>`;
  }

  // ---------- Router ----------
  const PUBLIC = ["services", "service", "sample", "inspection"];
  async function route() {
    const [name, arg, extra] = location.hash.replace(/^#/, "").split("/");
    if (sheetBg.classList.contains("open")) closeSheet();
    if (!me && !PUBLIC.includes(name)) { renderSignIn(location.hash); return; }
    document.body.classList.remove("signed-out");
    if (me && name !== "admin" && !PUBLIC.includes(name) && !(me.profile && me.profile.owner_terms_at)) { renderOwnerTerms(); return; }
    try {
      switch (name) {
        case "services": renderServices(); break;
        case "sample": case "inspection": renderSample(); break;
        case "service": renderServices(); serviceSheet(arg); break;
        case "book": await renderBook(arg); break;
        case "inspections": await renderInspections(); break;
        case "booking": await renderBooking(arg, extra === "paid"); break;
        case "place": extra === "papers" ? await renderPapers(arg) : await renderPlace(arg); break;
        case "account": await renderAccount(); break;
        case "admin": arg === "guide" ? renderAdminGuide() : arg === "places" ? await renderAdminPlaces() : arg === "place" ? await renderAdminPlace(extra) : arg === "pricing" ? await renderAdminPricing() : arg === "repairs" || arg === "fixes" ? await renderAdminRepairs() : arg === "inspectors" ? await renderAdminInspectors() : arg === "setup" ? await renderAdminSetup(extra) : arg ? await renderAdminBooking(arg) : await renderAdmin(); break;
        default: await renderHome();
      }
    } catch (err) {
      view.innerHTML = `<div class="card"><b>Something went wrong.</b><p class="muted small">${esc(err.message || err)}</p><button class="btn btn-accent" data-act="reload">Try again</button></div>`;
    }
    if (!sheetBg.classList.contains("open")) window.scrollTo(0, 0);
  }

  // ---------- Events ----------
  document.addEventListener("change", async (e) => {
    const mm = e.target.closest && e.target.closest('[data-act="meter-match"]');
    if (mm) {
      const box = mm.closest(".meter-check"), want = mm.checked;
      mm.disabled = true;
      const { error } = await sb.rpc("set_meter_match", { p_booking: box.dataset.booking, p_match: want });
      mm.disabled = false;
      if (error) { mm.checked = !want; toast("Couldn't save: " + error.message); return; }
      toast(want ? "Saved: the meter matches the electricity bill." : "Tick taken off.");
      return;
    }
    const sel = e.target.closest && e.target.closest(".f-row .f-s");
    if (sel) {
      const row = sel.closest(".f-row"), more = row.querySelector(".f-more"), u = row.querySelector(".f-u");
      if (more) more.style.display = sel.value === "ok" ? "none" : "flex";
      // A 🔴 Fix item shouldn't keep the "Keep an eye on it" default; a 🟡 Watch item shouldn't say "Fix now".
      if (u && sel.value === "bad" && u.value === "watch") u.value = "soon";
      if (u && sel.value === "watch" && u.value !== "watch") u.value = "watch";
    }
  });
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
    if (a === "code-toggle") {
      act.disabled = true;
      const { error } = await sb.from("offer_codes").update({ active: act.dataset.on !== "1" }).eq("code", act.dataset.code);
      if (error) { toast("Couldn't change it: " + error.message); act.disabled = false; return; }
      toast(act.dataset.on === "1" ? "Code switched off." : "Code switched on."); renderAdminPricing(); return;
    }
    if (a === "pay-code") {
      const inp = document.getElementById("retry-code"), code = inp ? inp.value.toUpperCase().replace(/\s+/g, "") : "";
      if (!code) { toast("Type the code first."); inp && inp.focus(); return; }
      act.disabled = true; await pay({ retry_ref: act.dataset.ref, offer_code: code }, () => (act.disabled = false));
    }
    if (a === "rate-save" || a === "rate-del") {
      const row = act.closest("[data-pin]"), pin = row.dataset.pin;
      const res = a === "rate-del" ? await sb.from("area_rates").delete().eq("pincode", pin)
        : await sb.from("area_rates").update({ locality: row.querySelector('[name="locality"]').value.trim() || null, rate_per_sqft: Number(row.querySelector('[name="rate"]').value) }).eq("pincode", pin);
      if (res.error) { toast("Couldn't save: " + res.error.message); return; }
      toast(a === "rate-del" ? "Removed. That pin code now uses the citywide rate." : "Rate saved.");
      if (a === "rate-del") row.remove();
      return;
    }
    if (a === "proof-view") {
      e.preventDefault();
      const url = await signedUrl("ownership-docs", act.dataset.path);
      if (url) window.open(url, "_blank", "noopener"); else toast("Couldn't open the file.");
      return;
    }
    if (a === "copy-text") {
      try { await navigator.clipboard.writeText(act.dataset.text); toast("Copied."); } catch (err) { toast(act.dataset.text); }
      return;
    }
    if (a === "play-walk") { await playWalk(act); return; }
    if (a === "test-reset") {
      if (act.dataset.confirm !== "1") { act.dataset.confirm = "1"; act.textContent = "Yes, the old link stops working"; return; }
      act.disabled = true;
      const { data, error } = await sb.functions.invoke("video-access", { body: { action: "test_share", reset: true } });
      if (error || !data || !data.key) { act.disabled = false; toast("Couldn't change the test link."); return; }
      act.closest("#phone-tests").querySelector(".link-out").innerHTML = testShareBox(data.key);
      toast("New test link made. The old one no longer works.");
      return;
    }
    if (a === "test-del") {
      if (act.dataset.confirm !== "1") {
        act.dataset.confirm = "1"; act.textContent = "Yes, delete it for good";
        act.insertAdjacentHTML("beforebegin", `<p class="warn small test-del-warn" style="margin:8px 0 0">This deletes the video from Drive and its photos too. It can't be brought back.</p>`);
        return;
      }
      act.disabled = true; act.textContent = "Deleting…";
      const { data, error } = await sb.functions.invoke("video-access", { body: { action: "test_delete", test_id: act.dataset.id } });
      if (error || !data || !data.ok) {
        let msg = "Couldn't delete the video. Try again.";
        try { const j = error && error.context && await error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* keep the plain message */ }
        act.disabled = false; act.textContent = "Yes, delete it for good"; toast(msg); return;
      }
      const box = act.closest("#phone-tests"); act.closest(".test-row").remove();
      if (box && !box.querySelector(".test-row")) box.insertAdjacentHTML("beforeend", `<p class="muted small" style="margin:10px 0 0">No tests yet.</p>`);
      toast("Deleted, along with its video and photos.");
      return;
    }
    if (a && a.startsWith("setup-")) { await setupAction(act); return; }
    if (a === "insp-link") {
      if (act.dataset.confirm !== "1" && act.textContent.includes("new")) {
        act.dataset.confirm = "1"; act.textContent = "Yes, create a new link";
        act.insertAdjacentHTML("beforebegin", `<p class="muted small" style="margin:8px 0 0">A new link replaces the old one, which stops working at once. Then send the new link to the sakha on WhatsApp.</p>`);
        return;
      }
      act.disabled = true;
      const { data, error } = await sb.functions.invoke("video-access", { body: { action: "issue_link", inspector_id: act.dataset.id } });
      if (error || !data || !data.key) { toast("Couldn't make the link."); act.disabled = false; return; }
      const url = inspectPageUrl(data.key);
      const msg = `mamaBARI: your visits and video recording. Open this on your phone and keep it private: ${url}`;
      act.closest(".insp-link").querySelector(".link-out").innerHTML = `<label class="fld" style="margin-top:10px">Send this to ${esc(act.dataset.name)} only. It's shown once.
          <input readonly value="${esc(url)}" onfocus="this.select()"></label>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn btn-primary" href="${esc(waHref(act.dataset.wa, msg))}" target="_blank" rel="noopener noreferrer">Send on WhatsApp</a>
          <button class="btn btn-accent" type="button" data-act="copy-link">Copy</button></div>
        <p class="muted small" style="margin:8px 0 0">Anyone with this link sees this sakha's visits and addresses, so send it only to them. If it gets out, make a new one.</p>`;
      act.remove();
      return;
    }
    if (a === "door-unlock" || a === "door-admin") {
      if (a === "door-admin" && act.dataset.confirm !== "1") { act.dataset.confirm = "1"; act.textContent = "Yes, I've seen them at the door"; return; }
      act.disabled = true;
      const { error } = await sb.rpc(a === "door-unlock" ? "door_code_unlock" : "door_admin_verify", { p_booking: act.dataset.id });
      if (error) { act.disabled = false; toast(error.message); return; }
      toast(a === "door-unlock" ? "Unlocked. The sakha can type the code again." : "Checked in. The sakha can record now.");
      await renderAdminBooking(act.dataset.ref);
      return;
    }
    if (a === "meet-make") {
      const form = act.closest("form"), slot = document.getElementById("wa-visit"), bk = slot && slot._booking, id = act.dataset.id;
      act.disabled = true; act.textContent = "Making…";
      const m = await makeMeet(id);
      act.disabled = false;
      if (!m.url) { act.textContent = "Make a Meet link now"; toast(m.error); return; }
      form.querySelector('[name="live_link"]').value = m.url;
      act.textContent = "Make a new Meet link";
      toast("Meet link made and saved. It's on the owner's page and in the sakha's message.");
      if (bk) { bk.live_link = m.url; await waVisitCard(bk, slot._insp); }
      return;
    }
    if (a === "copy-wa") {
      const ta = act.closest(".card").querySelector("textarea");
      try { await navigator.clipboard.writeText(ta.value); toast("Copied."); } catch (err) { ta.select(); toast("Select the message and copy it."); }
      return;
    }
    if (a === "wa-make-link") {
      if (act.dataset.confirm !== "1") { act.dataset.confirm = "1"; act.textContent = "Yes, create a new link"; return; }
      act.disabled = true;
      const { data, error } = await sb.functions.invoke("video-access", { body: { action: "issue_link", inspector_id: act.dataset.id } });
      if (error || !data || !data.key) { toast("Couldn't make the link."); act.disabled = false; return; }
      const slot = document.getElementById("wa-visit");
      if (slot && slot._booking) await waVisitCard(slot._booking, slot._insp);
      toast("Link added to the message.");
      return;
    }
    if (a === "copy-link") {
      const inp = act.closest(".link-out").querySelector("input");
      try { await navigator.clipboard.writeText(inp.value); toast("Copied."); } catch (err) { inp.select(); toast("Select the link and copy it."); }
      return;
    }
    if (a === "add-finding") document.getElementById("findings").insertAdjacentHTML("beforeend", findingRow());
    if (a === "del-finding") act.closest(".f-row").remove();
    if (a === "add-dust") document.getElementById("dust-rows").insertAdjacentHTML("beforeend", dustRow());
    if (a === "del-dust") act.closest(".d-row").remove();
    if (a === "photo-jump") { await jumpTo(act); return; }
    if (a === "f-photo-off") {
      const row = act.closest(".f-row");
      row.dataset.p = (row.dataset.p || "").split(",").filter((x) => x && x !== act.dataset.id).join(",");
      refreshFindingThumbs(); return;
    }
    if (a === "photo-attach") {
      const fig = act.closest(".ph"); const open = fig.querySelector(".ph-pick");
      if (open) { open.remove(); return; }
      const rows = [...document.querySelectorAll("#findings .f-row")];
      fig.querySelector("figcaption").insertAdjacentHTML("beforeend", `<div class="ph-pick">${rows.map((r, i) => `<button class="linkish" type="button" data-act="photo-attach-to" data-id="${esc(act.dataset.id)}" data-row="${i}">${i + 1}. ${esc((r.querySelector(".f-t").value || "(no words yet)").slice(0, 60))}</button>`).join("")}
        <button class="linkish" type="button" data-act="photo-attach-to" data-id="${esc(act.dataset.id)}" data-row="new">+ New finding from this photo</button></div>`);
      return;
    }
    if (a === "photo-attach-to") {
      const id = act.dataset.id, p = photoMap[id] || {};
      let row;
      if (act.dataset.row === "new") {
        document.getElementById("findings").insertAdjacentHTML("beforeend", findingRow({ s: "watch", t: `${p.kind === "meter" ? "Meter reading" : p.room || "Other"}: ${p.note || ""}`.trim() }));
        row = [...document.querySelectorAll("#findings .f-row")].pop();
        row.querySelector(".f-more").style.display = "flex";
        row.querySelector(".f-t").focus();
      } else row = document.querySelectorAll("#findings .f-row")[Number(act.dataset.row)];
      if (!row) return;
      const ids = (row.dataset.p || "").split(",").filter(Boolean);
      if (!ids.includes(id)) ids.push(id);
      row.dataset.p = ids.join(",");
      act.closest(".ph-pick").remove(); refreshFindingThumbs();
      toast("Attached. Save or publish the report to keep it.");
      return;
    }
    if (a === "photo-del") {
      if (act.dataset.confirm !== "1") { act.dataset.confirm = "1"; act.textContent = "Yes, delete this photo"; return; }
      act.disabled = true;
      const { data, error } = await sb.functions.invoke("video-access", { body: { action: "photo_delete", photo_id: act.dataset.id } });
      if (error || !data || !data.ok) { act.disabled = false; toast("Couldn't delete the photo. Try again."); return; }
      delete photoMap[act.dataset.id];
      document.querySelectorAll("#findings .f-row").forEach((row) => { row.dataset.p = (row.dataset.p || "").split(",").filter((x) => x && x !== act.dataset.id).join(","); });
      const room = act.closest(".ph-room"); act.closest(".ph").remove();
      if (room && !room.querySelector(".ph")) room.remove();
      refreshFindingThumbs(); toast("Photo deleted."); return;
    }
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
    if (!user) { const was = !!me; me = null; cache = null; return was; }
    if (me && me.user.id === user.id) return false;
    let { data: profile } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    // First sign-in: remember the browser's time zone so visit times show in it.
    const tz = F.browserTz();
    if (profile && !profile.time_zone && tz) {
      const { data } = await sb.from("profiles").update({ time_zone: tz }).eq("id", user.id).select().single();
      if (data) profile = data;
    }
    me = { user, profile };
    cache = null;
    fillSidebar();
    return true;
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
      // Supabase also sends SIGNED_IN each time the tab comes back into view. Redraw only when
      // the person really changed, so a half-filled form isn't wiped by switching tabs.
      if (evt === "SIGNED_IN" || evt === "SIGNED_OUT") setTimeout(async () => { if (await setUser(session && session.user)) route(); }, 0);
    });
    route();
  })();
})();
