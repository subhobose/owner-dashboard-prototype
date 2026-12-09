// Dashboard checks in jsdom against the local stack. Needs @supabase/supabase-js and jsdom installed,
// the site served on 127.0.0.1:8000, and the same ANON/SERVICE env vars as backend-test.mjs.
// Drives the live dashboard in jsdom against the local Supabase stack and mock Razorpay.
import { JSDOM, ResourceLoader, VirtualConsole } from "jsdom";
import fs from "node:fs";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const ANON = process.env.ANON, SERVICE = process.env.SERVICE;
const UMD = fs.readFileSync("node_modules/@supabase/supabase-js/dist/umd/supabase.js", "utf8");
const ok = (c, m) => console.log((c ? "PASS " : "FAIL ") + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Loader extends ResourceLoader {
  fetch(url, opts) {
    if (url.includes("assets/config.js")) return Promise.resolve(Buffer.from(
      `window.MB_CONFIG={mode:"test",supabaseUrl:"http://127.0.0.1:54321",supabaseAnonKey:${JSON.stringify(ANON)},supabaseJs:"http://127.0.0.1:8000/__sb.js",checkoutJs:"http://127.0.0.1:8000/__rz.js"}`));
    if (url.endsWith("__sb.js")) return Promise.resolve(Buffer.from(UMD));
    if (url.endsWith("__rz.js")) return Promise.resolve(Buffer.from(
      `window.Razorpay=function(o){this.o=o};Razorpay.prototype.on=function(){};Razorpay.prototype.open=function(){window.__rz=this.o;}`));
    return super.fetch(url, opts);
  }
}

async function page(hash = "", signedIn = false) {
  const vc = new VirtualConsole();
  const errors = [];
  vc.on("jsdomError", (e) => { if (!/Not implemented|Could not load (link|img|video)/.test(e.message)) errors.push(e.message); });
  const dom = await JSDOM.fromURL("http://127.0.0.1:8000/dashboard.html" + hash, {
    runScripts: "dangerously", resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
      w.HTMLMediaElement.prototype.play = () => Promise.resolve();
      w.HTMLMediaElement.prototype.pause = () => {};
      w.scrollTo = () => {};
      w.fetch = (...a) => fetch(...a); w.Headers = Headers; w.Request = Request; w.Response = Response;
    },
  });
  const w = dom.window;
  if (signedIn) {
    for (let i = 0; i < 50 && !w.mbSupabase; i++) await sleep(100);
    await w.mbSupabase.auth.setSession({ access_token: sess.session.access_token, refresh_token: sess.session.refresh_token });
  }
  const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (fn()) return true; } catch (e) {} await sleep(100); } return false; };
  return { w, d: w.document, until, errors };
}
const text = (d) => d.getElementById("view").textContent.replace(/\s+/g, " ");

const admin = createClient("http://127.0.0.1:54321", SERVICE, { auth: { persistSession: false } });
const email = "ui.owner@example.test";
await admin.auth.admin.createUser({ email, password: "Test-pass-12345", email_confirm: true, user_metadata: { full_name: "Ananya Sen" } });
const nodeClient = createClient("http://127.0.0.1:54321", ANON, { auth: { persistSession: false } });
const { data: sess } = await nodeClient.auth.signInWithPassword({ email, password: "Test-pass-12345" });

// 1. Signed out: sign-in screen, test-mode bar, services still browsable.
let p = await page();
ok(await p.until(() => p.d.querySelector(".signin")), "signed-out visitor sees the sign-in screen");
ok(p.d.querySelector(".demo-bar").textContent.includes("Test mode"), "bar says test mode");
ok(!!p.d.querySelector('[data-act="google"]'), "Continue with Google button is there");
p.w.location.hash = "#services";
ok(await p.until(() => text(p.d).includes("Available now")), "services page works signed out");

// 2. Sign in (session handed in, as Google would), first visit asks for the place.
await p.w.mbSupabase.auth.setSession({ access_token: sess.session.access_token, refresh_token: sess.session.refresh_token });
p.w.location.hash = "#home";
ok(await p.until(() => text(p.d).includes("Welcome, Ananya")), "new owner is welcomed by name and asked for their place");
ok(p.d.getElementById("s-name").textContent === "Ananya Sen", "sidebar shows their name");
const f = p.d.getElementById("place-form");
f.querySelector('[name=label]').value = "Flat 2C, Green Park";
f.querySelector('[name=locality]').value = "Salt Lake";
f.querySelector('[name=details]').value = "2 BHK · 3rd floor";
f.querySelector('[name=key_holder]').value = "Caretaker";
f.requestSubmit();
ok(await p.until(() => text(p.d).includes("Flat 2C, Green Park") && text(p.d).includes("No inspection booked")), "place saved, home shows it with no booking");

// 3. Book and pay.
p.w.location.hash = "#book/inspection";
ok(await p.until(() => p.d.getElementById("book-form")), "booking form opens");
const bf = p.d.getElementById("book-form");
bf.querySelector('[name=key_contact_name]').value = "Bikash";
bf.querySelector('[name=key_contact_phone]').value = "+91 98300 00000";
bf.querySelector('input[name=focus][value="Damp or seepage"]').checked = true;
bf.querySelector('[name=notes]').value = "Bedroom 2 damp";
bf.requestSubmit();
ok(await p.until(() => p.w.__rz), "Razorpay checkout opens with an order");
const o = p.w.__rz;
ok(o.amount === 199900 && o.currency === "INR" && o.order_id.startsWith("order_") && o.prefill.email === email, "checkout gets ₹1,999, the order and the owner's email");
const sig = crypto.createHmac("sha256", "local_mock_secret").update(o.order_id + "|pay_ui1").digest("hex");
o.handler({ razorpay_order_id: o.order_id, razorpay_payment_id: "pay_ui1", razorpay_signature: sig });
ok(await p.until(() => text(p.d).includes("Booked and paid")), "after paying, owner sees Booked and paid");
ok(text(p.d).includes("Paid · confirming time"), "status shows paid");
const ref = o.notes.ref;

// 4. Dismissed payment leaves an unpaid booking with a Pay button.
p.w.location.hash = "#book/inspection";
await p.until(() => p.d.getElementById("book-form"));
p.w.__rz = null;
const bf2 = p.d.getElementById("book-form");
bf2.querySelector('[name=key_contact_name]').value = "Bikash";
bf2.querySelector('[name=key_contact_phone]').value = "+91 98300 00000";
bf2.requestSubmit();
await p.until(() => p.w.__rz);
p.w.__rz.modal.ondismiss();
ok(await p.until(() => p.d.querySelector('[data-act="pay"]')), "closing checkout leaves the booking with a Pay button");

// 5. Admin: promote, open admin page, publish a report with findings and a YouTube link.
await admin.from("profiles").update({ is_admin: true }).eq("email", email);
let a = await page("#admin", true);
ok(await a.until(() => text(a.d).includes("To schedule") && text(a.d).includes(ref)), "admin page lists the paid booking under To schedule");
ok(!!a.d.querySelector('[data-view="admin"]'), "Admin link shows in the menu for admins");
a.w.location.hash = "#admin/" + ref;
ok(await a.until(() => a.d.getElementById("report-form")), "admin opens the booking");
ok(text(a.d).includes("Bikash") && text(a.d).includes("Bedroom 2 damp"), "admin sees key holder and notes");
const sf = a.d.getElementById("sched-form");
sf.querySelector('[name=status]').value = "visited";
sf.querySelector('[name=inspector_name]').value = "R. Das";
sf.requestSubmit();
ok(await a.until(() => a.d.getElementById("sched-form") && a.d.querySelector('#sched-form [name=inspector_name]').value === "R. Das" && text(a.d).includes("Visited")), "admin saves inspector and marks visited");
const rf = a.d.getElementById("report-form");
rf.querySelector('[name=headline]').value = "Mostly fine. One damp patch to watch.";
a.d.querySelector('[data-act="add-finding"]').click();
a.d.querySelector('[data-act="add-finding"]').click();
const rows = rf.querySelectorAll(".f-row");
rows[0].querySelector("select").value = "watch"; rows[0].querySelector("input").value = "Bedroom 2: damp patch, north wall";
rows[1].querySelector("input").value = "Taps and locks fine";
rf.querySelector('[name=summary]').value = "Line one.\nLine two.";
rf.querySelector('[name=video_url]').value = "https://youtu.be/dQw4w9WgXcQ";
const draftBtn = rf.querySelector('[data-publish="0"]');
draftBtn.click();
ok(await a.until(() => text(a.d).includes("Draft") && a.d.querySelectorAll(".f-row").length === 2), "draft saved with two findings");
let own = await page("#booking/" + ref, true);
ok(await own.until(() => text(own.d).includes("Visit by R. Das")) && !text(own.d).includes("Mostly fine"), "owner sees progress but not the draft");
a.d.querySelector('#report-form [data-publish="1"]').click();
ok(await a.until(() => text(a.d).includes("Published")), "admin publishes");
own = await page("#booking/" + ref, true);
ok(await own.until(() => text(own.d).includes("Mostly fine. One damp patch to watch.")), "owner sees the published report");
ok(await own.until(() => own.d.querySelector("iframe") && own.d.querySelector("iframe").src === "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"), "YouTube link plays embedded");
ok(own.d.querySelector(".report-text").innerHTML.includes("<br>"), "summary keeps line breaks");
own.w.location.hash = "#home";
ok(await own.until(() => text(own.d).includes("1 thing needs attention") && text(own.d).includes("Bedroom 2: damp patch")), "home shows the condition from the latest report");
own.w.location.hash = "#account";
await own.until(() => own.d.getElementById("acct-form"));
own.d.querySelector('#acct-form [name=lives_in]').value = "New Jersey, USA";
own.d.getElementById("acct-form").requestSubmit();
ok(await own.until(() => own.d.getElementById("s-loc").textContent === "Lives in New Jersey, USA"), "account details save and show in the sidebar");

for (const x of [p, a, own]) if (x.errors.length) console.log("ERRORS:", x.errors.slice(0, 5));
process.exit(0);
