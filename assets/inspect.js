// The inspector's phone page. No app to install and no sign-in: the office sends each inspector a
// private link (inspect.html#k=...). The page lists their visits. At the door the inspector joins
// the call, the owner checks them and reads out the visit code, and the right code unlocks Record. It
// records the walkthrough in one take with the phone's location and time, keeps the video on the
// phone while it uploads, and resumes the upload after a dropped connection or a closed tab.
// inspect.html#demo shows the same page with a sample visit and uploads nothing.
(() => {
  "use strict";
  const CFG = window.MB_CONFIG || {};
  const API = (CFG.supabaseUrl || "").replace(/\/+$/, "") + "/functions/v1/inspector-api";
  // The owner's "Look closely at" picks, in Bengali for the sakha.
  const BN_FOCUS = {
    "Damp or seepage": "স্যাঁতসেঁতে ভাব বা জল চুঁইয়ে পড়া", "Taps and drains": "কল আর ড্রেন", "Electricals and meter": "ইলেকট্রিক আর মিটার",
    "AC": "এসি", "Geyser": "গিজার", "Appliances": "ফ্রিজ, ওয়াশিং মেশিন আর অন্য যন্ত্রপাতি", "Water pump and tank": "জলের পাম্প আর ট্যাঙ্ক",
    "Gas, look only": "গ্যাস (শুধু দেখবেন)", "Doors and locks": "দরজা আর তালা", "Windows and balcony": "জানলা আর বারান্দা",
    "Pests and birds": "ইঁদুর, আরশোলা আর পাখি", "Dust and cleanliness": "ধুলো আর পরিষ্কার-পরিচ্ছন্নতা", "General cleanliness": "সাধারণ পরিষ্কার-পরিচ্ছন্নতা",
  };
  const MAX_MIN = 60;                 // stops by itself after this many minutes (a full check of a 3-bedroom flat; about 1.8 GB)
  const VIDEO_BPS = 4_000_000;        // about 30 MB a minute at 1080p: clear, and quick to upload
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- Words, in Bengali and English ----------
  const T = {
    bn: {
      lang: "English", hi: "নমস্কার", role: "mamaBARI সখা (প্রপার্টি ইন্সপেক্টর)", visits: "আপনার ভিজিট", none: "এখন কোনো ভিজিট নেই।", today: "আজ", tomorrow: "কাল",
      open: "খুলুন", back: "← ফিরে যান", code: "মালিকের দেওয়া কোড", codeHelp: "কলে মালিক যে ৮টা সংখ্যা বলবেন, সেটা লিখুন।", check: "কোড মেলান",
      wrongCode: (n) => `কোডটা মেলেনি। আর ${n} বার চেষ্টা করতে পারবেন।`, codeDigits: "কোডে ৮টা সংখ্যা থাকে।",
      locked: "অনেকবার ভুল কোড হয়েছে, তাই এই ভিজিটের রেকর্ডিং বন্ধ। অফিসকে জানানো হয়েছে, ওঁদের ফোন করুন।",
      verified: "দরজায় যাচাই হয়ে গেছে ✓", needCode: "কোড মেলালে রেকর্ডিং চালু হবে", demoCode: "নমুনা কোড: 4821 7730",
      keyHolder: "চাবি যাঁর কাছে", call: "ফোন করুন", callKey: (n) => `${n || "চাবি যাঁর কাছে তাঁকে"} ফোন করুন`, joinMeeting: "মিটিংয়ে যোগ দিন", helpCall: "সাহায্যের জন্য ফোন করুন",
      noMeet: "এই ভিজিটের মিটিং লিঙ্ক এখনও আসেনি। সাহায্যের জন্য ফোন করুন, অফিস ব্যবস্থা করে দেবে।", noHelp: "অফিস এখনও সাহায্যের নম্বর দেয়নি।", map: "ম্যাপ খুলুন", floor: "তলা", ground: "একতলা",
      rooms: (b, bath) => `${b} বেডরুম · ${bath} বাথরুম`, ownerNote: "মালিকের কথা", focus: "বিশেষ করে দেখবেন",
      show: "যা যা দেখাতে হবে", callHint: "দরজায় পৌঁছে কলে ঢুকুন। মালিককে আপনার মুখ আর আইডি কার্ড দেখান। মালিক ভিজিট কোডটা বলবেন: নিচে লিখলে রেকর্ডিং চালু হবে।", callStep: "দরজায় কলে ঢুকে মালিককে মুখ আর আইডি দেখান, আর জিজ্ঞেস করুন মেইন সুইচ অন করবেন কি না",
      codeStep: "মালিকের বলা কোড লিখে রেকর্ডিং চালু করুন",
      steps: ["দিনের আলোয় ভিজিট করুন। কোনো সুইচে হাত দেওয়ার আগে গ্যাসের গন্ধ আছে কি না দেখুন। মালিক দরজার কলে হ্যাঁ বললে তবেই মেইন সুইচ অন করুন", "বাইরে থেকে সদর দরজা আর তালা দেখান, তারপর ভেতরে ঢুকুন। গিজার অন করুন", "একটা একটা ঘর: সিলিং আর কোণ, দেওয়াল, মেঝে, জানলা আর দরজা। প্রতিটায় ৩ সেকেন্ড ফোন স্থির রাখুন", "একটা একটা করে সব লাইট আর ফ্যান চালান, ফ্যান পুরো জোরে। প্রতিটা প্লাগ পয়েন্টে নিজের চার্জার লাগান। এমসিবি বক্স শুধু দেখবেন: সব সুইচ ওপরে থাকা উচিত", "এসি: রিমোট দিয়ে কুল মোডে চালান, ২ মিনিটে ঠান্ডা হাওয়া আসা উচিত, তারপর বন্ধ করুন। ফ্রিজ, ওয়াশিং মেশিন, টিভি, মাইক্রোওয়েভ, চিমনি, ইনভার্টার: চালিয়ে দেখে বন্ধ করুন। ফ্রিজ যেমন ছিল তেমনই রাখুন", "প্রতিটা কল, শাওয়ার আর হ্যান্ড শাওয়ার খুলুন, তারপর শক্ত করে বন্ধ করুন। প্রতিটা কমোডে ফ্লাশ করুন। প্রতিটা সিঙ্ক আর মেঝের ড্রেনে জল ঢালুন। ফ্ল্যাটের নিজের পাম্প এক মিনিট চালান, বিল্ডিংয়ের পাম্পে হাত দেবেন না", "গ্যাস শুধু দেখবেন: রেগুলেটর বা মেইন ভালভ বন্ধ, উনুনের সব নব বন্ধ, রাবারের পাইপ ফাটা নয় আর তারিখ পেরোয়নি, গন্ধ নেই। গ্যাস কখনও খুলবেন না, উনুন জ্বালাবেন না", "প্রতিটা দরজা আর জানলা খুলে, বন্ধ করে, তালা দিয়ে দেখুন। গ্রিল, মশারির জাল আর প্রতিটা চাবি দেখুন", "ইঁদুরের নাদি, আরশোলা, পাখির বাসা আর বিষ্ঠা খুঁজুন: রান্নাঘরের তাক, ঘরের কোণ, বারান্দা", "প্রতিটা ঘরে ধুলো: আঙুল দিয়ে একটা তাক মুছে বলুন, যেমন “শোবার ঘর: একটু ধুলো”। রেকর্ডিংয়ের পরে ১, ২ বা ৩ বেছে দেবেন", "ইলেকট্রিক মিটারের কাছে ছবি চাপুন, তারপর মিটার: রিডিং আর মিটার বা তার বাক্সে লেখা কনজিউমার নম্বর, এত কাছ থেকে যাতে পড়া যায়", "বেরোনোর আগে: গরম জলের কলে জল গরম আসা উচিত, তারপর গিজার অফ করুন। যা চালিয়েছেন সব বন্ধ করুন, সব কল বন্ধ করুন, মেইন সুইচ মালিক যেমন বলেছেন তেমন রাখুন, আর তালা দেওয়া দেখান"],
      tips: "ফোনটা আড়াআড়ি, বুকের উচ্চতায় ধরে ধীরে হাঁটুন। বাড়ির ভেতরেই থাকুন। একবারেই পুরোটা রেকর্ড করুন, মাঝে থামাবেন না।",
      start: "রেকর্ডিং শুরু করুন", again: "আবার রেকর্ড করুন", stop: "থামান",
      sure: "রেকর্ডিং শেষ করবেন?", sureSub: "সব ঘর দেখানো হয়েছে তো? থামালে এই ভিডিও শেষ।", yesStop: "হ্যাঁ, শেষ", noGo: "না, চালিয়ে যান", redo: "মুছে আবার রেকর্ড করুন", redoSure: "এই রেকর্ডিং মুছে দেবেন?", redoSub: "ভিডিও আর তার ছবি এই ফোন থেকে মুছে যাবে, অফিসে যাবে না। আপনি দরজায় যাচাই করা অবস্থাতেই থাকবেন, তাই সদর দরজা থেকে আবার শুরু করতে পারবেন। অফিস দেখতে পাবে যে একটা রেকর্ডিং মোছা হয়েছে।", redoYes: "হ্যাঁ, মুছে দিন", redoNo: "না, ফিরে যান", redoDone: "রেকর্ডিং মুছে দেওয়া হয়েছে", redoDoneSub: "আপনি এখনও যাচাই করা অবস্থায় আছেন। সদর দরজা থেকে আবার শুরু করতে রেকর্ডিং শুরু করুন চাপুন।",
      saved: "ভিডিও ফোনে সেভ হয়েছে", savedSub: "এবার এটা অফিসে যাবে। পাতাটা খোলা রাখুন।", ok: "ঠিক আছে",
      minutes: "মিনিট", autoStop: `${MAX_MIN} মিনিট হয়ে গেছে, তাই রেকর্ডিং থেমে গেছে।`,
      hintCode: "সদর দরজা থেকে শুরু করুন", hintWalk: "ধীরে হাঁটুন, প্রতিটা দেওয়ালে ৩ সেকেন্ড থামুন",
      uploads: "ভিডিও পাঠানো", uploading: "পাঠানো হচ্ছে…", uploaded: "অফিসে পৌঁছে গেছে ✓", waitingWifi: "ওয়াই-ফাই পেলে পাঠাবে",
      sendNow: "মোবাইল ডেটায় এখনই পাঠান", offline: "ইন্টারনেট নেই। নেট এলে নিজে থেকেই পাঠাবে।", retry: "আবার চেষ্টা করুন",
      notSetUp: "অফিস এখনও ভিডিও পাঠানোর ব্যবস্থা চালু করেনি। ভিডিও এই ফোনেই নিরাপদে আছে।",
      failed: "পাঠানো যায়নি। একটু পরে নিজে থেকে আবার চেষ্টা করবে।", rejected: "অফিস এই ভিডিওটা নিচ্ছে না। অফিসে জানান, ভিডিও এই ফোনেই আছে।", keepOpen: "পাঠানো শেষ না হওয়া পর্যন্ত পাতাটা বন্ধ করবেন না।",
      uploadedCard: "ভিডিও অফিসে পৌঁছে গেছে ✓", onPhone: "ভিডিও ফোনে আছে, পাঠানো বাকি",
      noLink: "আপনার লিঙ্ক নেই", noLinkSub: "অফিস থেকে আপনার নিজের লিঙ্ক চেয়ে নিন। অফিসের পাঠানো লিঙ্কটা খুললেই এই পাতা খুলবে।",
      badLink: "লিঙ্কটা আর কাজ করছে না", badLinkSub: "অফিসে নতুন লিঙ্ক চান।", demo: "নমুনা দেখুন",
      noCamera: "ক্যামেরা চালু হয়নি। ফোনের সেটিংসে এই ব্রাউজারকে ক্যামেরা আর মাইক্রোফোন ব্যবহার করতে দিন, তারপর আবার চেষ্টা করুন।",
      noRecorder: "এই ব্রাউজারে ভিডিও রেকর্ড হয় না। Chrome (অ্যান্ড্রয়েড) বা Safari (আইফোন) দিয়ে লিঙ্কটা খুলুন।",
      noLocation: "লোকেশন পাওয়া যায়নি। ফোনের লোকেশন চালু করুন। ভিডিও তবুও রেকর্ড হবে।",
      lowSpace: "ফোনে জায়গা কম। কিছু ছবি বা ভিডিও মুছে নিন, নইলে রেকর্ডিং মাঝপথে থেমে যেতে পারে।",
      tg: "টেলিগ্রামে ভিজিটের খবর পান", tgSub: "নতুন ভিজিট বা সময় বদলালে টেলিগ্রামে মেসেজ আসবে। টেলিগ্রাম খুললে Start চাপুন।", tgOn: "টেলিগ্রামে ভিজিটের খবর পাবেন ✓", tgDemo: "নমুনা পাতায় টেলিগ্রাম খোলে না।",
      demoBar: "নমুনা পাতা। ভিডিও কোথাও পাঠানো হবে না।", loading: "খোলা হচ্ছে…", serverDown: "অফিসের সার্ভারের সঙ্গে এখন যোগাযোগ করা গেল না। কয়েক মিনিট পরে আবার চেষ্টা করুন, বারবার হলে অফিসকে জানান।", serverErr: "অফিসের সার্ভারে সমস্যা হয়েছে, তাই ভিজিটের তালিকা আনা গেল না। কয়েক মিনিট পরে আবার চেষ্টা করুন, বারবার হলে অফিসকে জানান।", couldntLoad: "ভিজিটের তালিকা আনা যায়নি। আগের তালিকা দেখানো হচ্ছে।",
    },
    en: {
      lang: "বাংলা", hi: "Hello", role: "mamaBARI sakha (property inspector)", visits: "Your visits", none: "No visits right now.", today: "Today", tomorrow: "Tomorrow",
      open: "Open", back: "← Back", code: "Code from the owner", codeHelp: "Type the 8 digits the owner reads out on the call.", check: "Check code",
      wrongCode: (n) => `That's not the code. ${n} ${n === 1 ? "try" : "tries"} left.`, codeDigits: "The code has 8 digits.",
      locked: "Too many wrong codes, so recording is locked for this visit. The office has been told: call them.",
      verified: "Checked in at the door ✓", needCode: "Recording unlocks with the code", demoCode: "Sample code: 4821 7730",
      keyHolder: "Who has the key", call: "Call", callKey: (n) => `Call ${n || "the key holder"}`, joinMeeting: "Join meeting", helpCall: "Call for help",
      noMeet: "No meeting link for this visit yet. Call for help and the office will set one up.", noHelp: "The office hasn't added a help number yet.", map: "Open map", floor: "floor", ground: "Ground floor",
      rooms: (b, bath) => `${b} bedroom · ${bath} bathroom`, ownerNote: "Owner's note", focus: "Look closely at",
      show: "What to show", callHint: "At the door, join the call. Show the owner your face and your ID card. They read you the visit code: type it below to unlock recording.", callStep: "At the door, join the call: show the owner your face and ID, and ask if you may switch the main on",
      codeStep: "Type the code the owner reads out to unlock recording",
      steps: ["Visit in daylight. Before you touch any switch, smell for gas. Switch the main on only if the owner said yes on the call at the door", "Show the front door and its lock from outside, then go in. Switch the geyser on", "Room by room: ceiling and corners, walls, floor, windows and doors. Hold still 3 seconds on each", "Switch on every light and fan, one by one, fans at full speed. Plug your own charger into every socket. MCB box: look only, every switch should be up", "AC: on with the remote in cool mode, cold air within 2 minutes, then off. Fridge, washing machine, TV, microwave, chimney, inverter: on, check, off. Leave the fridge as you found it", "Open every tap, shower and health faucet, then close it tight. Flush every toilet. Pour water into every sink and floor drain. Run the flat's own pump for a minute, never the building's", "Gas, look only: regulator or main valve off, every knob off, the hose not cracked and its date not passed, no smell. Never turn the gas on or light the stove", "Open, shut and lock every door and window. Try the grills, mosquito nets and every key", "Look for rat droppings, cockroaches, bird nests and droppings: kitchen cupboards, corners, the balcony", "Dust in each room: wipe a shelf with one finger and say it, like “Bedroom: some dust”. You mark it 1, 2 or 3 after recording", "At the electric meter, tap Photo, then Meter: get the meter reading and the consumer number on the meter or its box, close enough to read", "Before you leave: the hot tap should run warm, then switch the geyser off. Switch off what you switched on, close every tap, leave the main as the owner said, and show the door being locked"],
      tips: "Hold the phone sideways at chest height and walk slowly. Stay inside the home. Record everything in one go, without stopping.",
      start: "Start recording", again: "Record again", stop: "Stop",
      sure: "Finish recording?", sureSub: "Have you shown every room? Stopping ends this video.", yesStop: "Yes, finish", noGo: "No, keep going", redo: "Delete and record again", redoSure: "Delete this recording?", redoSub: "The video and its photos are deleted from this phone and never sent. You stay checked in, so you can start again from the front door. The office sees that a recording was deleted.", redoYes: "Yes, delete it", redoNo: "No, go back", redoDone: "Recording deleted", redoDoneSub: "You're still checked in. Press Start recording to begin again from the front door.",
      saved: "Video saved on the phone", savedSub: "Now it goes to the office. Keep this page open.", ok: "OK",
      minutes: "min", autoStop: `It reached ${MAX_MIN} minutes, so recording stopped.`,
      hintCode: "Start at the front door", hintWalk: "Walk slowly, stop 3 seconds on each wall",
      uploads: "Sending videos", uploading: "Sending…", uploaded: "Reached the office ✓", waitingWifi: "Will send on Wi-Fi",
      sendNow: "Send now on mobile data", offline: "No internet. It will send by itself when the net is back.", retry: "Try again",
      notSetUp: "The office hasn't turned on video sending yet. The video is safe on this phone.",
      failed: "Couldn't send. It will try again by itself shortly.", rejected: "The office isn't taking this video. Tell the office; the video is still on this phone.", keepOpen: "Don't close this page until sending is done.",
      uploadedCard: "Video reached the office ✓", onPhone: "Video on the phone, not sent yet",
      noLink: "You don't have your link", noLinkSub: "Ask the office for your own link. Opening the link they send you opens this page.",
      badLink: "This link doesn't work any more", badLinkSub: "Ask the office for a new link.", demo: "See a sample",
      noCamera: "The camera didn't start. In the phone's settings, let this browser use the camera and microphone, then try again.",
      noRecorder: "This browser can't record video. Open the link in Chrome (Android) or Safari (iPhone).",
      noLocation: "Couldn't get the location. Turn on the phone's location. The video will still record.",
      lowSpace: "The phone is low on space. Delete some photos or videos, or recording may stop halfway.",
      tg: "Get visit alerts on Telegram", tgSub: "You'll get a message when a visit is set or its time changes. When Telegram opens, press Start.", tgOn: "Visit alerts on Telegram are on ✓", tgDemo: "The sample page doesn't open Telegram.",
      demoBar: "Sample page. No video is sent anywhere.", loading: "Opening…", serverDown: "Couldn't reach the office server just now. Try again in a few minutes, and tell the office if it keeps happening.", serverErr: "Something went wrong on the office server, so your visits couldn't load. Try again in a few minutes, and tell the office if it keeps happening.", couldntLoad: "Couldn't fetch the visit list. Showing the last one.",
    },
  };
  const ordinal = (n) => { const v = n % 100; return n + (v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"); };
  let lang = "en";                     // opens in English every time; the button switches to Bengali
  const t = (k) => T[lang][k];

  // ---------- The key from the link ----------
  const DEMO = /(^|[#&])demo\b/.test(location.hash) || CFG.mode === "demo";
  const m = location.hash.match(/[#&]k=([\w-]{30,100})/);
  if (m) { localStorage.setItem("mb-insp-key", m[1]); history.replaceState(null, "", location.pathname + location.search); }
  // A new link opened while this page is already open only changes the #part, which doesn't
  // reload the page: take the new key and start again.
  window.addEventListener("hashchange", () => {
    const n = location.hash.match(/[#&]k=([\w-]{30,100})/);
    if (n) { localStorage.setItem("mb-insp-key", n[1]); history.replaceState(null, "", location.pathname + location.search); location.reload(); }
  });
  const KEY = localStorage.getItem("mb-insp-key");

  // ---------- A small IndexedDB store: recordings, and their pieces ----------
  let dbp;
  const idb = () => dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open("mamabari-inspect", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("recs", { keyPath: "id" }); r.result.createObjectStore("chunks"); };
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
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const putRec = (rec) => tx("recs", "readwrite", (s) => { s.put(rec); });
  const allRecs = () => tx("recs", "readonly", async (s, set) => set(await req(s.getAll())));
  const putChunk = (id, seq, blob) => tx("chunks", "readwrite", (s) => { s.put(blob, `${id}:${String(seq).padStart(6, "0")}`); });
  const chunksOf = (id) => tx("chunks", "readonly", async (s, set) =>
    set(await req(s.getAll(IDBKeyRange.bound(`${id}:`, `${id}:￿`)))));
  const dropRec = (id) => tx("recs", "readwrite", (s) => { s.delete(id); });
  const dropChunks = (id) => tx("chunks", "readwrite", (s) => { s.delete(IDBKeyRange.bound(`${id}:`, `${id}:￿`)); });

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

  // ---------- Talking to the office ----------
  async function api(action, extra = {}) {
    if (DEMO) return demoApi(action, extra);
    const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: KEY, action, ...extra }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || String(r.status)); e.code = data.error; e.status = r.status; e.data = data; throw e; }
    return data;
  }
  function demoApi(action, extra) {
    const d = new Date(Date.now() + 5.5 * 3600e3);
    if (action === "me") return {
      inspector: { name: "Rakesh Das", photo: null }, storage_ready: true, part_size: 8 * 1024 * 1024, telegram: { ready: false, linked: false },
      visits: [{
        id: "00000000-0000-4000-8000-000000000001", ref: "MB-DEMO1", status: "scheduled", visit_date: d.toISOString().slice(0, 10),
        time_slot: "12 – 3 pm", visit_at: null, live_link: "https://meet.google.com/abc-defg-hij", door_verified_at: null, door_code_tries: 0, door_code_locked_at: null, key_holder_kind: "Neighbour", key_contact_name: "Bikash", key_contact_phone: "+91 98300 00000",
        notes: "Please check the damp patch in bedroom 2.", focus: ["Damp or seepage"],
        properties: { label: "Flat 2C", kind: "flat", flat_no: "Flat 2C", building: "Sample Apartments", address: "12 Sample Road", locality: "Dum Dum", pincode: "700028", floor_no: 3, bedrooms: 2, bathrooms: 2 }, videos: [],
      }],
    };
    if (action === "verify") {
      if (extra.code === "48217730") return { ok: true, verified_at: new Date().toISOString() };
      const e = new Error("WRONG_CODE"); e.code = "WRONG_CODE"; e.status = 400; e.data = { tries_left: 4 }; throw e;
    }
    if (action === "start") return { video_id: "demo-" + Date.now(), part_size: 8 * 1024 * 1024 };
    return { ok: true, urls: {} };
  }

  // ---------- State ----------
  let me = null, visits = [], storageReady = true, loadNote = "", tg = null;
  let helpPhone = "";   // the office's number for Call for help, set on Admin → Setup and messages
  async function loadHelpPhone() {
    if (DEMO || !CFG.supabaseUrl || !CFG.supabaseAnonKey) return;
    try {
      const r = await fetch(CFG.supabaseUrl.replace(/\/+$/, "") + "/rest/v1/pricing_settings?select=help_phone&id=eq.1", { headers: { apikey: CFG.supabaseAnonKey } });
      const rows = r.ok ? await r.json() : [];
      helpPhone = String((rows[0] && rows[0].help_phone) || "").replace(/[^\d+]/g, "");
    } catch { /* keep the last one */ }
  }
  const progress = {};                 // rec id → { sent, total, state }
  let mobileOK = false;                // the inspector chose to send on mobile data
  const cellular = () => navigator.connection?.type === "cellular" || navigator.connection?.saveData === true;

  // ---------- Pages ----------
  const view = $("#view");
  const say = (html) => { view.innerHTML = html; window.scrollTo(0, 0); };
  const fmtDay = (v) => {
    const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    const tmr = new Date(Date.now() + 29.5 * 3600e3).toISOString().slice(0, 10);
    const day = v.visit_date === today ? t("today") : v.visit_date === tmr ? t("tomorrow")
      : new Date(v.visit_date + "T12:00:00Z").toLocaleDateString(lang === "bn" ? "bn-IN" : "en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    const time = v.visit_at ? new Date(v.visit_at).toLocaleTimeString(lang === "bn" ? "bn-IN" : "en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : v.time_slot;
    return { day, time, isToday: v.visit_date === today };
  };
  const placeLine = (p) => [p?.label, p?.locality].filter(Boolean).join(", ");

  async function home() {
    if (!KEY && !DEMO) {
      return say(`<h1>${t("noLink")}</h1><p>${t("noLinkSub")}</p><a class="btn ghost" href="#demo" id="go-demo"><span class="ico">👀</span>${t("demo")}</a>`);
    }
    if (!me) say(`<p class="muted">${t("loading")}</p>`);
    try {
      const [d] = await Promise.all([api("me"), loadHelpPhone()]);
      me = d.inspector; visits = d.visits || []; storageReady = d.storage_ready !== false; tg = d.telegram || null; loadNote = "";
      if (!DEMO) localStorage.setItem("mb-insp-cache", JSON.stringify({ me, visits, storageReady, helpPhone }));
    } catch (e) {
      if (e.status === 401) return say(`<h1>${t("badLink")}</h1><p>${t("badLinkSub")}</p>`);
      const c = JSON.parse(localStorage.getItem("mb-insp-cache") || "null");
      if (c) { ({ me, visits, storageReady } = c); helpPhone = c.helpPhone || ""; loadNote = t("couldntLoad"); }
      else return say(`<p class="warn">${!navigator.onLine ? t("offline") : e.status ? t("serverErr") : t("serverDown")}</p><button class="btn" data-act="home">${t("retry")}</button>`);
    }
    renderHome();
  }

  async function renderHome() {
    const recs = await allRecs();
    const initials = (me?.name || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
    const list = visits.map((v) => {
      const f = fmtDay(v);
      const sent = (v.videos || []).some((x) => x.status === "ready");
      const local = recs.some((r) => r.booking_id === v.id && r.status !== "done");
      return `<button class="card visit" data-visit="${esc(v.id)}">
        <div class="when">${f.isToday ? `<span class="pill today">${esc(f.day)}</span>` : esc(f.day)} · ${esc(f.time)}</div>
        <div class="where">🏠 ${esc(placeLine(v.properties))}</div>
        ${sent ? `<div style="margin-top:8px"><span class="pill ok">${t("uploadedCard")}</span></div>` : local ? `<div style="margin-top:8px"><span class="pill">${t("onPhone")}</span></div>` : ""}
        <div class="go"><span>${t("open")}</span><span style="font-size:1.6rem">→</span></div>
      </button>`;
    }).join("");
    say(`${DEMO ? `<p class="tip">${t("demoBar")}</p>` : ""}
      <div class="me">${me?.photo ? `<img src="${esc(me.photo)}" alt="">` : `<div class="face">${esc(initials)}</div>`}
        <div><div class="hi">${t("hi")},<br>${esc(me?.name || "")}</div><div class="small muted">${t("role")}</div></div></div>
      ${loadNote ? `<p class="warn">${loadNote}</p>` : ""}
      <div id="uploads"></div>
      ${tg?.ready && !tg.linked ? `<div class="card"><button class="btn ghost" data-act="telegram"><span class="ico">💬</span>${t("tg")}</button><p class="small muted" style="margin:8px 0 0">${t("tgSub")}</p></div>`
        : tg?.linked ? `<p class="small muted">${t("tgOn")}</p>` : ""}
      <h2>${t("visits")}</h2>
      ${list || `<p class="muted">${t("none")}</p>`}`);
    drawUploads();
  }

  function renderVisit(id) {
    const v = visits.find((x) => x.id === id);
    if (!v) return home();
    const p = v.properties || {};
    const f = fmtDay(v);
    const sent = (v.videos || []).some((x) => x.status === "ready");
    const where = fullAddress(p);
    const floor = p.kind === "flat" && p.floor_no != null ? (p.floor_no === 0 ? t("ground") : `${lang === "en" ? ordinal(p.floor_no) : p.floor_no} ${t("floor")}`) : "";
    const phone = (v.key_contact_phone || "").replace(/[^\d+]/g, "");
    const STEP_ICONS = ["☀️", "🚪", "🏠", "💡", "❄️", "🚿", "🔥", "🪟", "🐀", "🧹", "⚡", "🔒"];
    const icons = v.live_link ? ["📹", "🔢", ...STEP_ICONS] : ["🔢", ...STEP_ICONS];
    const ok = !!v.door_verified_at, locked = !ok && !!v.door_code_locked_at;
    const checkedAt = ok ? new Date(v.door_verified_at).toLocaleTimeString(lang === "bn" ? "bn-IN" : "en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "";
    const door = ok ? `<div class="code ok"><div class="lbl">${t("verified")}</div><div class="say">${esc(checkedAt)}</div></div>`
      : locked ? `<p class="warn">🔒 ${t("locked")}</p>`
      : `<form class="code" id="code-form" data-id="${esc(v.id)}" novalidate><label class="lbl" for="door-code">${t("code")}</label>
          <input id="door-code" inputmode="numeric" autocomplete="one-time-code" maxlength="9" placeholder="0000 0000" aria-describedby="code-help">
          <div class="say" id="code-help">${t("codeHelp")}${DEMO ? " " + t("demoCode") : ""}</div>
          <div id="code-msg" role="status"></div>
          <button class="btn small" type="submit" style="background:#0a0a0b;color:var(--yellow)">${t("check")}</button></form>`;
    say(`<button class="back" data-act="home">${t("back")}</button>
      <h1>${esc(f.day)} · ${esc(f.time)}</h1>
      <div class="card facts">
        <div><span class="k">🏠</span><span><b>${esc(p.label || "")}</b>${floor ? ` · ${esc(floor)}` : ""}<br>${esc(where)}</span></div>
        <div><span class="k">🛏️</span><span>${esc(T[lang].rooms(p.bedrooms ?? "?", p.bathrooms ?? "?"))}</span></div>
        ${v.key_contact_name || v.key_holder_kind || phone ? `<div><span class="k">🔑</span><span>${t("keyHolder")}: <b>${esc(v.key_contact_name || "")}</b> ${v.key_holder_kind ? `(${esc(v.key_holder_kind)})` : ""}${phone ? `<br><a class="key-call" href="tel:${esc(phone)}">📞 ${esc(T[lang].callKey(v.key_contact_name))}</a>` : ""}</span></div>` : ""}
        <div><span class="k">🗺️</span><span><a target="_blank" rel="noopener" href="${esc(mapQuery(p) ? mapUrl(p) : "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(placeLine(p)))}">${t("map")}</a></span></div>
      </div>
      <div class="row call-row">
        ${v.live_link ? `<a class="btn" id="join-meeting" href="${esc(v.live_link)}" target="_blank" rel="noopener noreferrer"><span class="ico">📹</span>${t("joinMeeting")}</a>`
          : `<button class="btn" id="join-meeting" type="button" disabled><span class="ico">📹</span>${t("joinMeeting")}</button>`}
        ${helpPhone ? `<a class="btn ghost" id="call-help" href="tel:${esc(helpPhone)}"><span class="ico">🆘</span>${t("helpCall")}</a>`
          : `<button class="btn ghost" id="call-help" type="button" disabled><span class="ico">🆘</span>${t("helpCall")}</button>`}
      </div>
      ${!v.live_link ? `<p class="tip">📹 ${t("noMeet")}</p>` : ok ? "" : `<p class="small" style="margin:-4px 0 12px">${t("callHint")}</p>`}
      ${helpPhone ? "" : `<p class="small" style="margin:-4px 0 12px">🆘 ${t("noHelp")}</p>`}
      ${door}
      ${v.notes ? `<div class="card"><b>${t("ownerNote")}:</b> ${esc(v.notes)}</div>` : ""}
      ${(v.focus || []).length ? `<div class="card"><b>${t("focus")}:</b> ${v.focus.map((f) => esc(lang === "bn" ? BN_FOCUS[f] || f : f)).join(", ")}</div>` : ""}
      <h2>${t("show")}</h2>
      <ol class="steps">${(v.live_link ? [t("callStep"), t("codeStep"), ...T[lang].steps] : [t("codeStep"), ...T[lang].steps]).map((s, i) => `<li><span class="pic">${icons[i]}</span>${esc(s)}</li>`).join("")}</ol>
      <p class="tip">📱 ${t("tips")}</p>
      ${sent ? `<p><span class="pill ok">${t("uploadedCard")}</span></p>` : ""}
      <div id="rec-warn"></div>
      <button class="btn ${sent ? "ghost" : "rec"}" data-record="${esc(v.id)}"${ok ? "" : " disabled"}><span class="ico">${ok ? "⏺" : "🔒"}</span>${ok ? (sent ? t("again") : t("start")) : t("needCode")}</button>`);
  }

  async function verify(form) {
    const id = form.dataset.id, v = visits.find((x) => x.id === id), msg = $("#code-msg");
    const code = $("#door-code").value.replace(/\D/g, "");
    if (code.length !== 8) { msg.innerHTML = `<p class="warn">${t("codeDigits")}</p>`; return; }
    const btn = $("button", form); btn.disabled = true;
    try {
      const d = await api("verify", { booking_id: id, code });
      v.door_verified_at = d.verified_at || new Date().toISOString();
      renderVisit(id);
    } catch (e) {
      btn.disabled = false;
      if (e.code === "WRONG_CODE") { $("#door-code").value = ""; msg.innerHTML = `<p class="warn">${esc(T[lang].wrongCode(e.data?.tries_left ?? 0))}</p>`; }
      else if (e.code === "LOCKED") { v.door_code_locked_at = new Date().toISOString(); renderVisit(id); }
      else if (e.code === "BAD_CODE") msg.innerHTML = `<p class="warn">${t("codeDigits")}</p>`;
      else msg.innerHTML = `<p class="warn">${!navigator.onLine ? t("offline") : e.status ? t("serverErr") : t("serverDown")}</p>`;
    }
  }

  // ---------- Recording ----------
  const pickMime = () => {
    if (!window.MediaRecorder) return null;
    const c = ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4;codecs=avc1", "video/mp4",
      "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
    return c.find((x) => MediaRecorder.isTypeSupported?.(x)) ?? "";
  };
  const where = () => new Promise((res) => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      () => res(null), { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  });

  async function record(bookingId) {
    const warn = $("#rec-warn");
    const mime = pickMime();
    if (mime === null || !navigator.mediaDevices?.getUserMedia) { warn.innerHTML = `<p class="warn">${t("noRecorder")}</p>`; return; }
    try {
      const est = await navigator.storage?.estimate?.();
      if (est && est.quota - est.usage < 2.5e9) warn.innerHTML = `<p class="warn">${t("lowSpace")}</p>`;
      await navigator.storage?.persist?.();
    } catch { /* not available */ }
    let stream;
    const startLoc = where();           // asks for location at the same time as the camera
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch { warn.innerHTML = `<p class="warn">${t("noCamera")}</p>`; return; }

    let rec;
    try { rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: VIDEO_BPS, audioBitsPerSecond: 96_000 }); }
    catch { rec = new MediaRecorder(stream); }
    const id = (crypto.randomUUID?.() ?? String(Date.now()) + Math.random().toString(16).slice(2));
    const v = visits.find((x) => x.id === bookingId);
    const item = { id, booking_id: bookingId, ref: v?.ref, place: placeLine(v?.properties), mime: (rec.mimeType || mime || "video/webm").split(";")[0],
      started_at: new Date().toISOString(), status: "recording", bytes: 0, seq: 0, parts: {}, demo: DEMO };
    await putRec(item);

    // Full-screen camera, with the room picker and the Photo and Meter buttons on top (walkcam.js)
    const ui = window.MBWalk.overlay({
      stream, lang: () => lang, mode: "visit", target: 0, hint: t("hintCode"), stopLabel: t("stop"),
      scope: photoTransport.scope, owner: bookingId, recKey: id,
      onStop: () => sheet(`<h1>${t("sure")}</h1><p>${t("sureSub")}</p>
        <button class="btn" data-act="close" style="background:var(--green)">${t("noGo")}</button>
        <button class="btn ghost" id="really">${t("yesStop")}</button>
        <button class="btn ghost" id="redo" style="color:#b3261e;border-color:#b3261e">🗑️ ${t("redo")}</button>`, () => {
        $("#really").onclick = () => { closeSheet(); finish(false); };
        // A botched recording: a second, plain question before anything is deleted.
        $("#redo").onclick = () => sheet(`<h1>${t("redoSure")}</h1><p>${t("redoSub")}</p>
          <button class="btn" data-act="close" style="background:var(--green)">${t("redoNo")}</button>
          <button class="btn ghost" id="redo-yes" style="color:#b3261e;border-color:#b3261e">${t("redoYes")}</button>`, () => $("#redo-yes").onclick = () => { closeSheet(); finish(false, true); });
      }),
      onPhoto: () => window.MBWalk.pump(photoTransport),
    });
    const cam = ui.el;

    let lock = null;
    const getLock = async () => { try { lock = await navigator.wakeLock?.request("screen"); } catch { /* fine */ } };
    getLock();
    const onVis = () => { if (document.visibilityState === "visible") getLock(); };
    document.addEventListener("visibilitychange", onVis);
    const onLeave = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", onLeave);

    let saving = Promise.resolve();
    rec.ondataavailable = (e) => {
      if (!e.data || !e.data.size) return;
      const seq = item.seq++; item.bytes += e.data.size;
      saving = saving.then(() => putChunk(id, seq, e.data)).then(() => putRec(item)).catch(() => {});
    };
    const t0 = Date.now();
    const tick = setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      ui.clock(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);
      if (s === 20) ui.hint("🚶 " + t("hintWalk"));
      if (s >= MAX_MIN * 60) finish(true);
    }, 500);
    // If the camera or the recorder stops by itself (a call comes in, the phone locks), keep what was recorded.
    rec.onerror = () => finish(false);
    stream.getVideoTracks()[0]?.addEventListener("ended", () => finish(false));
    rec.start(4000);
    item.start = await startLoc;

    let ending = false;
    async function finish(auto, discard = false) {
      if (ending) return; ending = true;
      clearInterval(tick);
      const endLoc = where();
      await new Promise((res) => { rec.onstop = res; try { rec.stop(); } catch { res(); } });
      stream.getTracks().forEach((x) => x.stop());
      await saving;
      if (discard) {
        // Deleted to record again: nothing of it is sent. The office gets a note of it, and the
        // sakha stays checked in at the door.
        const duration = Math.round((Date.now() - t0) / 1000);
        await dropChunks(id); await dropRec(id); await ui.settle?.();
        const photos = await window.MBWalk.discard(id, photoTransport);
        document.removeEventListener("visibilitychange", onVis);
        window.removeEventListener("beforeunload", onLeave);
        try { await lock?.release(); } catch { /* fine */ }
        ui.close(); closeSheet();
        if (!DEMO) api("discarded", { booking_id: bookingId, rec_key: id, mime: item.mime, started_at: item.started_at, duration_s: duration, bytes: item.bytes, photos, ...(item.start || {}) }).catch(() => {});
        sheet(`<div class="big-ok">🗑️</div><h1>${t("redoDone")}</h1><p>${t("redoDoneSub")}</p><button class="btn" data-act="close-visit" data-id="${esc(bookingId)}">${t("ok")}</button>`);
        return;
      }
      item.ended_at = new Date().toISOString();
      item.duration_s = Math.round((Date.now() - t0) / 1000);
      item.end = await endLoc;
      item.rooms = ui.marks.slice(0, 100);
      item.status = "saved";
      await putRec(item);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("beforeunload", onLeave);
      try { await lock?.release(); } catch { /* fine */ }
      await ui.settle?.(); ui.close(); closeSheet();
      pump();
      // The photos, room by room, with a note each if it helps; then the saved screen.
      const dustNow = (() => { try { return JSON.parse(localStorage.getItem(DUST + bookingId) || "[]"); } catch { return []; } })();
      await window.MBWalk.review({ lang, recKey: id, transport: photoTransport,
        dust: { rooms: item.rooms.map((m) => m.r), value: dustNow, save: (list) => { localStorage.setItem(DUST + bookingId, JSON.stringify(list)); sendDust(); } },
        onDone: () => sheet(`<div class="big-ok">✅</div><h1>${t("saved")}</h1>
        ${auto ? `<p class="tip">${t("autoStop")}</p>` : ""}
        ${item.start || item.end ? "" : `<p class="warn">${t("noLocation")}</p>`}
        <p>${t("savedSub")}</p><button class="btn" data-act="close-home">${t("ok")}</button>`) });
    }
  }

  // ---------- The dust rating for each room, kept on the phone until it reaches mamaBARI ----------
  const DUST = "mb-dust-";
  let dusting = Promise.resolve();
  const sendDust = () => (dusting = dusting.then(async () => {
    for (const k of Object.keys(localStorage).filter((x) => x.startsWith(DUST))) {
      const raw = localStorage.getItem(k);
      try {
        await api("dust", { booking_id: k.slice(DUST.length), dust: JSON.parse(raw || "[]") });
        if (localStorage.getItem(k) === raw) localStorage.removeItem(k);
      } catch (e) { if (e.status === 403 || e.status === 400) localStorage.removeItem(k); }
    }
  }).catch(() => {}));

  // ---------- Photos taken during the recording, sent one by one as they're taken ----------
  const photoTransport = {
    scope: DEMO ? "visit-demo" : "visit",
    async upload(p) {
      if (DEMO) return new Promise((res) => setTimeout(res, 300));
      const meta = { client_id: p.client_id, booking_id: p.owner, rec_key: p.rec_key, room: p.room, kind: p.kind, at_s: p.at_s,
        taken_at: p.taken_at, width: p.width, height: p.height, note: p.note || "" };
      let r;
      try { r = await fetch(API, { method: "POST", headers: { "Content-Type": "image/jpeg", "x-mb-key": KEY, "x-mb-photo": encodeURIComponent(JSON.stringify(meta)) }, body: p.blob }); }
      catch { throw new Error("network"); }
      const data = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error(data.error || String(r.status)); e.code = data.error; e.status = r.status; throw e; }
      return data;
    },
    note: (p) => DEMO ? null : api("photo_note", { booking_id: p.owner, client_id: p.client_id, note: p.note || "" }),
    remove: (p) => DEMO ? null : api("photo_remove", { booking_id: p.owner, client_id: p.client_id }),
    changed: () => drawUploads(),
  };

  // ---------- Bottom sheet ----------
  function sheet(html, after) {
    closeSheet();
    const s = document.createElement("div");
    s.className = "sheet"; s.id = "sheet";
    s.innerHTML = `<div class="in">${html}</div>`;
    document.body.appendChild(s);
    after?.();
  }
  const closeSheet = () => $("#sheet")?.remove();

  // ---------- Uploading, one recording at a time ----------
  let pumping = false, wake = null;
  const sleep = (ms) => new Promise((res) => { const h = setTimeout(res, ms); wake = () => { clearTimeout(h); res(); }; });

  async function pump() {
    if (pumping) return; pumping = true;
    try {
      for (;;) {
        const recs = (await allRecs()).filter((r) => (r.status === "saved" || r.status === "uploading") && !!r.demo === DEMO);
        if (!recs.length) break;
        const r = recs.sort((a, b) => a.started_at.localeCompare(b.started_at))[0];
        if (!navigator.onLine) { setProg(r, "offline"); await sleep(60000); continue; }
        if (cellular() && !mobileOK) { setProg(r, "wifi"); await sleep(60000); continue; }
        if (!storageReady && !DEMO) { setProg(r, "notsetup"); await sleep(5 * 60000); await refreshReady(); continue; }
        try { await send(r); }
        catch (e) {
          if (e.code === "NO_STORAGE") { storageReady = false; continue; }
          if (e.status === 401) { setProg(r, "badlink"); break; }
          // The office won't take this one (not their visit any more, say): set it aside so the rest still go.
          if (e.code === "NO_UPLOAD" || e.code === "NOT_FINISHED") { setProg(r, "failed"); await sleep(5000); continue; }
          if (e.status === 403 || e.status === 400) { r.status = "rejected"; r.reason = e.code; await putRec(r); setProg(r, "rejected"); continue; }
          // Storage refused to join the parts: start this upload again from the first part.
          if (e.code === "STORAGE_REFUSED") await restart(r);
          setProg(r, "failed"); await sleep(30000);
        }
      }
    } finally { pumping = false; drawUploads(); }
  }
  async function refreshReady() { try { storageReady = (await api("me")).storage_ready !== false; } catch { /* later */ } }

  async function send(r) {
    const chunks = await chunksOf(r.id);
    const blob = new Blob(chunks, { type: r.mime });
    if (!blob.size) { r.status = "done"; await putRec(r); return; }
    if (!r.video_id) {
      const s = await api("start", { booking_id: r.booking_id, mime: r.mime, started_at: r.started_at, bytes: blob.size, rec_key: r.id, ...(r.start || {}) });
      r.video_id = s.video_id; r.part_size = s.part_size; r.parts = {}; r.status = "uploading";
      r.mode = s.mode === "drive" ? "drive" : "s3"; r.upload_url = s.upload_url || null; r.offset = 0; r.via = "direct";
      await putRec(r);
    }
    if (r.mode === "drive") return sendDrive(r, blob);
    const size = r.part_size || 8 * 1024 * 1024;
    const total = Math.ceil(blob.size / size);
    const todo = []; for (let n = 1; n <= total; n++) if (!r.parts[n]) todo.push(n);
    const sentBytes = () => Object.keys(r.parts).reduce((a, n) => a + Math.min(size, blob.size - (n - 1) * size), 0);
    setProg(r, "sending", sentBytes(), blob.size);
    while (todo.length) {
      const batch = todo.splice(0, 4);
      let urls;
      try { urls = (await api("sign", { video_id: r.video_id, parts: batch })).urls; }
      catch (e) {
        if (e.code === "NO_UPLOAD") { r.video_id = null; r.parts = {}; await putRec(r); throw e; } // start over next time
        throw e;
      }
      for (const n of batch) {
        const part = blob.slice((n - 1) * size, Math.min(n * size, blob.size));
        const base = sentBytes();
        const etag = DEMO ? await fakePut(part, (x) => setProg(r, "sending", base + x, blob.size))
          : await putPart(urls[n], part, (x) => setProg(r, "sending", base + x, blob.size));
        r.parts[n] = etag; await putRec(r);
      }
    }
    const parts = Object.entries(r.parts).map(([n, etag]) => ({ n: Number(n), etag }));
    await api("complete", { video_id: r.video_id, parts, bytes: blob.size, duration_s: r.duration_s, ended_at: r.ended_at, rooms: r.rooms || [], ...(r.end || {}) });
    await finished(r, blob);
  }
  async function finished(r, blob) {
    r.status = "done"; r.done_at = new Date().toISOString(); await putRec(r);
    await dropChunks(r.id);
    setProg(r, "done", blob.size, blob.size);
    const v = visits.find((x) => x.id === r.booking_id);
    if (v) v.videos = [...(v.videos || []), { id: r.video_id, status: "ready" }];
  }

  // Google Drive: one resumable upload. Pieces go straight to Google; if the phone's browser can't
  // reach Google that way, they go through the office's server instead. Google keeps what it got,
  // so after a drop the page asks how far it got and carries on from there.
  const restart = async (r) => { r.video_id = null; r.parts = {}; r.offset = 0; r.upload_url = null; r.via = "direct"; await putRec(r); };
  async function sendDrive(r, blob) {
    const size = r.part_size || 8 * 1024 * 1024;
    const state = async () => {
      try { return await api("drive_state", { video_id: r.video_id }); }
      catch (e) { if (e.code === "NO_UPLOAD") await restart(r); throw e; }
    };
    if (!DEMO && r.offset) { const st = await state(); r.offset = st.offset; await putRec(r); }
    let misses = 0;
    while (r.offset < blob.size) {
      const from = r.offset, piece = blob.slice(from, Math.min(from + size, blob.size));
      const onProg = (x) => setProg(r, "sending", from + x, blob.size);
      setProg(r, "sending", from, blob.size);
      let next = null;
      if (DEMO) { await fakePut(piece, onProg); next = from + piece.size; }
      else if (r.via !== "proxy" && r.upload_url) {
        const a = await putDirect(r.upload_url, piece, from, blob.size, onProg);
        if (a.gone) { await restart(r); const e = new Error("NO_UPLOAD"); e.code = "NO_UPLOAD"; throw e; }
        next = a.offset;
        if (next == null) next = (await state()).offset;   // no answer we could read: ask how far Google got
        if (next <= from) { if (++misses >= 2) { r.via = "proxy"; await putRec(r); } continue; }
      } else {
        try { next = (await putProxy(r.video_id, piece, from, onProg)).offset; }
        catch (e) { if (e.code === "NO_UPLOAD") await restart(r); throw e; }
      }
      misses = 0; r.offset = next; await putRec(r);
    }
    try {
      if (!DEMO) await api("complete", { video_id: r.video_id, bytes: blob.size, duration_s: r.duration_s, ended_at: r.ended_at, rooms: r.rooms || [], ...(r.end || {}) });
    } catch (e) {
      if (e.code === "NOT_FINISHED") { r.offset = Number(e.data?.offset) || 0; await putRec(r); }
      if (e.code === "NO_UPLOAD" || e.code === "STORAGE_REFUSED") await restart(r);
      throw e;
    }
    await finished(r, blob);
  }
  // One piece straight to Google. Answers where Google is up to, null when the answer couldn't be read.
  function putDirect(url, piece, from, total, onProgress) {
    return new Promise((res) => {
      const x = new XMLHttpRequest();
      x.open("PUT", url);
      x.timeout = 10 * 60000;
      x.setRequestHeader("Content-Range", `bytes ${from}-${from + piece.size - 1}/${total}`);
      x.upload.onprogress = (e) => onProgress(e.loaded);
      x.onload = () => {
        if (x.status === 200 || x.status === 201) return res({ offset: total });
        if (x.status === 308) {
          const range = x.getResponseHeader("Range");
          const m = range && range.match(/bytes=0-(\d+)/);
          return res({ offset: m ? Number(m[1]) + 1 : range === null ? null : 0 });
        }
        if (x.status === 404 || x.status === 410) return res({ gone: true });
        res({ offset: null });
      };
      x.onerror = x.ontimeout = () => res({ offset: null });
      x.send(piece);
    });
  }
  // The same piece through the office's server, for phones that can't reach Google directly.
  function putProxy(videoId, piece, from, onProgress) {
    return new Promise((res, rej) => {
      const x = new XMLHttpRequest();
      x.open("POST", API);
      x.timeout = 10 * 60000;
      x.setRequestHeader("Content-Type", "application/octet-stream");
      x.setRequestHeader("x-mb-key", KEY); x.setRequestHeader("x-mb-video", videoId); x.setRequestHeader("x-mb-offset", String(from));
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

  // One part, straight to storage. Retries a few times with a growing pause.
  async function putPart(url, part, onProgress) {
    for (let tryNo = 0; ; tryNo++) {
      try {
        return await new Promise((res, rej) => {
          const x = new XMLHttpRequest();
          x.open("PUT", url);
          x.timeout = 10 * 60000;
          x.upload.onprogress = (e) => onProgress(e.loaded);
          x.onload = () => {
            const etag = x.getResponseHeader("ETag");
            if (x.status >= 200 && x.status < 300 && etag) res(etag.replace(/"/g, ""));
            else rej(new Error("part " + x.status + (etag ? "" : " (no ETag: check the storage CORS rule)")));
          };
          x.onerror = x.ontimeout = () => rej(new Error("network"));
          x.send(part);
        });
      } catch (e) {
        if (tryNo >= 4 || !navigator.onLine) throw e;
        await new Promise((r) => setTimeout(r, 2000 * 2 ** tryNo));
      }
    }
  }
  const fakePut = (part, onProgress) => new Promise((res) => {
    let x = 0; const step = part.size / 10;
    const h = setInterval(() => { x += step; onProgress(Math.min(x, part.size)); if (x >= part.size) { clearInterval(h); res("demo"); } }, 150);
  });

  function setProg(r, state, sent = 0, total = 0) {
    progress[r.id] = { state, sent, total: total || progress[r.id]?.total || r.bytes, place: r.place, started_at: r.started_at };
    drawUploads();
  }
  let drawT = 0;
  function drawUploads() {
    if (drawT) return;
    drawT = setTimeout(() => { drawT = 0; drawNow(); }, 250);
  }
  async function drawNow() {
    const box = $("#uploads");
    if (!box) return;
    const recs = (await allRecs()).filter((r) => !!r.demo === DEMO && (r.status !== "done" || (r.done_at && Date.now() - Date.parse(r.done_at) < 3600e3)));
    if (!recs.length) { box.innerHTML = ""; return; }
    const msg = { offline: t("offline"), wifi: t("waitingWifi"), notsetup: t("notSetUp"), failed: t("failed"), rejected: t("rejected"), badlink: t("badLinkSub"), sending: t("uploading"), done: t("uploaded") };
    const shots = {};
    for (const r of recs) shots[r.id] = await window.MBWalk.stats((p) => p.rec_key === r.id);
    box.innerHTML = `<h2>${t("uploads")}</h2>` + recs.map((r) => {
      const p = progress[r.id] || { state: r.status === "done" ? "done" : r.status === "rejected" ? "rejected" : "wait", sent: 0, total: r.bytes };
      const pct = r.status === "done" ? 100 : p.total ? Math.round((p.sent / p.total) * 100) : 0;
      const mb = (n) => Math.round((n || 0) / 1048576);
      return `<div class="card up">
        <div><b>${esc(r.place || r.ref || "")}</b> <span class="muted small">· ${esc(new Date(r.started_at).toLocaleString(lang === "bn" ? "bn-IN" : "en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }))}${r.duration_s ? ` · ${Math.max(1, Math.round(r.duration_s / 60))} ${t("minutes")}` : ""}</span></div>
        <div class="bar ${r.status === "done" ? "done" : ""}"><i style="width:${pct}%"></i></div>
        <div class="small">${r.status === "done" ? t("uploaded") : `${msg[p.state] || t("uploading")} ${p.state === "sending" ? `${pct}% · ${mb(p.sent)}/${mb(p.total)} MB` : ""}`}</div>
        ${shots[r.id]?.total ? `<div class="small photos-line">📷 ${esc(window.MBWalk.W[lang].photosSent(shots[r.id].sent, shots[r.id].total))}</div>` : ""}
        ${p.state === "wifi" ? `<button class="btn small" data-act="mobile">📶 ${t("sendNow")}</button>` : ""}
        ${p.state === "failed" || p.state === "offline" ? `<button class="btn small ghost" data-act="retry">${t("retry")}</button>` : ""}
        ${p.state === "sending" ? `<p class="small muted">${t("keepOpen")}</p>` : ""}
      </div>`;
    }).join("");
  }

  // ---------- Wiring ----------
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-act],[data-visit],[data-record],#go-demo");
    if (!a) return;
    if (a.id === "go-demo") { e.preventDefault(); location.hash = "demo"; location.reload(); return; }
    if (a.dataset.visit) return renderVisit(a.dataset.visit);
    if (a.dataset.record) { if (a.disabled) return; return record(a.dataset.record); }
    const act = a.dataset.act;
    if (act === "home") return home();
    if (act === "close") return closeSheet();
    if (act === "close-home") { closeSheet(); return renderHome(); }
    if (act === "close-visit") { closeSheet(); return renderVisit(a.dataset.id); }
    if (act === "mobile") { mobileOK = true; wake?.(); pump(); }
    if (act === "retry") { wake?.(); pump(); window.MBWalk.pump(photoTransport); }
    if (act === "telegram") return openTelegram(a);
  });
  document.addEventListener("submit", (e) => {
    if (e.target.id !== "code-form") return;
    e.preventDefault();
    verify(e.target);
  });
  async function openTelegram(btn) {
    if (DEMO) { btn.insertAdjacentHTML("afterend", `<p class="small muted">${t("tgDemo")}</p>`); btn.disabled = true; return; }
    btn.disabled = true;
    try {
      const d = await api("telegram");
      if (d.url && /^https:\/\/t\.me\/[\w]+\?start=[\w-]+$/.test(d.url)) location.href = d.url;
    } catch { /* the button comes back below */ }
    btn.disabled = false;
  }
  // Back from Telegram: see whether the link took.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && tg?.ready && !tg.linked && !DEMO && !$(".cam") && !$("[data-record]")) home();
  });
  $("#lang").onclick = () => {
    lang = lang === "bn" ? "en" : "bn";
    document.documentElement.lang = lang;
    $("#lang").textContent = t("lang");
    const open = $("[data-record]")?.dataset.record;
    if ($(".cam")) return;
    open ? renderVisit(open) : renderHome();
  };
  const netBar = () => { const n = $("#net"); n.hidden = navigator.onLine; n.textContent = t("offline"); };
  window.addEventListener("online", () => { netBar(); wake?.(); pump(); window.MBWalk.pump(photoTransport); sendDust(); });
  window.addEventListener("offline", netBar);
  navigator.connection?.addEventListener?.("change", () => { wake?.(); pump(); });

  (async () => {
    document.documentElement.lang = lang;
    $("#lang").textContent = t("lang");
    netBar();
    // A recording cut off by a closed tab or a crash still has its pieces: send what was saved.
    for (const r of await allRecs()) if (r.status === "recording") { r.status = "saved"; r.ended_at ??= new Date().toISOString(); await putRec(r); }
    await home();
    if (KEY || DEMO) { pump(); window.MBWalk.tidy().catch(() => {}); window.MBWalk.pump(photoTransport); }
    setInterval(() => { wake?.(); pump(); window.MBWalk.pump(photoTransport); sendDust(); }, 120000);
    sendDust();
  })();
})();
