// Sample data for the prototype. Nothing here is real.
// Preview videos: Mixkit (mixkit.co), free under the Mixkit Stock Video Free License.
const MIXKIT = (id) => `https://assets.mixkit.co/videos/${id}/${id}-360.mp4`;

window.SERVICES = [
  {
    id: "inspection",
    name: "Inspection video",
    emoji: "🎥",
    status: "available",
    price: 1499,
    offerNote: "₹1,499 for each of your first 5 inspections. Have a launch code? Enter it when you book and your first inspection is free.",
    priceNote: "From your 6th inspection, the price depends on your place's rooms, carpet area and pin code, and you see exactly how it's worked out before you pay. No inspection ever costs less than ₹1,499.",
    duration: "Video in 48 hours",
    short: "A local sakha (property inspector) walks through every room on video and sends you a short written summary.",
    video: MIXKIT(4029),
    caption: "Preview: a slow room-by-room walkthrough, like the one you'll receive.",
    description:
      "You can't drop by your place, so we go for you. A trained sakha (property inspector) visits at a time that suits you, records a steady walkthrough of every room, balcony and the building's common areas, and checks that the whole home works: lights, fans, sockets, AC, geyser, appliances, taps, drains, doors and locks.",
    includes: [
      "One unbroken video of every room in good light, as long as the check takes",
      "Close-ups of walls and ceilings for damp, seepage and cracks",
      "Every light, fan and socket switched on and tried",
      "AC, geyser, fridge, washing machine and other appliances switched on and checked",
      "Every tap, shower, toilet and drain run, and the flat's own pump tried",
      "MCB box looked at, and the electricity meter photographed with the reading",
      "Gas looked at only: regulator and knobs off, hose not cracked or out of date",
      "Doors, windows, grilles, mosquito nets and every key tried",
      "Signs of pests and birds, and a dust rating of 1 to 3 for each room",
      "One-page summary: what's fine, what needs watching, what needs fixing",
      "A private visit code you read to your sakha at the door: only it unlocks their camera",
      "A short call at the door to check your sakha (or we check them in for you)",
      "A free redo if a room was missed and you tell us within 7 days",
    ],
    notIncluded: "Repairs, cleaning or paying bills. We'll flag what needs doing and you decide.",
  },
  {
    id: "tenant",
    name: "Find a tenant",
    emoji: "🔑",
    status: "soon",
    video: MIXKIT(13126),
    caption: "Preview: handing over keys to a checked tenant.",
    short: "Listing, viewings, background checks and the rent agreement, handled locally.",
    description:
      "We photograph and list your place, show it to interested people, check their documents and references, and help you sign a registered rent agreement, all while you're abroad.",
    includes: ["Photos and listing", "Viewings on your behalf", "Tenant document and reference checks", "Rent agreement and police verification help"],
  },
  {
    id: "rent",
    name: "Rent collection",
    emoji: "💸",
    status: "soon",
    video: MIXKIT(5717),
    caption: "Preview: agreement signed, rent on schedule.",
    short: "Monthly rent tracked and chased, with a simple statement for you.",
    description:
      "We remind your tenant before rent is due, follow up when it's late, and send you a monthly statement you can keep for tax time.",
    includes: ["Due-date reminders to the tenant", "Follow-ups on late rent", "Monthly statement", "Yearly summary for tax filing"],
  },
  {
    id: "repairs",
    name: "Repairs and plumbing",
    emoji: "🔧",
    status: "soon",
    video: MIXKIT(47071),
    caption: "Preview: fixing the drip before it becomes a stain.",
    short: "Leaks, seepage, electrical and carpentry, done by vetted local workers.",
    description:
      "When an inspection flags a problem, we get quotes from vetted plumbers, electricians and carpenters, send them to you for approval, supervise the work and video the result.",
    includes: ["Quotes sent for your approval first", "Work supervised on site", "Before and after video"],
  },
  {
    id: "cleaning",
    name: "Deep cleaning",
    emoji: "🧽",
    status: "soon",
    video: MIXKIT(21380),
    caption: "Preview: a top-to-bottom clean of a closed-up home.",
    short: "A full clean before a visit, a new tenant or after months of dust.",
    description:
      "Kitchen, bathrooms, fans, windows and floors cleaned properly, with a short video of the finished place sent to you.",
    includes: ["Kitchen and bathroom deep clean", "Fans, windows and grilles", "Video of the finished place"],
  },
  {
    id: "handyman",
    name: "Odd jobs and fittings",
    emoji: "🪚",
    status: "soon",
    video: MIXKIT(44858),
    caption: "Preview: small fixes and fittings, done right.",
    short: "Curtain rods, shelves, locks and small carpentry.",
    description:
      "The small jobs that pile up when nobody lives there: new locks, fixing a door that sticks, putting up shelves or curtain rods.",
    includes: ["Lock changes", "Door and window fixes", "Shelves and fittings"],
  },
  {
    id: "handover",
    name: "Move-in / move-out check",
    emoji: "📦",
    status: "soon",
    video: MIXKIT(37049),
    caption: "Preview: a recorded handover when tenants change.",
    short: "A recorded condition check whenever a tenant moves in or out.",
    description:
      "A dated video and checklist of your place's condition at handover, so deposit conversations are simple and fair.",
    includes: ["Dated condition video", "Meter readings", "Keys and fittings checklist"],
  },
];

window.OWNER = {
  name: "Sample Owner",   // a made-up demo owner, not a real customer
  initials: "SO",
  location: "Lives in New Jersey, USA",
  flat: {
    label: "Flat 4B, Sample Residency",
    area: "Salt Lake, Kolkata (sample address)",
    type: "2 BHK · 1,050 sq ft · 3rd floor",
    occupancy: "Locked, unoccupied",
    keyHolder: "Building caretaker",
  },
  health: [
    { item: "Walls and ceilings", state: "watch", note: "Damp patch, bedroom 2" },
    { item: "Plumbing", state: "ok", note: "No leaks" },
    { item: "Electrical", state: "ok", note: "Meter 18,402 kWh" },
    { item: "Doors and locks", state: "ok", note: "Secure" },
    { item: "Windows and balcony", state: "bad", note: "Cracked pane, kitchen" },
  ],
  inspections: [
    {
      id: "INS-2026-09",
      date: "14 Sep 2026",
      inspector: "R. Das",
      status: "Delivered",
      video: MIXKIT(4029),
      headline: "Mostly fine. One damp patch to watch, one cracked pane to fix.",
      findings: [
        { s: "watch", t: "Bedroom 2: damp patch on the north wall, about 30 cm, larger than in June." },
        { s: "bad", t: "Kitchen: lower window pane cracked; no water getting in yet." },
        { s: "ok", t: "All taps and the flush run clean, no leaks under sinks." },
        { s: "ok", t: "Main door and grille locks fine. Meter reading 18,402 kWh." },
      ],
      dust: [{ room: "Living room", level: 2 }, { room: "Bedroom 1", level: 1 }, { room: "Bedroom 2", level: 2 }, { room: "Kitchen", level: 3 }],
    },
    {
      id: "INS-2026-06",
      date: "02 Jun 2026",
      inspector: "R. Das",
      status: "Delivered",
      video: MIXKIT(3112),
      headline: "All good after the monsoon started. Small damp spot noted.",
      findings: [
        { s: "watch", t: "Bedroom 2: small damp spot near the ceiling corner." },
        { s: "ok", t: "Plumbing, electrics and locks all fine." },
      ],
    },
    {
      id: "INS-2026-02",
      date: "21 Feb 2026",
      inspector: "S. Mondal",
      status: "Delivered",
      video: MIXKIT(4488),
      headline: "Flat in good shape. Dust build-up, no damage.",
      findings: [
        { s: "ok", t: "No damp, leaks or electrical faults found." },
        { s: "watch", t: "Heavy dust; a clean is worth doing before any visit." },
      ],
    },
  ],
};

window.inr = (n) => "₹" + n.toLocaleString("en-IN");
