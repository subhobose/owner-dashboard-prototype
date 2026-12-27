// Shared by both dashboards (demo and live): the 8 steps of an inspection, shown before payment,
// and visit times in Kolkata time and in the owner's own time zone.
(function () {
  const STEPS = [
    { icon: "💳", who: "You", t: "Book and pay", d: "Pick a date and pay online. Your price is shown before you pay, with any offer you qualify for already taken off." },
    { icon: "📄", who: "You", t: "Show the place is yours", d: "Add the assessment number from your property tax bill and your deed number, and upload two photos from the deed, the tax bill, a recent electricity bill and your ID. We check them before anyone goes. Name who opens the door, or let us hold a spare key." },
    { icon: "🪪", who: "mamaBARI", t: "We set up the visit", d: "We assign you a police-verified sakha (property inspector). Your dashboard shows their photo, the time in your time zone and your visit code." },
    { icon: "📱", who: "You", t: "A short call at the door", d: "At the start of the visit, join a short Google Meet call from your dashboard. Check your sakha's face and ID card at your door. Then they leave the call and record on their own. Can't join? We check them in for you, and your report says so." },
    { icon: "🔓", who: "You", t: "Your code unlocks the camera", d: "Read your sakha your visit code on the call. Only you have it, and their recording unlocks only with it, so you know the video is your place." },
    { icon: "🎥", who: "Sakha", t: "Every room, one take", d: "One unbroken video through every room. The door is locked again on camera." },
    { icon: "👀", who: "mamaBARI", t: "We watch all of it", d: "We go through the whole video and write your summary: what's fine, what to watch, what to fix." },
    { icon: "✅", who: "You", t: "Your report", d: "Video and summary on your dashboard within 48 hours. Missed a room? Tell us within 7 days and we redo it free." },
  ];

  // The steps as a card. `done` (0 to 8) ticks the steps already finished; `open` starts it unfolded.
  function flowHtml(opts) {
    opts = opts || {};
    const done = opts.done || 0;
    return `<details class="card flow" ${opts.open === false ? "" : "open"}>
      <summary><span><b>How your inspection works</b><span class="muted small"> · 8 steps</span></span><span class="flow-toggle" aria-hidden="true"></span></summary>
      <ol class="flow-steps">${STEPS.map((s, i) => `
        <li class="${i < done ? "done" : i === done && opts.current ? "now" : ""}">
          <span class="flow-n" aria-hidden="true">${i < done ? "✓" : i + 1}</span>
          <div><div class="flow-t"><span aria-hidden="true">${s.icon}</span> ${s.t}</div>
          <div class="flow-who">${s.who}</div>
          <p>${s.d}</p></div>
        </li>`).join("")}</ol>
    </details>`;
  }

  // ---------- Times ----------
  const IST = "Asia/Kolkata";
  const SLOT_HOURS = { "9 am – 12 pm": [9, 12], "12 – 3 pm": [12, 15], "3 – 6 pm": [15, 18] };
  const pad = (n) => String(n).padStart(2, "0");
  const at = (date, h) => new Date(`${date}T${pad(h)}:00:00+05:30`);
  const day = (d, tz) => d.toLocaleDateString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short" });
  const clock = (d, tz) => d.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).replace(":00", "").toLowerCase();
  const place = (tz) => tz.split("/").pop().replace(/_/g, " ");
  const validTz = (tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch (e) { return false; } };
  function browserTz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (e) { return null; } }

  // One span of time, e.g. "Sat 14 Dec, 9 am – 12 pm", in a time zone.
  function span(start, end, tz) {
    const a = day(start, tz), b = end ? day(end, tz) : a;
    return a + ", " + clock(start, tz) + (end ? " – " + (b === a ? "" : b + ", ") + clock(end, tz) : "");
  }
  // When the visit is: { ist, local, tzName }. local is null when the owner's zone shows the same clock as Kolkata.
  // visit_at (an exact time) wins over the date and slot.
  function visitWhen(b, tz) {
    let start, end = null;
    if (b.visit_at) start = new Date(b.visit_at);
    else {
      const h = SLOT_HOURS[b.time_slot];
      if (!b.visit_date || !h) return { ist: [b.visit_date, b.time_slot].filter(Boolean).join(", ") + " IST", local: null };
      start = at(b.visit_date, h[0]); end = at(b.visit_date, h[1]);
    }
    const ist = span(start, end, IST) + " IST";
    tz = tz && validTz(tz) ? tz : null;
    const local = tz && span(start, end, tz) !== span(start, end, IST) ? span(start, end, tz) + " " + place(tz) + " time" : null;
    return { ist, local, exact: !!b.visit_at };
  }
  // For an admin's datetime-local box, which is read as Kolkata time.
  const istInputValue = (iso) => {
    if (!iso) return "";
    const d = new Date(new Date(iso).getTime() + 5.5 * 3600e3);
    return d.toISOString().slice(0, 16);
  };
  const fromIstInput = (v) => (v ? new Date(v + ":00+05:30").toISOString() : null);

  window.MB_FLOW = { STEPS, flowHtml, visitWhen, browserTz, validTz, istInputValue, fromIstInput };
})();
