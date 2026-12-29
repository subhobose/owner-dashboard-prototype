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
      `window.MB_CONFIG={mode:"test",supabaseUrl:"http://127.0.0.1:54321",supabaseAnonKey:${JSON.stringify(ANON)},supabaseJs:"http://127.0.0.1:8000/__sb.js",checkoutJs:"http://127.0.0.1:8000/__rz.js",launchCode:"BARIFREE"}`));
    if (url.endsWith("__sb.js")) return Promise.resolve(Buffer.from(UMD));
    if (url.endsWith("__rz.js")) return Promise.resolve(Buffer.from(
      `window.Razorpay=function(o){this.o=o};Razorpay.prototype.on=function(){};Razorpay.prototype.open=function(){window.__rz=this.o;}`));
    return super.fetch(url, opts);
  }
}

async function page(hash = "", signedIn = false, session = null) {
  const vc = new VirtualConsole();
  const errors = [];
  vc.on("jsdomError", (e) => { if (!/Not implemented|Could not load (link|img|video|iframe)/.test(e.message)) errors.push(e.message); });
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
    const ss = session || sess;
    await w.mbSupabase.auth.setSession({ access_token: ss.session.access_token, refresh_token: ss.session.refresh_token });
  }
  const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (fn()) return true; } catch (e) {} await sleep(100); } return false; };
  return { w, d: w.document, until, errors };
}
const text = (d) => d.getElementById("view").textContent.replace(/\s+/g, " ");
// jsdom can't pick files, so hand the input a file (a Node File, which the upload sends as it is).
const giveFile = (input, name) => Object.defineProperty(input, "files", { value: [new File([new Uint8Array(300)], name, { type: "application/pdf" })], configurable: true });
function fillPapers(form) {
  form.querySelector("[name=municipality]").value = "kmc";
  form.querySelector("[name=municipality]").dispatchEvent(new form.ownerDocument.defaultView.Event("change"));
  form.querySelector("[name=assessment_no]").value = "1101 2345 6789";
  form.querySelector("[name=elec_supplier]").value = "cesc";
  form.querySelector("[name=elec_consumer_no]").value = "1234 5678 901";
  giveFile(form.querySelector("[name=bill_file]"), "electricity bill.pdf");
  form.querySelector("[name=deed_no]").value = "I-04512";
  form.querySelector("[name=deed_year]").value = "2014";
  form.querySelector("[name=deed_office]").value = "A.D.S.R. Bidhannagar";
  form.querySelector("[name=id_doc_kind]").value = "passport";
  giveFile(form.querySelector("[name=deed_file]"), "deed.pdf");
  giveFile(form.querySelector("[name=deed_names_file]"), "deed buyers page.jpg");
  giveFile(form.querySelector("[name=tax_file]"), "tax bill.pdf");
  giveFile(form.querySelector("[name=id_file]"), "passport.pdf");
  form.querySelector("[name=declare]").checked = true;
}

const admin = createClient("http://127.0.0.1:54321", SERVICE, { auth: { persistSession: false } });
const email = "ui.owner@example.test";
await admin.auth.admin.createUser({ email, password: "Test-pass-12345", email_confirm: true, user_metadata: { full_name: "Pia Sample" } });
const nodeClient = createClient("http://127.0.0.1:54321", ANON, { auth: { persistSession: false } });
const { data: sess } = await nodeClient.auth.signInWithPassword({ email, password: "Test-pass-12345" });
// The ₹750 launch price is off as shipped; these older checks switch it on, and part 7 switches it off.
await admin.from("pricing_settings").update({ first_offer: true }).eq("id", 1);

// 1. Signed out: sign-in screen, test-mode bar, services still browsable.
let p = await page();
ok(await p.until(() => p.d.querySelector(".signin")), "signed-out visitor sees the sign-in screen");
ok(p.d.querySelector(".demo-bar").textContent.trim() === "Use code BARIFREE to get your first booking free", "signed-out bar says only the code line");
ok(!!p.d.querySelector('[data-act="google"]'), "Continue with Google button is there");
ok(!p.d.getElementById("email-form") && text(p.d).includes("Any Google account works"), "with no email-sending account set up, sign-in offers Google only");
p.w.location.hash = "#services";
ok(await p.until(() => text(p.d).includes("Available now")), "services page works signed out");
ok(text(p.d).includes("₹1,499") && !text(p.d).includes("₹750"), "signed out, the services card shows ₹1,499 (the launch price is off as shipped)");

// 2. Sign in (session handed in, as Google would), first visit asks for the place.
await p.w.mbSupabase.auth.setSession({ access_token: sess.session.access_token, refresh_token: sess.session.refresh_token });
p.w.location.hash = "#home";
ok(await p.until(() => p.d.getElementById("owner-terms")), "a new owner is asked for the sign-up promises first");
{
  const tf = p.d.getElementById("owner-terms"), boxes = [...tf.querySelectorAll("[name=promise]")];
  ok(boxes.length === 3 && tf.textContent.replace(/\s+/g, " ").includes("I'm 18 or over, and every place I add is mine") && !!tf.querySelector('a[href="terms.html"]'), "three promises, with links to the terms and privacy policy");
  boxes[0].checked = true; boxes[1].checked = true;
  tf.querySelector("button[type=submit]").click();
  ok(await p.until(() => p.d.getElementById("toast").textContent.includes("Tick all three boxes")), "they can't go on with a box left empty");
  boxes[2].checked = true;
  tf.querySelector("button[type=submit]").click();
}
ok(await p.until(() => text(p.d).includes("Welcome, Pia")), "new owner is welcomed by name and asked for their place");
{
  const pr = (await admin.from("profiles").select("owner_terms_version, owner_terms_at").eq("email", email).single()).data;
  ok(pr.owner_terms_version === "owner-2026-12-29" && !!pr.owner_terms_at, "the version and time of the promises are saved");
}
ok(p.d.getElementById("s-name").textContent === "Pia Sample", "sidebar shows their name");
ok(p.d.getElementById("s-name").title === "Pia Sample" && p.d.getElementById("s-loc").title === p.d.getElementById("s-loc").textContent, "a long name or email is cut short with its full text on hover");
const f = p.d.getElementById("place-form");
f.querySelector('[name=label]').value = "Flat 2C, Green Park";
f.querySelector('[name=locality]').value = "Salt Lake";
f.querySelector('[name=carpet_sqft]').value = "1050";
f.querySelector('[name=pincode]').value = "700091";
f.querySelector('[name=floor_no]').value = "3";
f.querySelector('[name=key_holder]').value = "Caretaker";
f.querySelector('[name=flat_no]').value = "Flat 2C";
f.querySelector('[name=building]').value = "Green Park Apartments";
f.querySelector('[name=address]').value = "12 Lake Road";
{
  const ds = [...f.querySelector("[name=district]").options].map((o) => o.textContent);
  ok(ds.slice(1, 6).join(",") === "Kolkata,South 24 Parganas,North 24 Parganas,Howrah,Hooghly" && ds.includes("Purulia") && ds.length === 25, "District lists Kolkata and the four nearest districts first, then the rest of West Bengal");
  f.requestSubmit();
  await sleep(300);
  ok(p.d.getElementById("toast").textContent.includes("Add the city or town"), "a new place needs its city or town");
  f.querySelector('[name=city]').value = "Bidhannagar";
  f.requestSubmit();
  await sleep(300);
  ok(p.d.getElementById("toast").textContent.includes("Choose the district"), "and its district");
  f.querySelector('[name=district]').value = "North 24 Parganas";
}
ok(!f.querySelector('[name=flat_no]').closest('[data-for]').hidden, "a flat asks for its flat number apart from the building and street");
ok(text(p.d).includes("we read the numbers off the bill") && text(p.d).includes("(optional"), "the tax numbers are optional: the bill is enough");
ok(text(p.d).includes("Show the place is yours") && !!f.querySelector("[name=assessment_no]") && !!f.querySelector("[name=deed_file]") && !!f.querySelector("[name=bill_file]") && !!f.querySelector("[name=elec_consumer_no]"), "adding a place asks for the holding number, deed, electricity bill and papers");
{
  const sel = f.querySelector("[name=municipality]");
  ok([...sel.options].map((o) => o.value).join(",") === ",kmc,rajpur_sonarpur,bidhannagar,other", "the municipality is a choice: KMC, Rajpur Sonarpur, Bidhannagar or Other");
  sel.value = "other"; sel.dispatchEvent(new p.w.Event("change"));
  ok(!f.querySelector("[data-muni-other]").hidden && f.querySelector("[data-holding-label]").textContent.startsWith("Assessment number") && !f.querySelector("[data-holding-only]").hidden,
    "Other asks which municipality, its assessment number and a holding number if the bill has one");
  sel.value = "kmc"; sel.dispatchEvent(new p.w.Event("change"));
  ok(f.querySelector("[data-muni-other]").hidden && f.querySelector("[data-holding-label]").textContent.startsWith("KMC assessee number") && f.querySelector("[data-holding-only]").hidden, "KMC asks only for its 12-digit assessee number");
  sel.value = "";
}
ok(text(p.d).includes("masked e-Aadhaar with the QR code showing"), "owners are asked for a masked e-Aadhaar with its QR code, not a cropped copy");
ok(text(p.d).includes("You can add these now or later"), "the papers part says it can wait");
f.querySelector("[name=municipality]").value = "kmc";
f.requestSubmit();
await sleep(300);
ok(p.d.getElementById("toast").textContent.includes("property tax bill") && !text(p.d).includes("No inspection booked"), "once papers are started, they're checked and the place isn't saved half-done: " + p.d.getElementById("toast").textContent);
fillPapers(f);
f.querySelector("[name=declare]").checked = false;
f.requestSubmit();
await sleep(300);
ok(p.d.getElementById("toast").textContent.includes("Tick the declaration"), "the declaration has to be ticked");
f.querySelector("[name=declare]").checked = true;
f.querySelector("[name=deed_no]").value = "";
f.requestSubmit();
await sleep(300);
ok(p.d.getElementById("toast").textContent.includes("Add the deed number") && !text(p.d).includes("you can send it later"), "the deed is required with the papers");
f.querySelector("[name=deed_no]").value = "I-04512";
ok(text(p.d).includes("No need to send the whole deed") && text(p.d).includes("Photo 1: the deed's first page") && text(p.d).includes("Photo 2: the page that names the buyers") && text(p.d).includes("দলিলের প্রথম পাতা"),
  "the deed asks for two photos, with hints in English and Bengali, not the whole deed");
{
  const namesIn = f.querySelector("[name=deed_names_file]"), kept = namesIn.files;
  Object.defineProperty(namesIn, "files", { value: [], configurable: true });
  f.requestSubmit();
  await sleep(300);
  ok(p.d.getElementById("toast").textContent.includes("page that names the buyers"), "the page naming the buyers is required with the first page");
  Object.defineProperty(namesIn, "files", { value: kept, configurable: true });
}
f.querySelector("[name=elec_consumer_no]").value = "12";
f.requestSubmit();
await sleep(300);
ok(p.d.getElementById("toast").textContent.includes("consumer number from your electricity bill"), "the electricity consumer number is required");
f.querySelector("[name=elec_consumer_no]").value = "1234 5678 901";
f.requestSubmit();
ok(await p.until(() => text(p.d).includes("Flat 2C, Green Park") && text(p.d).includes("No inspection booked"), 15000), "place saved, home shows it with no booking");
{
  const row = (await admin.from("properties").select("*").eq("label", "Flat 2C, Green Park").single()).data;
  const files = (await admin.storage.from("ownership-docs").list(`${sess.user.id}/${row.id}`)).data || [];
  ok(row.ownership_status === "uploaded" && row.kmc_assessee_no === "110123456789" && row.municipality === "kmc" && row.holding_no === "110123456789" && row.deed_office === "A.D.S.R. Bidhannagar" && row.assessment_no === "110123456789" && row.city === "Bidhannagar" && row.district === "North 24 Parganas" && files.length === 5 && /deed_buyers_page\.jpg$/.test(row.deed_names_path || ""),
    "the papers are sent with the place: 5 files (two deed pages), the numbers, waiting to be checked");
  ok(row.elec_consumer_no === "12345678901" && row.elec_supplier === "cesc" && !!row.elec_bill_path, "the electricity bill and its consumer number are saved");
  ok(row.flat_no === "Flat 2C" && row.building === "Green Park Apartments" && row.address === "12 Lake Road", "the flat number, building and street are saved apart");
  ok(text(p.d).includes("Papers sent · we're checking them"), "the place card says the papers are being checked");
  ok(p.d.querySelector(".verify-tag") && p.d.querySelector(".verify-note").textContent.startsWith("Not verified yet. We're checking your papers, and you can book an inspection once your place is verified."),
    "the place card shows a status badge and says plainly the place isn't verified yet and what that means for booking");
}
ok(await p.until(() => text(p.d).includes("2 BHK flat · 1,050 sq ft · 3rd floor") && text(p.d).includes("₹750 (launch offer)")), "place card shows its details and next price");

// 3. Book and pay.
p.w.location.hash = "#book/inspection";
ok(await p.until(() => p.d.getElementById("book-form")), "booking form opens");
ok(await p.until(() => text(p.d).includes("This is your 1st inspection")), "price box says which inspection this is");
const pb = () => p.d.getElementById("price-box").textContent.replace(/\s+/g, " ");
ok(pb().includes("Launch offer: first inspection ₹750") && pb().includes("Total₹750") && pb().includes("your next 2 cost ₹1,499 each") && pb().includes("From your 4th, this place costs ₹3,338"), "shows the ₹750 launch offer, 2 at ₹1,499 next, and ₹3,338 after: " + pb().slice(0, 300));
ok(!pb().includes("rooms ×") && !pb().includes("Value step") && !pb().includes("worked out from") && !pb().includes("How ₹"), "the owner sees the price, not how it is worked out");
ok(text(p.d).includes("How your inspection works") && p.d.querySelectorAll(".flow-steps li").length === 8 && text(p.d).includes("Your code unlocks the camera"), "the 8 steps show on the booking page before paying");
ok(p.d.getElementById("when-local").textContent.includes("New York time"), "the visit window is also shown in the owner's time zone: " + p.d.getElementById("when-local").textContent);
const bf = p.d.getElementById("book-form");
{
  const fc = [...bf.querySelectorAll("input[name=focus]")].map((x) => x.value);
  ok(fc.length === 12 && ["AC", "Geyser", "Appliances", "Water pump and tank", "Gas, look only", "Pests and birds", "Dust and cleanliness"].every((x) => fc.includes(x)), "Look closely at offers the new checks too: " + fc.join(", "));
  const sp = await page("#sample");
  ok(await sp.until(() => text(sp.d).includes("Dust in each room") && text(sp.d).includes("Kitchen: Heavy dust (3 of 3)")), "the sample report shows a dust rating for each room");
  sp.w.close();
}
ok(text(p.d).includes("Papers for this place") && text(p.d).includes("We're checking them") && !bf.querySelector("[name=proof]"), "booking shows the papers are being checked");
ok(p.d.querySelector("#proof-body .verify-tag") && text(p.d).includes("You can book once this place is verified."), "the booking page says plainly booking opens once the place is verified");
bf.querySelector('[name=key_contact_name]').value = "Bikash";
bf.querySelector('[name=key_contact_phone]').value = "+91 98300 00000";
bf.requestSubmit();
ok(await p.until(() => p.d.getElementById("toast").textContent.includes("once your place is verified")), "a place that isn't verified can't be booked yet");
ok(!(await admin.from("bookings").select("id").eq("owner_id", sess.user.id)).data?.length, "and no booking is made");
await admin.from("properties").update({ ownership_status: "verified" }).eq("owner_id", sess.user.id);
p.w.location.hash = "#home";
ok(await p.until(() => text(p.d).includes("Fully verified. You can book any inspection")), "once verified, the place card says it can be booked");
p.w.location.hash = "#book/inspection";
ok(await p.until(() => p.d.getElementById("book-form") && text(p.d).includes("This is your 1st inspection") && !text(p.d).includes("You can book once this place is verified.")), "the booking form opens for the verified place");
const bfv = p.d.getElementById("book-form");
ok(bfv.querySelectorAll("#promise-sec [name=promise]").length === 3 && text(p.d).includes("I'll report any damage within 7 days of getting my report"), "the booking form has three promises to tick");
bfv.querySelector('[name=key_contact_name]').value = "Bikash";
bfv.querySelector('[name=key_contact_phone]').value = "+91 98300 00000";
bfv.querySelector('input[name=focus][value="Damp or seepage"]').checked = true;
bfv.querySelector('[name=notes]').value = "Bedroom 2 damp";
bfv.requestSubmit();
ok(await p.until(() => p.d.getElementById("toast").textContent.includes("Tick the three boxes in section 7")), "it can't be booked with the promises left empty");
bfv.querySelectorAll("[name=promise]").forEach((c) => { c.checked = true; });
bfv.requestSubmit();
ok(await p.until(() => p.w.__rz), "Razorpay checkout opens with an order");
const o = p.w.__rz;
ok(o.amount === 75000 && o.currency === "INR" && o.order_id.startsWith("order_") && o.prefill.email === email, "checkout gets ₹750, the order and the owner's email");
const sig = crypto.createHmac("sha256", "local_mock_secret").update(o.order_id + "|pay_ui1").digest("hex");
o.handler({ razorpay_order_id: o.order_id, razorpay_payment_id: "pay_ui1", razorpay_signature: sig });
ok(await p.until(() => text(p.d).includes("Booked and paid")), "after paying, owner sees Booked and paid");
ok(text(p.d).includes("Paid · confirming time"), "status shows paid");
const ref = o.notes.ref;
const code = (await admin.from("bookings").select("visit_code").eq("ref", ref).single()).data.visit_code;
ok(p.d.querySelector(".visit-code").textContent === code && text(p.d).includes("read this code out to them"), "paid booking shows the visit code " + code);
ok(text(p.d).includes("Papers for your place checked") && !text(p.d).includes("We send your sakha (property inspector) once they're checked"), "booking page shows the papers are checked");
ok(text(p.d).includes("We'll show your sakha") && text(p.d).includes("New York time"), "inspector to come, and the time in the owner's zone");

// 4. Dismissed payment leaves an unpaid booking with a Pay button.
p.w.location.hash = "#book/inspection";
await p.until(() => p.d.getElementById("book-form"));
p.w.__rz = null;
const bf2 = p.d.getElementById("book-form");
bf2.querySelector('input[name=key_holder_kind][value="mamaBARI holds my spare key"]').checked = true;
bf2.dispatchEvent(new p.w.Event("change", { bubbles: true }));
ok(!p.d.getElementById("spare-note").hidden && p.d.getElementById("kc-label").textContent.includes("optional"), "spare key: contact becomes optional");
bf2.querySelectorAll("[name=promise]").forEach((c) => { c.checked = true; });
bf2.requestSubmit();
await p.until(() => p.w.__rz);
p.w.__rz.modal.ondismiss();
ok(await p.until(() => p.d.querySelector('[data-act="pay"]')), "closing checkout leaves the booking with a Pay button");
ok(text(p.d).includes("Our spare key"), "the booking says we hold the spare key");

// 4b. A second place, and the price once introductory visits are used up (intro set to 1 for this check).
p.w.location.hash = "#place/new";
await p.until(() => p.d.getElementById("place-form"));
const f2 = p.d.getElementById("place-form");
f2.querySelector('input[name=kind][value=house]').checked = true;
f2.dispatchEvent(new p.w.Event("change", { bubbles: true }));
ok(f2.querySelector('[data-for="flat"]').hidden && !f2.querySelector('[data-for="house"]').hidden, "house asks how many floors instead of which floor");
f2.querySelector('[name=label]').value = "Garia house";
f2.querySelector('[name=bedrooms]').value = "1";
f2.querySelector('[name=bathrooms]').value = "1";
f2.querySelector('[name=carpet_sqft]').value = "550";
f2.querySelector('[name=pincode]').value = "700084";
f2.querySelector('[name=floors]').value = "2";
f2.querySelector('[name=city]').value = "Kolkata";
f2.querySelector('[name=district]').value = "Kolkata";
f2.querySelector('[name=has_garden]').checked = true;
fillPapers(f2);
f2.requestSubmit();
ok(await p.until(() => text(p.d).includes("Garia house") && text(p.d).includes("1 BHK house · 550 sq ft · 2 floors · garden")), "second place saved and listed");
await admin.from("pricing_settings").update({ intro_visits: 1 }).eq("id", 1);
p.w.location.hash = "#book/inspection";
await p.until(() => p.d.getElementById("book-form"));
const sel = p.d.querySelector('#book-form [name=property_id]');
sel.value = [...sel.options].find((x) => x.textContent.includes("Garia")).value;
sel.dispatchEvent(new p.w.Event("change", { bubbles: true }));
// 4 rooms, 550 sq ft, citywide ₹6,950 → ₹38 lakh, ×1.0: 500 + 800 + 275 = ₹1,575
ok(await p.until(() => pb().includes("₹1,575") && pb().includes("Set by your place's size and value") && !pb().includes("Kolkata average") && pb().includes("introductory inspection at ₹1,499 is used up")), "past the introductory visits, one line shows the price: " + pb().slice(0, 300));
ok(pb().includes("Pay ₹1,575") && pb().includes("price is worked out again after the visit"), "pay button and on-site adjustment note");
await admin.from("pricing_settings").update({ intro_visits: 3 }).eq("id", 1);

// The admin checks below start from papers sent, as if the place had been sent back for another look.
await admin.from("properties").update({ ownership_status: "uploaded" }).eq("owner_id", sess.user.id);

// 5. Admin: promote, open admin page, publish a report with findings and a YouTube link.
const firstPlace = (await admin.from("properties").select("id").eq("label", "Flat 2C, Green Park").single()).data.id;
await admin.from("profiles").update({ is_admin: true }).eq("email", email);
let a = await page("#admin", true);
ok(await a.until(() => text(a.d).includes("To schedule") && text(a.d).includes(ref)), "admin page lists the paid booking under To schedule");
ok(text(a.d).includes("papers to check") && text(a.d).includes("no sakha"), "admin list flags papers to check and no inspector");
ok(text(a.d).includes("Places to check (2)"), "admin home links to the places to check, with the count");
ok(a.d.querySelector(".demo-bar").textContent.trim() === "Use code BARIFREE to get your first booking free", "the admin's bar says only the code line too");
a.w.location.hash = "#admin/inspectors";
ok(await a.until(() => text(a.d).includes("Add a sakha (property inspector)")), "admin opens the inspectors page");
ok(a.d.querySelector(".guide-box summary")?.textContent.includes("checking a new sakha") && a.d.querySelector(".guide-box").textContent.includes("police clearance") && !/eCourts|Provisional|court/i.test(a.d.querySelector(".guide-box").textContent), "the Sakhas page has its how-to steps, folded, with police clearance as the only background check");
ok(!a.d.querySelector('[name=new_status] option[value=provisional]') && !text(a.d).includes("Provisional"), "no Provisional status anywhere on the Sakhas page");
a.w.location.hash = "#admin/guide";
ok(await a.until(() => text(a.d).includes("Admin guide")), "the Admin guide page opens");
ok(["Each day", "Checking a new sakha", "Checking a place", "Giving a sakha a visit", "Codes and prices", "Keeping messages and videos working"].every((t) => text(a.d).includes(t)), "the guide has every admin how-to on one page");
const tSeed = (await admin.from("camera_tests").insert({ key_hash: "seed-" + Date.now(), name: "Anil Kumar Pal", status: "ready", storage: "s3", object_key: "phone-tests/x.mp4", mime: "video/mp4",
  started_at: new Date().toISOString(), completed_at: new Date().toISOString(), bytes: 300 * 1048576, duration_s: 610, width: 1920, height: 1080, frame_rate: 30, device: "SM-A546E, Android 14" }).select().single()).data;
a.w.location.hash = "#admin/inspectors";
ok(await a.until(() => text(a.d).includes("Add a sakha (property inspector)")), "back to the inspectors page");
{
  await a.until(() => a.d.getElementById("phone-tests"));
  const box = a.d.getElementById("phone-tests");
  const row = box && box.querySelector(`[data-test="${tSeed.id}"]`);
  ok(row && row.textContent.includes("Anil Kumar Pal") && row.textContent.includes("1920×1080") && row.textContent.includes("SM-A546E") && row.textContent.includes("10 min") && row.querySelector('[data-act="play-walk"][data-test="1"]'),
    "Sakhas lists each phone test with the applicant's name, length, resolution, phone and a Play button");
  await a.until(() => box.querySelector(".link-out input"));
  const inp = box.querySelector(".link-out input");
  const first = inp && inp.value;
  ok(inp && /phone-test\.html#s=[\w-]{30,}$/.test(first) && box.querySelector('.link-out a[href^="https://wa.me/?text="]') && box.querySelector('.link-out [data-act="copy-text"]'), "Sakhas shows one shared test link with WhatsApp and Copy");
  ok(!box.querySelector('[data-act="test-make"]'), "there's no one-time link button any more");
  const rs = box.querySelector('[data-act="test-reset"]');
  rs.click();
  ok(rs.textContent.includes("old link stops working"), "Change link asks first");
  rs.click();
  ok(await a.until(() => { const v = box.querySelector(".link-out input")?.value; return v && v !== first && /#s=[\w-]{30,}$/.test(v); }), "Change link makes a new shared link");
  const again = (await a.w.mbSupabase.functions.invoke("video-access", { body: { action: "test_share" } })).data;
  ok(again && box.querySelector(".link-out input").value.endsWith("#s=" + again.key), "the new link stays the same until changed again");
  ok(box.textContent.includes("no time limit") && !box.textContent.includes("5-minute"), "the test card says there is no time limit");
  // Delete: asks first, then deletes the file from Drive and the row.
  await admin.from("google_link").upsert({ id: 1, email: "store@example.test", refresh_token: "rt1", folder_id: "folder1",
    scopes: "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.send", connected_at: new Date().toISOString() });
  const GM = "http://127.0.0.1:9998";
  await fetch(GM + "/_reset");
  const mk = async (who, file) => (await admin.from("camera_tests").insert({ key_hash: "seed-" + who + Date.now(), name: who, status: "ready", storage: "drive", drive_file_id: file, mime: "video/mp4",
    started_at: new Date().toISOString(), completed_at: new Date().toISOString(), duration_s: 300 }).select().single()).data;
  const dA = await mk("Delete Me", "fgone1"), dB = await mk("Drive Refuses", "failfile1");
  const jpg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])], { type: "image/jpeg" });
  const tPath = `tests/${dA.id}/uitestphoto1.jpg`;
  await admin.storage.from("visit-photos").upload(tPath, jpg(), { contentType: "image/jpeg" });
  await admin.from("visit_photos").insert({ test_id: dA.id, client_id: "uitestphoto1", rec_key: dA.id, room: "Room 2", at_s: 75, path: tPath, bytes: 8, note: "Crack by the switch" });
  await admin.from("camera_tests").update({ room_marks: [{ r: "Room 1", s: 0 }, { r: "Room 2", s: 70 }] }).eq("id", dA.id);
  a.w.location.hash = "#admin"; await a.until(() => !a.d.getElementById("phone-tests"));
  a.w.location.hash = "#admin/inspectors";
  await a.until(() => a.d.querySelector(`#phone-tests [data-test="${dA.id}"]`));
  ok(await a.until(() => a.d.querySelector(`#phone-tests [data-test="${dA.id}"] .test-photos img`)), "a test's photos show under its video");
  {
    const tr = a.d.querySelector(`#phone-tests [data-test="${dA.id}"]`);
    ok(tr.textContent.includes("Room 2") && tr.textContent.includes("Crack by the switch") && tr.querySelector('[data-act="photo-jump"][data-at="75"]') && tr.querySelector('.ph-chapters [data-act="photo-jump"][data-at="70"]'),
      "grouped by room, with the note, a jump to the moment and where Room 2 starts in the video");
  }
  {
    let opened = 0; a.w.open = () => { opened++; return null; };
    a.d.querySelector(`#phone-tests [data-test="${dA.id}"] [data-act="play-walk"]`).click();
    ok(await a.until(() => a.d.querySelector(`#phone-tests [data-test="${dA.id}"] [data-drive-open]`)?.href === "https://drive.google.com/file/d/fgone1/view")
      && opened === 1 && !a.d.querySelector(`#phone-tests [data-test="${dA.id}"] video`), "a test video on Drive opens in Google Drive, with no player streaming it through our server");
  }
  const delA = a.d.querySelector(`#phone-tests [data-test="${dA.id}"] [data-act="test-del"]`);
  ok(delA && delA.textContent === "Delete", "each test video row has a Delete button");
  delA.click();
  ok(delA.textContent.includes("delete it for good") && a.d.querySelector(`#phone-tests [data-test="${dA.id}"]`).textContent.includes("deletes the video from Drive and its photos too"), "Delete asks first and says the Drive file and photos go too");
  ok((await admin.from("camera_tests").select("id").eq("id", dA.id)).data.length === 1, "nothing is deleted before the second tap");
  delA.click();
  ok(await a.until(() => !a.d.querySelector(`#phone-tests [data-test="${dA.id}"]`)), "the second tap deletes the row from the page");
  ok((await admin.from("camera_tests").select("id").eq("id", dA.id)).data.length === 0, "the test is gone from the database");
  const dl = await (await fetch(GM + "/_log")).json();
  ok(dl.some((x) => x.t === "delete" && x.file === "fgone1"), "its video file is deleted from Drive");
  ok((await admin.from("visit_photos").select("id").eq("test_id", dA.id)).data.length === 0 && !(await admin.storage.from("visit-photos").download(tPath)).data, "and its photos go too, from storage as well");
  const delB = a.d.querySelector(`#phone-tests [data-test="${dB.id}"] [data-act="test-del"]`);
  delB.click(); delB.click();
  ok(await a.until(() => !delB.disabled && delB.textContent.includes("delete it for good")), "when Drive refuses, the button comes back");
  ok(a.d.querySelector(`#phone-tests [data-test="${dB.id}"]`) && (await admin.from("camera_tests").select("id").eq("id", dB.id)).data.length === 1, "and the test stays, so no video is left behind without its row");
  await admin.from("google_link").delete().eq("id", 1);
  await admin.from("camera_tests").delete().neq("id", "00000000-0000-0000-0000-000000000000");
}
const before = a.d.querySelectorAll("form.insp-edit[data-id]").length;
const nf = [...a.d.querySelectorAll("form.insp-edit")].pop();
nf.querySelector("[name=name]").value = "R. Das";
nf.querySelector("[name=whatsapp]").value = "98300 12345";
nf.requestSubmit();
ok(await a.until(() => a.d.querySelectorAll("form.insp-edit[data-id]").length === before + 1), "admin adds an inspector");
{
  const vf = [...a.d.querySelectorAll("form.insp-edit[data-id]")].find((x) => x.querySelector("[name=name]").value === "R. Das");
  ok(vf.querySelector(".sakha-status .tag").textContent === "Applied" && !!vf.querySelector("[name=met_on]") && !!vf.querySelector("[name=police_status]") && !vf.querySelector("[name=court_clear]") && !vf.querySelector("[name=court_checked_on]"), "a new sakha starts as Applied, with the checks to fill in and no court search");
  vf.querySelector("[name=met_on]").value = "2026-11-01";
  vf.querySelector("[name=aadhaar_checked_on]").value = "2026-11-01";
  vf.querySelector("[name=aadhaar_last4]").value = "12345";
  vf.requestSubmit();
  await sleep(300);
  ok(a.d.getElementById("toast").textContent.includes("last 4 digits"), "only the last 4 Aadhaar digits are kept");
  vf.querySelector("[name=aadhaar_last4]").value = "1234";
  vf.querySelector("[name=police_status]").value = "clear";
  vf.querySelector("[name=new_status]").value = "verified";
  vf.querySelector('[data-act="sakha-status"]').click();
  await sleep(400);
  ok(a.d.getElementById("toast").textContent.includes("date the police clearance came through"), "Verified needs the date the police clearance came through");
  vf.querySelector("[name=police_verified_on]").value = "2026-11-02";
  vf.querySelector("[name=new_status]").value = "verified";
  vf.querySelector('[data-act="sakha-status"]').click();
  ok(await a.until(() => [...a.d.querySelectorAll("form.insp-edit[data-id] .sakha-status .tag")].some((t) => t.textContent === "Verified")), "admin saves the checks and sets the sakha to Verified");
  const vf2 = [...a.d.querySelectorAll("form.insp-edit[data-id]")].find((x) => x.querySelector("[name=name]").value === "R. Das");
  ok(vf2.querySelector(".sakha-status details") && vf2.querySelector(".sakha-status details").textContent.includes("Applied → Verified") && vf2.querySelector(".sakha-status details").textContent.includes("Pia Sample"),
    "the status history shows the change and who made it");
}
const lb = [...a.d.querySelectorAll('[data-act="insp-link"]')].find((x) => x.textContent === "Create phone link");
ok(lb && lb.textContent === "Create phone link" && text(a.d).includes("No link yet"), "each inspector has a Create phone link button");
lb.click();
ok(await a.until(() => (a.d.querySelector(".link-out input") || {}).value?.startsWith("http://127.0.0.1:8000/inspect.html#k=")), "admin makes the phone link, shown once");
ok(!!a.d.querySelector('.link-out a[href^="https://wa.me/919830012345?text="]'), "with a Send on WhatsApp button straight to their number");
ok(!text(a.d).includes("Telegram:"), "no Telegram line for an inspector who hasn't linked it");
ok(!!a.d.querySelector('[data-view="admin"]'), "Admin link shows in the menu for admins");
a.w.location.hash = "#admin/" + ref;
ok(await a.until(() => a.d.getElementById("report-form")), "admin opens the booking");
ok(a.d.querySelector("#sched-form .guide-box")?.textContent.includes("Giving a sakha a visit".toLowerCase()), "the Visit section has its how-to steps");
ok(text(a.d).includes("Bikash") && text(a.d).includes("Bedroom 2 damp"), "admin sees key holder and notes");
ok(a.d.querySelector(".visit-code").textContent === code && text(a.d).includes("Don't send it to the sakha or the key holder") && text(a.d).includes("Not checked in yet"), "admin sees the visit code, marked as only for the owner, and the check-in status");
ok(text(a.d).includes("Time zone America/New_York") && text(a.d).includes("Owner's time"), "admin sees the owner's time zone");
{
  const is0 = a.d.querySelector('#sched-form [name=inspector_id]');
  ok(is0.disabled && text(a.d).includes("Check the place's papers first"), "no inspector can be picked until the place is checked");
  const oldOwner = (await admin.auth.admin.createUser({ email: "ui.old@example.test", password: "Test-pass-12345", email_confirm: true })).data.user;
  const oldPl = await admin.from("properties").insert({ owner_id: oldOwner.id, label: "Old no-deed place", bedrooms: 1, bathrooms: 1, carpet_sqft: 500, pincode: "700029" }).select().single();
  await admin.from("properties").update({ ownership_status: "free_ok", kmc_assessee_no: "110100000001", tax_doc_path: "x/tax.pdf", id_doc_path: "x/id.pdf", papers_sent_at: new Date().toISOString() }).eq("id", oldPl.data.id);
  a.w.location.hash = "#admin/places";
  ok(await a.until(() => text(a.d).includes("To check") && text(a.d).includes("Flat 2C, Green Park") && text(a.d).includes("Garia house")), "the places page lists both places to check");
  {
    const oldRow = [...a.d.querySelectorAll(".insp-row")].find((x) => x.textContent.includes("Old no-deed place"));
    ok(!!oldRow && !!oldRow.querySelector(".deed-missing") && text(a.d).includes("Deed missing: ask the owner for it")
      && ![...a.d.querySelectorAll(".insp-row")].find((x) => x.textContent.includes("Flat 2C"))?.querySelector(".deed-missing"), "a place sent without a deed shows Deed missing; one with a deed doesn't");
  }
  await admin.from("properties").delete().eq("id", oldPl.data.id);
  a.w.location.hash = "#admin/place/" + firstPlace;
  ok(await a.until(() => a.d.getElementById("review-form")), "admin opens the place's checks");
  ok(text(a.d).includes("12 Lake Road, Salt Lake, Bidhannagar 700091, North 24 Parganas") && a.d.querySelector("#area-form [name=district]").value === "North 24 Parganas", "the address shows the city and district, which admin can change");
  {
    const af = a.d.getElementById("area-form");
    af.querySelector("[name=city]").value = "Salt Lake City";
    af.requestSubmit();
    ok(await a.until(() => a.d.getElementById("toast").textContent.includes("City and district saved") && a.d.getElementById("review-form") && text(a.d).includes("Salt Lake City 700091")), "admin saves a corrected city");
    const r = (await admin.from("properties").select("city, district").eq("id", firstPlace).single()).data;
    ok(r.city === "Salt Lake City" && r.district === "North 24 Parganas", "and it's kept");
  }
  ok(text(a.d).includes("How to: checking a place"), "the place page has its how-to steps");
  ok(text(a.d).includes("110123456789") && text(a.d).includes("I-04512") && text(a.d).includes("A.D.S.R. Bidhannagar") && text(a.d).includes("Passport"), "it shows the assessee number, the deed details and the ID");
  ok(a.d.querySelectorAll(".deed-pages figure").length === 2 && !!a.d.querySelector('.deed-pages img[alt="Page naming the buyers"]') && [...a.d.querySelectorAll(".deed-pages a")].some((x) => x.textContent === "Open deed first page")
    && ![...a.d.querySelectorAll("#view a")].some((x) => x.textContent === "Open the deed"), "the two deed pages show side by side: the photo inline, the PDF as a button");
  ok(text(a.d).includes("(optional, deeds from about 2000 on)") && !!a.d.querySelector("#review-form [name=deed_name_match]") && text(a.d).includes("Optional: no later deed"), "looking the deed up online is optional, and Deed names the owner has its own tick");
  ok(!!a.d.querySelector('a[href="https://wbregistration.gov.in/"]') && !!a.d.querySelector('a[href^="https://www.kmcgov.in/"]'),
    "with the files and links to the registration and KMC websites");
  ok([...a.d.querySelectorAll("#view a")].some((x) => x.textContent === "Open the electricity bill") && text(a.d).includes("CESC consumer number 12345678901") && text(a.d).includes("Assessee number 110123456789"),
    "it shows the electricity bill with its consumer number, and the municipality with the holding number");
  ok(text(a.d).includes("KMC tax record (a name check)") && text(a.d).includes("Electricity bill (the address check)") && !!a.d.querySelector("#review-form [name=bill_match]") && text(a.d).includes("Tax record names the owner"),
    "the tax record is a name check, the electricity bill is the address check, with a tick for each");
  ok(text(a.d).includes("Bikash") && text(a.d).includes("pay_ui1"), "it names the key holder for the call and the payment to match");
  const rf = a.d.getElementById("review-form"), btn = (v) => rf.querySelector(`button[value="${v}"]`);
  btn("verified").click();
  ok(await a.until(() => a.d.getElementById("toast").textContent.includes("Tick these first: Deed names the owner")), "Fully verified needs the checks ticked");
  ["deed_name_match", "kmc_match", "id_match", "call_done"].forEach((k) => (rf.querySelector(`[name=${k}]`).checked = true));
  rf.querySelector("[name=name_on_id]").value = "Pia Sample";
  rf.querySelector("[name=name_on_deed]").value = "Pia Sample";
  rf.querySelector("[name=name_on_tax]").value = "Pia Sample";
  a.d.getElementById("toast").textContent = "";
  btn("verified").click();
  ok(await a.until(() => a.d.getElementById("toast").textContent.includes("Tick Electricity bill matches first")), "with an electricity bill sent, it has to be ticked too");
  rf.querySelector("[name=bill_match]").checked = true;
  rf.querySelector("[name=call_note]").value = "Spoke to Bikash, the caretaker.";
  btn("verified").click();
  ok(await a.until(() => a.d.querySelector("#review-form h3 + .tag, #review-form .tag") && text(a.d).includes("Papers sent → Fully verified")), "admin ticks the checks, writes the names and sets the place Fully verified, with the change in its history");
  const rvRow = (await admin.from("ownership_reviews").select("*").eq("property_id", firstPlace).single()).data;
  ok(rvRow.deed_name_match && !rvRow.deed_found && rvRow.call_done && rvRow.call_note === "Spoke to Bikash, the caretaker." && rvRow.decision === "verified", "the checks are kept with the decision");
  a.w.location.hash = "#admin/" + ref;
  ok(await a.until(() => a.d.getElementById("report-form") && !a.d.querySelector('#sched-form [name=inspector_id]').disabled), "back on the booking, the inspector can now be picked");
  ok(a.d.querySelector(".safe-grid .tag").textContent === "Fully verified", "the booking shows the place is fully verified");
}
ok(text(a.d).includes("Owner paid₹750") && text(a.d).includes("Sakha's pay₹500") && text(a.d).includes("1st inspection, launch offer"), "admin sees price, visit number and inspector pay");
const of = a.d.getElementById("onsite-form");
of.querySelector('[name=bathrooms]').value = "3";
of.querySelector('[name=sqft]').value = "1100";
of.requestSubmit();
ok(await a.until(() => text(a.d).includes("After the on-site count") && text(a.d).includes("No difference")), "on-site count on an introductory visit: no difference");
const sf = a.d.getElementById("sched-form");
sf.querySelector('[name=status]').value = "visited";
const isel = sf.querySelector('[name=inspector_id]');
ok(!sf.querySelector('[name=supervised_by]') && !text(a.d).includes("live call for the whole visit"), "no supervised-visit field: only police-cleared sakhas go");
isel.value = (await admin.from("inspector_contacts").select("inspector_id").eq("whatsapp", "98300 12345").single()).data.inspector_id;
sf.querySelector('[name=status]').value = "scheduled";
sf.querySelector('[name=visit_at]').value = "2027-01-10T10:30";
sf.querySelector('[name=live_link]').value = "https://meet.google.com/abc-defg-hij";
sf.requestSubmit();
ok(await a.until(() => text(a.d).includes("Visit scheduled") && a.d.querySelector('#sched-form [name=visit_at]').value === "2027-01-10T10:30"), "admin assigns the inspector, the exact time and a live link");
ok(await a.until(() => a.d.querySelector('#wa-visit textarea')), "the booking page shows the WhatsApp message for the inspector");
{
  const wm = a.d.querySelector('#wa-visit textarea').value, wl = a.d.querySelector('#wa-visit a.btn-primary').getAttribute("href");
  ok(wm.includes("New visit") && wm.includes("IST") && wm.includes("Bikash") && wm.includes("What to film") && wm.includes("Type it on your page to unlock recording")
    && wm.includes("http://127.0.0.1:8000/inspect.html#k="), "the message has the time, keys, what to film and their page link: " + wm);
  ok(wl.startsWith("https://wa.me/919830012345?text=") && decodeURIComponent(wl.split("text=")[1]) === wm, "Send on WhatsApp opens their chat with that message ");
  ok(!wm.includes(code), "the visit code itself stays off the inspector's WhatsApp");
  ok(wm.includes("Call at the door (Google Meet): https://meet.google.com/abc-defg-hij") && wm.includes("show the owner your face and ID card. The owner reads you the visit code"),
    "the inspector's message has the call at the door and its Meet link");
  const [, kt] = a.d.querySelectorAll('#wa-visit textarea'), kl = a.d.querySelectorAll('#wa-visit a.btn-primary')[1];
  ok(kt && kt.value.includes("Hello Bikash") && kt.value.includes("our sakha (property inspector) R. Das") && kt.value.includes("Sakha: R. Das, 98300 12345") && kt.value.includes("with the keys"),
    "the key holder gets their own message: when, the inspector and their number: " + (kt && kt.value));
  ok(kt && !kt.value.includes(code) && !/visit code/i.test(kt.value), "the visit code stays out of the key holder's message");
  ok(!kt.value.includes("meet.google.com"), "the Meet link stays out of the key holder's message");
  ok(kl && kl.getAttribute("href").startsWith("https://wa.me/919830000000?text=") && decodeURIComponent(kl.getAttribute("href").split("text=")[1]) === kt.value, "and its Send on WhatsApp opens the key holder's chat");
  ok(!text(a.d).includes("Send it to Bikash") && !text(a.d).includes("their WhatsApp message below has it"), "the admin page no longer says to send the code to the key holder");
  // Bengali: each card has its own English / বাংলা choice, and Send follows it.
  const bnRadio = (id) => a.d.querySelector(`[data-wa="${id}"] input[value="bn"]`);
  ok(bnRadio("insp") && bnRadio("kt"), "both messages offer English and বাংলা");
  bnRadio("kt").checked = true; bnRadio("kt").dispatchEvent(new a.w.Event("change", { bubbles: true }));
  const ktb = a.d.querySelector('[data-wa="kt"] textarea').value, klb = a.d.querySelector('[data-wa="kt"] a[data-wa-send]').getAttribute("href");
  ok(ktb.includes("নমস্কার Bikash") && ktb.includes("আমাদের সখা (প্রপার্টি ইন্সপেক্টর) R. Das") && ktb.includes("সখা: R. Das") && !ktb.includes("ইন্সপেক্টর:") && ktb.includes("রবিবার, ১০ জানুয়ারি, সকাল ১০:৩০") && ktb.includes("R. Das, 98300 12345") && ktb.includes("চাবি নিয়ে")
    && !ktb.includes(code) && !ktb.includes("কোড"), "the key holder's Bengali message has the time in Bengali, the inspector, no code: " + ktb);
  ok(decodeURIComponent(klb.split("text=")[1]) === ktb && klb.startsWith("https://wa.me/919830000000?text="), "and Send sends the Bengali text");
  ok(a.d.querySelector('[data-wa="insp"] textarea').value.includes("New visit"), "the inspector's message stays in English until you switch it");
  bnRadio("insp").checked = true; bnRadio("insp").dispatchEvent(new a.w.Event("change", { bubbles: true }));
  const ib = a.d.querySelector('[data-wa="insp"] textarea').value;
  ok(ib.includes("নতুন ভিজিট") && ib.includes("কবে: রবিবার") && ib.includes("কী ভিডিও করবেন") && ib.includes("inspect.html#k=") && !ib.includes(code),
    "the inspector's Bengali message has the time, what to film and their page link, no code: " + ib);
  ok(ib.includes("দরজায় ছোট্ট কল (Google Meet): https://meet.google.com/abc-defg-hij"), "the Bengali message has the call at the door too");
  ok(a.w.localStorage.getItem("mb-wa-lang-kt") === "bn", "the language choice is remembered for next time");
}
let sch = await page("#booking/" + ref, true);
ok(await sch.until(() => text(sch.d).includes("R. Das") && text(sch.d).includes("✓ Verified") && !text(sch.d).includes("Police")), "owner sees the inspector as Verified, with no police claim");
ok(await sch.until(() => sch.d.querySelector(".insp-card .sakha-stat")?.textContent.includes("New sakha")), "and that they're a new sakha with no reviews yet: " + sch.d.querySelector(".insp-card .sakha-stat")?.textContent);
ok(text(sch.d).includes("10:30 am IST") && text(sch.d).includes("12 am New York time") && sch.d.querySelector('#door-card a.btn[href^="https://meet.google.com/"]').textContent === "Join meeting" && text(sch.d).includes("read this code out to them") && text(sch.d).includes("The call takes a minute"), "owner sees the time in IST and New York, and Join meeting next to their code: " + text(sch.d).slice(0, 400));
ok(!text(sch.d).includes("Add the papers for this place") && !text(sch.d).includes("We send your sakha (property inspector) once"), "no papers reminder once they're checked");
// The door check: 5 wrong codes lock it; the admin sees it, unlocks it, or checks the inspector in
await admin.from("bookings").update({ door_code_tries: 5, door_code_locked_at: new Date().toISOString() }).eq("ref", ref);
a.w.location.hash = "#admin";
ok(await a.until(() => text(a.d).includes("Visit code locked on a visit") && a.d.querySelector(`a[href="#admin/${ref}"]`)), "admin home flags a visit whose code is locked");
a.w.location.hash = "#admin/" + ref;
ok(await a.until(() => text(a.d).includes("Locked after 5 wrong codes") && a.d.querySelector('[data-act="door-unlock"]')), "the booking says it's locked, with Let them try again");
a.d.querySelector('[data-act="door-unlock"]').click();
ok(await a.until(() => text(a.d).includes("Not checked in yet") && !a.d.querySelector('[data-act="door-unlock"]')), "admin unlocks it");
const dAdm = a.d.querySelector('[data-act="door-admin"]');
dAdm.click();
ok(dAdm.textContent === "Yes, I've seen them at the door", "checking them in yourself asks to confirm");
dAdm.click();
ok(await a.until(() => a.d.getElementById("sched-form") && text(a.d).includes("(by an admin)")), "admin checks the inspector in for the owner");
sch.w.close(); sch = await page("#booking/" + ref, true);
ok(await sch.until(() => text(sch.d).includes("Checked in") && text(sch.d).includes("checked in at the door by mamaBARI") && !sch.d.querySelector(".visit-code")), "the owner sees the inspector was checked in, and by whom");
const sf2 = a.d.getElementById("sched-form");
sf2.querySelector('[name=status]').value = "visited";
sf2.requestSubmit();
ok(await a.until(() => a.d.getElementById("sched-form") && text(a.d).includes("Visited")), "admin marks visited");

// A walkthrough recorded on the inspector's phone (the upload itself is covered by inspect-test.mjs)
const bRow = (await admin.from("bookings").select("id, inspector_id").eq("ref", ref).single()).data;
const vKey = `visits/${bRow.id}/ui-test.mp4`;
await admin.storage.from("visit-videos").upload(vKey, new Blob([new Uint8Array(2048)], { type: "video/mp4" }), { contentType: "video/mp4" });
await admin.from("visit_videos").insert({ booking_id: bRow.id, inspector_id: bRow.inspector_id, object_key: vKey, mime: "video/mp4", status: "ready",
  bytes: 2048, duration_s: 640, started_at: "2027-01-10T05:02:00Z", ended_at: "2027-01-10T05:12:40Z", start_lat: 22.58, start_lng: 88.41, start_accuracy_m: 8,
  end_lat: 22.5801, end_lng: 88.4101, completed_at: new Date().toISOString() });
// Photos the sakha took while recording (taking them is covered by inspect-test.mjs)
const vRow = (await admin.from("visit_videos").select("id").eq("booking_id", bRow.id).single()).data;
await admin.from("visit_videos").update({ rec_key: "rec-ui-1", room_marks: [{ r: "Entrance", s: 0 }, { r: "Bedroom 2", s: 95 }, { r: "Kitchen", s: 300 }] }).eq("id", vRow.id);
const phIds = {};
for (const [cid, room, kind, at, note] of [["uiph-damp", "Bedroom 2", "photo", 120, "Damp above the window"], ["uiph-meter", "Kitchen", "meter", 310, null], ["uiph-extra", "Kitchen", "photo", 330, null], ["uiph-del", "Entrance", "photo", 20, null]]) {
  const path = `visits/${bRow.id}/${cid}.jpg`;
  await admin.storage.from("visit-photos").upload(path, new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 5])], { type: "image/jpeg" }), { contentType: "image/jpeg" });
  phIds[cid] = (await admin.from("visit_photos").insert({ booking_id: bRow.id, inspector_id: bRow.inspector_id, client_id: cid, rec_key: "rec-ui-1", room, kind, at_s: at, path, bytes: 5, note }).select().single()).data.id;
}
const av = await page("#admin/" + ref, true);
ok(await av.until(() => text(av.d).includes("Walkthrough recordings") && text(av.d).includes("Uploaded") && av.d.querySelector('a[href="https://www.google.com/maps?q=22.580000,88.410000"]')), "admin sees the recording with its phone time, our time and a map link");
ok(text(av.d).includes("11 min") && text(av.d).includes("from start") && text(av.d).includes("The owner can already watch it"), "with its length and how far the phone moved");
{
  ok(await av.until(() => av.d.querySelector("#photos-admin .ph img")), "admin sees the photos from the visit");
  const pc = av.d.getElementById("photos-admin");
  {
    const mc = pc.querySelector(".meter-check");
    ok(!!mc && mc.closest(".ph-room").textContent.includes("Meter reading") && mc.textContent.includes("12345678901") && mc.textContent.includes("CESC"),
      "beside the meter reading photo, the consumer number from the electricity bill");
    const box = mc.querySelector('[data-act="meter-match"]');
    ok(!box.disabled && !box.checked, "with a tick for the admin, not ticked yet");
    box.checked = true; box.dispatchEvent(new av.w.Event("change", { bubbles: true }));
    await av.until(() => av.d.getElementById("toast").textContent.includes("meter matches"));
    ok((await admin.from("bookings").select("meter_match").eq("ref", ref).single()).data.meter_match === true, "ticking it saves that the meter matches the bill");
  }
  const rooms = [...pc.querySelectorAll(".ph-room > div:first-child > b")].map((x) => x.textContent);
  ok(rooms.includes("Bedroom 2") && rooms.includes("Kitchen") && /Meter reading$/.test(rooms[rooms.length - 1]), "grouped by room, with meter readings last under their own name: " + rooms.join(", "));
  ok(pc.textContent.includes("Damp above the window") && pc.querySelector('[data-act="photo-jump"][data-at="120"]')?.textContent.includes("2:00"), "each photo shows its note and the moment in the video");
  ok(await av.until(() => av.d.querySelector('#walk-admin .ph-chapters [data-at="95"]')?.textContent.includes("Bedroom 2 1:35")), "the recording lists where each room starts");
  pc.querySelector('[data-act="photo-jump"][data-at="120"]').click();
  ok(await av.until(() => av.d.querySelector('#walk-admin [data-rec="rec-ui-1"] video')), "▶ on a photo opens its recording, to play from that moment");
  const del = pc.querySelector(`[data-photo="${phIds["uiph-del"]}"] [data-act="photo-del"]`);
  del.click();
  ok(del.textContent.includes("Yes, delete") && (await admin.from("visit_photos").select("id").eq("id", phIds["uiph-del"])).data.length === 1, "deleting a photo asks first");
  del.click();
  ok(await av.until(() => !pc.querySelector(`[data-photo="${phIds["uiph-del"]}"]`)), "the second tap takes it off the page");
  ok((await admin.from("visit_photos").select("id").eq("id", phIds["uiph-del"])).data.length === 0 && !(await admin.storage.from("visit-photos").download(`visits/${bRow.id}/uiph-del.jpg`)).data, "and deletes it from storage too");
}
av.w.close();
const ow = await page("#booking/" + ref, true);
ok(await ow.until(() => ow.d.querySelector(".walk-card [data-act=play-walk]")), "owner sees the walkthrough before any report is written");
ow.d.querySelector(".walk-card [data-act=play-walk]").click();
ok(await ow.until(() => (ow.d.querySelector(".walk-card video") || {}).src?.includes("X-Amz-Signature")), "owner plays it with a private, signed link");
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
{
  // (The owner here is also the admin; backend-test.mjs checks that owners see only attached photos.)
  await admin.from("bookings").update({ sakha_dust: [{ room: "Bedroom 1", level: 1 }, { room: "Kitchen", level: 3 }] }).eq("id", bRow.id);
  const ap = await page("#admin/" + ref, true);
  await ap.until(() => ap.d.querySelector("#photos-admin .ph img") && ap.d.querySelectorAll("#findings .f-row").length === 2);
  const drows = ap.d.querySelectorAll("#dust-rows .d-row");
  ok(drows.length === 2 && drows[1].querySelector(".d-room").value === "Kitchen" && drows[1].querySelector(".d-level").value === "3" && text(ap.d).includes("Filled in from what the sakha marked"),
    "the report editor starts the dust ratings from what the sakha marked");
  drows[1].querySelector(".d-level").value = "2";
  ap.d.querySelector('[data-act="add-dust"]').click();
  const nd = [...ap.d.querySelectorAll("#dust-rows .d-row")].pop();
  nd.querySelector(".d-room").value = "Bathroom"; nd.querySelector(".d-level").value = "3";
  ap.d.querySelector(`#photos-admin [data-photo="${phIds["uiph-damp"]}"] [data-act="photo-attach"]`).click();
  const pick = ap.d.querySelector(`#photos-admin [data-photo="${phIds["uiph-damp"]}"] .ph-pick`);
  ok(pick && pick.textContent.includes("1. Bedroom 2: damp patch, north wall") && pick.textContent.includes("New finding from this photo"), "Attach to a finding lists the report's findings, or makes a new one");
  pick.querySelector('[data-row="0"]').click();
  ok(ap.d.querySelectorAll("#findings .f-row")[0].querySelector(".f-photos img"), "the photo shows under that finding");
  ap.d.querySelector(`#photos-admin [data-photo="${phIds["uiph-meter"]}"] [data-act="photo-attach"]`).click();
  ap.d.querySelector(`#photos-admin [data-photo="${phIds["uiph-meter"]}"] [data-row="new"]`).click();
  const fr = ap.d.querySelectorAll("#findings .f-row");
  ok(fr.length === 3 && fr[2].querySelector(".f-t").value.startsWith("Meter") && fr[2].querySelector(".f-photos img"), "a new finding can start from a photo");
  fr[2].querySelector(".f-t").value = "Meter reads 04512 units";
  fr[2].querySelector(".f-s").value = "ok";
  ap.d.querySelector('#report-form [data-publish="1"]').click();
  const saved = await (async () => { for (let i = 0; i < 80; i++) { const r = (await admin.from("reports").select("findings").eq("booking_id", bRow.id).single()).data; if (r.findings.length === 3) return r; await sleep(100); } })();
  ok(saved && saved.findings[0].p?.[0] === phIds["uiph-damp"] && saved.findings[2].p?.[0] === phIds["uiph-meter"] && !saved.findings[1].p, "publishing saves which photo goes with which finding");
  const sd = (await admin.from("reports").select("dust").eq("booking_id", bRow.id).single()).data.dust;
  ok(JSON.stringify(sd) === JSON.stringify([{ room: "Bedroom 1", level: 1 }, { room: "Kitchen", level: 2 }, { room: "Bathroom", level: 3 }]), "publishing saves the checked dust ratings: " + JSON.stringify(sd));
  const o2 = await page("#booking/" + ref, true);
  ok(await o2.until(() => o2.d.querySelectorAll(".f-thumbs img").length === 2), "the owner's report shows each photo under its finding");
  ok(text(o2.d).includes("Dust in each room") && text(o2.d).includes("Kitchen: Some dust (2 of 3)") && text(o2.d).includes("Bathroom: Heavy dust (3 of 3)"), "the owner's report shows the dust in each room");
  ap.w.close(); o2.w.close();
}
// Feedback on the sakha: a pop-up a moment after the report opens, stars first, then what went well
ok(await own.until(() => own.d.getElementById("fb-form") && own.d.getElementById("sheet-bg").classList.contains("open"), 6000), "a feedback pop-up opens once the report is there");
const fbf = own.d.getElementById("fb-form");
ok(fbf.textContent.includes("How was your visit with R. Das?") && fbf.textContent.includes("Optional") && !own.d.getElementById("fb-more").classList.contains("open")
  && fbf.querySelector('[data-act="fb-send"]').disabled, "it asks about the sakha by name, says it's optional, and starts with just the stars");
fbf.querySelectorAll(".star-pick button")[3].click();
ok(own.d.getElementById("fb-more").classList.contains("open") && own.d.getElementById("fb-word").textContent === "Very good" && fbf.querySelectorAll(".star-pick button.on").length === 4
  && !fbf.querySelector('[data-act="fb-send"]').disabled, "tapping 4 stars lights them, says Very good and shows what went well");
fbf.querySelector('input[name=liked][value=on_time]').checked = true;
fbf.querySelector('input[name=liked][value=thorough]').checked = true;
ok(fbf.textContent.includes("Other owners who get R. as their sakha will see your stars and this note, but not your name."), "the form says other owners will see the note, without the owner's name");
fbf.querySelector("[name=comment]").value = "Very careful with the damp wall.";
fbf.querySelector('[data-act="fb-send"]').click();
ok(await own.until(() => !own.d.getElementById("sheet-bg").classList.contains("open") && own.d.getElementById("fb-card")?.textContent.includes("You rated R. Das")), "sending closes it and the report shows the rating");
ok(own.d.getElementById("fb-card").textContent.includes("Other owners of R. Das can see this note, without your name."), "the owner's own card says others can see the note");
const fbDb = (await admin.from("sakha_feedback").select("*").eq("booking_id", bRow.id).single()).data;
ok(fbDb?.stars === 4 && fbDb.liked.sort().join() === "on_time,thorough" && fbDb.comment === "Very careful with the damp wall.", "the rating is saved with what went well and the note");
const rated = await page("#booking/" + ref, true);
await rated.until(() => text(rated.d).includes("Mostly fine"));
await sleep(2000);
ok(!rated.d.getElementById("sheet-bg").classList.contains("open"), "once rated, the pop-up doesn't come back");
const adm2 = await page("#admin/" + ref, true);
ok(await adm2.until(() => text(adm2.d).includes("Owner's feedback on the sakha") && text(adm2.d).includes("Very good") && text(adm2.d).includes("Went well: On time, Thorough")), "the admin sees the owner's feedback on the booking");
ok(await adm2.until(() => adm2.d.querySelector("#sakha-pick-card .sakha-mini")?.textContent.includes("4.0") && adm2.d.querySelector("#sakha-pick-card").textContent.includes("1 visit done")
  && adm2.d.querySelector("#sakha-pick-card").textContent.includes("Owners liked: On time, Thorough")), "the sakha card on the booking shows their stars, visits and what owners liked: " + adm2.d.querySelector("#sakha-pick-card")?.textContent);
const optTxt = [...adm2.d.querySelectorAll('#sched-form [name=inspector_id] option')].map((o) => o.textContent);
ok(optTxt.some((t) => t.includes("R. Das") && t.includes("★4.0") && t.includes("1 done")), "the sakha list shows stars and visits too: " + optTxt.join(" | "));
const newOpt = [...adm2.d.querySelectorAll('#sched-form [name=inspector_id] option')].find((o) => o.value && !o.textContent.includes("R. Das"));
if (newOpt) {
  const sel = adm2.d.querySelector('#sched-form [name=inspector_id]'); sel.value = newOpt.value; sel.dispatchEvent(new adm2.w.Event("change"));
  ok(await adm2.until(() => adm2.d.querySelector("#sakha-pick-card").textContent.includes("New sakha") && adm2.d.querySelector("#sakha-pick-card").textContent.includes("no reviews yet")), "a new sakha's card says New sakha, no reviews yet");
}
adm2.w.location.hash = "#admin/inspectors";
ok(await adm2.until(() => text(adm2.d).includes("Owner reviews (1)") && text(adm2.d).includes("Very careful with the damp wall.")), "the Sakhas page shows each sakha's stars and owner reviews");
ok(text(adm2.d).includes("Other owners of this sakha see it, without the owner's name.") && !!adm2.d.querySelector('[data-act="fb-hide"][data-hide="1"]'), "the admin sees the note is shared and can hide it");
ok(adm2.d.querySelectorAll(".aadhaar-box").length >= 1 && text(adm2.d).includes("Aadhaar card") && text(adm2.d).includes("Only admins can see it.")
  && adm2.d.querySelector('.aadhaar-box [name=aadhaar_card]').accept.includes("application/pdf") && adm2.d.querySelector('.aadhaar-box [name=aadhaar_card]').accept.includes("image/jpeg"), "each sakha has a private place for their Aadhaar card, as a PDF or a photo");
{
  const tmp = (await admin.from("inspectors").insert({ name: "UI Throwaway" }).select().single()).data;
  adm2.w.location.hash = "#admin"; await sleep(300); adm2.w.location.hash = "#admin/inspectors";
  await adm2.until(() => adm2.d.querySelector(`form.insp-edit[data-id="${tmp.id}"]`));
  const tf = adm2.d.querySelector(`form.insp-edit[data-id="${tmp.id}"]`);
  ok(!!tf && tf.querySelector(".sakha-delete").textContent.includes("This can't be undone") && tf.querySelector(".sakha-delete").textContent.includes("nothing of theirs is kept"), "each sakha has a delete option that says what it does");
  tf.querySelector("[name=delete_name]").value = "UI Throw";
  tf.querySelector('[data-act="sakha-delete"]').click();
  await sleep(500);
  ok(!!(await admin.from("inspectors").select("id").eq("id", tmp.id).maybeSingle()).data, "a name that doesn't match deletes nothing");
  tf.querySelector("[name=delete_name]").value = "UI Throwaway";
  tf.querySelector('[data-act="sakha-delete"]').click();
  await adm2.until(() => text(adm2.d).includes("UI Throwaway is deleted."));
  await adm2.until(() => adm2.d.querySelector("form.insp-edit[data-id]") && !adm2.d.querySelector(`form.insp-edit[data-id="${tmp.id}"]`));
  ok(!(await admin.from("inspectors").select("id").eq("id", tmp.id).maybeSingle()).data && !adm2.d.querySelector(`form.insp-edit[data-id="${tmp.id}"]`), "typing the name deletes the sakha and takes them off the page");
}
const rdf = own.d.getElementById("redo-form");
ok(!!rdf, "owner can ask for a free redo on a new report");
rdf.querySelector("[name=note]").value = "Second balcony not filmed";
rdf.requestSubmit();
ok(await own.until(() => text(own.d).includes("You asked for a free redo")), "redo asked for and shown");
// Repairs: urgency and trade on the item to watch, an interest button, and a beta quote email
ok(text(own.d).includes("Keep an eye on it · usually a waterproofing specialist"), "the item to watch shows how urgent it is and who usually fixes it");
const wantBtns = own.d.querySelectorAll('[data-act="want-fix"]');
ok(wantBtns.length === 1 && wantBtns[0].textContent.includes("I'd want mamaBARI to fix this"), "only the item to watch has the interest button");
wantBtns[0].click();
ok(await own.until(() => text(own.d).includes("You'd want us to fix this. We don't offer repairs yet")), "a tap is noted, and the owner is told repairs aren't offered yet");
const { data: riu } = await admin.from("repair_interest").select("*").eq("item_text", "Bedroom 2: damp patch, north wall");
ok(riu?.length === 1 && riu[0].trade === "waterproofing", "the tap is saved with its trade");
const qcard = own.d.getElementById("quote-card");
ok(qcard && qcard.textContent.includes("Get repair quotations") && qcard.textContent.includes("Beta") && !own.d.getElementById("q-body"), "the beta quote request shows on the report as a button");
qcard.querySelector('[data-act="quote-open"]').click();
ok(await own.until(() => own.d.getElementById("sheet-bg").classList.contains("open") && own.d.getElementById("quote-form")), "it opens a pop-up form on the site");
const qform = own.d.getElementById("quote-form"), qbody = own.d.getElementById("q-body");
ok(qbody.value.includes("Please send me a quotation") && qbody.value.includes("1. Bedroom 2: damp patch, north wall") && qbody.value.includes(ref), "the message lists the item and the booking ref");
ok(qform.textContent.includes("mamaBARI repair quote request: " + ref) && !/\+repairs@/.test(qform.textContent) && qform.textContent.includes("ui.owner@example.test"), "it shows the subject and where replies go, not the repairs address");
qbody.value = qbody.value.replace("Hello,", "Hello there,"); qbody.dispatchEvent(new own.w.Event("input"));
qform.querySelector('[data-act="quote-send"]').click();
ok(await own.until(() => !own.d.getElementById("sheet-bg").classList.contains("open") && own.d.getElementById("toast").textContent.includes("you’ll get a copy by email")), "sending closes the pop-up and says a copy is coming");
const { data: qrs } = await admin.from("repair_quote_requests").select("*");
ok(qrs?.length === 1 && qrs[0].body.includes("Hello there,") && qrs[0].items[0].k === "waterproofing" && qrs[0].subject === "mamaBARI repair quote request: " + ref, "the owner's edited request is saved to be emailed");
ok((await admin.from("notifications").select("kind").eq("kind", "repair_quote")).data.length === 1, "and queued");
a.w.location.hash = "#admin";
ok(await a.until(() => text(a.d).includes("Repairs (1 quote request)")), "admin home shows the quote request");
a.w.location.hash = "#admin/repairs";
ok(await a.until(() => a.d.querySelector('[data-trade="waterproofing"]') && a.d.querySelector(".quote-req") && text(a.d).includes("Bedroom 2: damp patch, north wall")), "admin sees interest by trade and the quote request");
const qa = a.d.getElementById("quote-addr");
qa.querySelector("[name=quote_email]").value = "quotes@example.test";
qa.requestSubmit();
ok(await a.until(async () => true) && await (async () => { for (let k = 0; k < 40; k++) { const r = (await admin.from("pricing_settings").select("quote_email").eq("id", 1).single()).data; if (r.quote_email === "quotes@example.test") return true; await sleep(100); } return false; })(), "the admin changes where quote requests go");
own = await page("#booking/" + ref, true);
ok(await own.until(() => own.d.getElementById("quote-card") && (text(own.d).includes("You asked for a quotation on") || text(own.d).includes("Sending your request from"))), "the owner's report shows the earlier request");
own.w.location.hash = "#home";
ok(await own.until(() => text(own.d).includes("1 thing needs attention") && text(own.d).includes("Bedroom 2: damp patch")), "home shows the condition from the latest report");
own.w.location.hash = "#account";
await own.until(() => own.d.getElementById("acct-form"));
own.d.querySelector('#acct-form [name=lives_in]').value = "New Jersey, USA";
own.d.getElementById("acct-form").requestSubmit();
ok(await own.until(() => own.d.getElementById("s-loc").textContent === "Lives in New Jersey, USA"), "account details save and show in the sidebar");

// 6. Admin pricing page: edit a rate, add one.
a.w.location.hash = "#admin/pricing";
ok(await a.until(() => a.d.getElementById("settings-form") && a.d.querySelector('[data-pin="700091"]')), "admin opens prices and area rates");
ok(a.d.querySelector('#settings-form [name=intro_price]').value === "1499" && a.d.querySelector('#settings-form [name=band1_lakh]').value === "50", "settings show ₹1,499 and the ₹50 lakh step");
ok(text(a.d).includes("How to: codes and prices"), "Prices has its how-to steps");
ok(a.d.querySelector('#settings-form [name=first_price]').value === "750" && a.d.querySelector('#settings-form [name=first_offer]').checked, "settings show the launch offer on at ₹750");
ok(a.d.querySelector('#settings-form [name=inspector_pay]').value === "500" && !a.d.querySelector('#settings-form [name=inspector_pct]'), "Prices shows the sakha's fixed ₹500 per visit, not a share");
{
  const sf = a.d.getElementById("settings-form");
  sf.querySelector("[name=inspector_pay]").value = "600";
  sf.dispatchEvent(new a.w.Event("submit", { bubbles: true, cancelable: true }));
  ok(await a.until(async () => (await admin.from("pricing_settings").select("inspector_pay_paise").eq("id", 1).single()).data?.inspector_pay_paise === 60000), "admin changes the sakha's pay per visit");
  await admin.from("pricing_settings").update({ inspector_pay_paise: 50000 }).eq("id", 1);
}
const rr = a.d.querySelector('[data-pin="700091"]');
rr.querySelector('[name=rate]').value = "16000";
rr.querySelector('[data-act="rate-save"]').click();
await sleep(800);
const ra = a.d.getElementById("rate-add");
ra.querySelector('[name=pincode]').value = "700028"; ra.querySelector('[name=locality]').value = "Dum Dum"; ra.querySelector('[name=rate]').value = "7000";
ra.requestSubmit();
ok(await a.until(() => a.d.querySelector('[data-pin="700028"]')), "admin adds a pin code rate");
const { data: rates } = await admin.from("area_rates").select("*").in("pincode", ["700091", "700028"]);
ok(rates.find((x) => x.pincode === "700091").rate_per_sqft === 16000 && rates.length === 2, "rate edits are saved");

// The setup page: Google, Telegram and the list of messages sent
a.w.location.hash = "#admin/setup";
ok(await a.until(() => text(a.d).includes("Setup and messages") && text(a.d).includes("Sakha messages: Telegram")), "admin opens Setup and messages");
ok(text(a.d).includes("How to: keeping messages and videos working"), "Setup has its how-to steps");
{
  const hf = a.d.getElementById("help-form");
  hf.querySelector("[name=help_phone]").value = "+91 98300 55555";
  hf.dispatchEvent(new a.w.Event("submit", { bubbles: true, cancelable: true }));
  ok(await a.until(async () => (await admin.from("pricing_settings").select("help_phone").eq("id", 1).single()).data?.help_phone === "+91 98300 55555"), "admin saves the sakhas' help number on Setup");
}
ok(await a.until(() => text(a.d).includes("Recent messages") && (a.d.querySelector('[data-act="setup-google"]') || text(a.d).includes("Waiting for the Google client secret"))), "the setup page shows how Google is connected, and the recent messages");

// 7. Codes for a free first inspection, with the launch price off as it is live.
await admin.from("pricing_settings").update({ first_offer: false }).eq("id", 1);
a.w.location.hash = "#admin/pricing";
ok(await a.until(() => a.d.getElementById("code-add")), "the Prices page has the codes card");
const ca = a.d.getElementById("code-add");
ca.querySelector("[name=code]").value = "launch ui";
ca.querySelector("[name=max_uses]").value = "5";
ca.requestSubmit();
ok(await a.until(() => a.d.querySelector('[data-code="LAUNCHUI"]') && text(a.d).includes("Used 0 of 5")), "admin adds a code and sees its uses");
const email2 = "ui.owner2@example.test";
await admin.auth.admin.createUser({ email: email2, password: "Test-pass-12345", email_confirm: true, user_metadata: { full_name: "Rina Das" } });
const c2 = createClient("http://127.0.0.1:54321", ANON, { auth: { persistSession: false } });
const { data: sess2 } = await c2.auth.signInWithPassword({ email: email2, password: "Test-pass-12345" });
await c2.rpc("accept_owner_terms", { p_version: "owner-2026-12-29" });
const pl2 = (await c2.from("properties").insert({ label: "Rina's flat", bedrooms: 2, bathrooms: 1, carpet_sqft: 800, pincode: "700028" }).select().single()).data;
const paths2 = {};
for (const k of ["deed", "tax", "id", "bill", "deednames"]) {
  paths2[k] = `${sess2.user.id}/${pl2.id}/${Date.now()}-${k}.pdf`;
  await c2.storage.from("ownership-docs").upload(paths2[k], new Blob([new Uint8Array(200)], { type: "application/pdf" }), { contentType: "application/pdf" });
}
await c2.rpc("submit_ownership", { p_property: pl2.id, p_municipality: "kmc", p_municipality_other: null, p_holding: "4404 5678 9012", p_bill_path: paths2.bill, p_consumer_no: "98765432101", p_supplier: "cesc", p_deed_no: "I-1", p_deed_year: 2015, p_deed_office: "A.D.S.R. Alipore",
  p_deed_path: paths2.deed, p_tax_path: paths2.tax, p_id_path: paths2.id, p_id_kind: "passport", p_extra_path: null, p_declare: true, p_deed_names_path: paths2.deednames });
await admin.from("properties").update({ ownership_status: "free_ok" }).eq("id", pl2.id);   // checked for the free visit
const q2 = await page("#book/inspection", true, sess2);
const pb2 = () => q2.d.getElementById("price-box").textContent.replace(/\s+/g, " ");
ok(await q2.until(() => q2.d.getElementById("book-form") && pb2().includes("Pay ₹1,499")), "with the launch price off, a first inspection is ₹1,499: " + (q2.d.getElementById("price-box")?.textContent.replace(/\s+/g, " ").slice(0, 160) ?? ""));
ok(pb2().includes("Have a code?") && !pb2().includes("₹750"), "the price box offers a code box and no ₹750");
q2.d.getElementById("code-in").value = "nope";
q2.d.getElementById("code-apply").click();
ok(await q2.until(() => q2.d.getElementById("code-msg").textContent.includes("doesn't work")), "a wrong code says so");
q2.d.getElementById("code-in").value = "launchui";
q2.d.getElementById("code-apply").click();
ok(await q2.until(() => pb2().includes("Code LAUNCHUI: first inspection free") && pb2().includes("Book free inspection") && pb2().includes("TotalFree")), "a working code makes the first inspection free: " + pb2().slice(0, 200));
const bf3 = q2.d.getElementById("book-form");
bf3.querySelector("[name=key_contact_name]").value = "Bikash";
bf3.querySelector("[name=key_contact_phone]").value = "+91 98300 00000";
bf3.querySelectorAll("[name=promise]").forEach((c) => { c.checked = true; });
bf3.requestSubmit();
ok(await q2.until(() => text(q2.d).includes("Booked: your first inspection is free") && text(q2.d).includes("free with code LAUNCHUI")), "booked free, and the booking shows the code");
const b2 = (await admin.from("bookings").select("offer_code, amount_paise, status").eq("owner_id", sess2.user.id).single()).data;
ok(b2.offer_code === "LAUNCHUI" && b2.amount_paise === 0 && b2.status === "paid", "the booking is saved free with the code");
a.w.location.hash = "#admin/setup";
await a.until(() => text(a.d).includes("Setup and messages"));
a.w.location.hash = "#admin/pricing";
ok(await a.until(() => text(a.d).includes("Used 1 of 5")), "the codes card counts the use");
a.d.querySelector('[data-act="code-toggle"][data-code="LAUNCHUI"]').click();
ok(await a.until(() => a.d.querySelector('[data-code="LAUNCHUI"] .tag')?.textContent === "Off"), "admin switches the code off");
ok((await admin.from("offer_codes").select("active").eq("code", "LAUNCHUI").single()).data.active === false, "and it's saved off");

// 8. Payments on test keys with owner payments off: no paid booking for owners
await admin.from("pricing_settings").update({ owners_can_pay: false }).eq("id", 1);
const q3 = await page("#book/inspection", true, sess2);
const pb3 = () => q3.d.getElementById("price-box")?.textContent.replace(/\s+/g, " ") ?? "";
ok(await q3.until(() => pb3().includes("Paid inspections open soon")) && !pb3().includes("Pay ₹") && !pb3().includes("Razorpay"),
  "with owner payments off, a second inspection says paid inspections open soon: " + pb3().slice(0, 160));
ok(q3.d.querySelector(".demo-bar").textContent.trim() === "Use code BARIFREE to get your first booking free", "the owner's bar still says only the code line once signed in and loaded");
await admin.from("pricing_settings").update({ owners_can_pay: true }).eq("id", 1);

// 8b. A new owner saves a place with no papers, and while payments are off the launch code is tried for them
await admin.from("offer_codes").upsert({ code: "BARIFREE", active: true });
await admin.from("pricing_settings").update({ owners_can_pay: false }).eq("id", 1);
const email3 = "ui.owner3@example.test";
await admin.auth.admin.createUser({ email: email3, password: "Test-pass-12345", email_confirm: true, user_metadata: { full_name: "Tara Roy" } });
const c3 = createClient("http://127.0.0.1:54321", ANON, { auth: { persistSession: false } });
const { data: sess3 } = await c3.auth.signInWithPassword({ email: email3, password: "Test-pass-12345" });
await c3.rpc("accept_owner_terms", { p_version: "owner-2026-12-29" });
const q5 = await page("#home", true, sess3);
ok(await q5.until(() => q5.d.getElementById("place-form")), "a new owner gets the place form");
{
  const f5 = q5.d.getElementById("place-form");
  f5.querySelector("[name=label]").value = "Tara's flat";
  f5.querySelector("[name=carpet_sqft]").value = "700";
  f5.querySelector("[name=pincode]").value = "700029";
  f5.querySelector("[name=city]").value = "Kolkata";
  f5.querySelector("[name=district]").value = "Kolkata";
  f5.requestSubmit();
  ok(await q5.until(() => text(q5.d).includes("Tara's flat") && text(q5.d).includes("No inspection booked")), "the place saves with the papers part left empty");
  ok(q5.d.getElementById("toast").textContent.includes("Add its papers when you have them"), "and says the papers can come later");
  const row = (await admin.from("properties").select("ownership_status").eq("label", "Tara's flat").single()).data;
  ok(row.ownership_status === "none", "the place is saved with no papers sent: " + row.ownership_status);
  ok(text(q5.d).includes("Add your papers"), "home links to adding the papers");
}
q5.w.location.hash = "#book/inspection";
const pb5 = () => q5.d.getElementById("price-box")?.textContent.replace(/\s+/g, " ") ?? "";
ok(await q5.until(() => pb5().includes("Code BARIFREE: first inspection free") && pb5().includes("Book free inspection")), "with payments off, BARIFREE is filled in and applied by itself: " + pb5().slice(0, 200));
{
  const bf5 = q5.d.getElementById("book-form");
  bf5.querySelector("[name=key_contact_name]").value = "Bikash";
  bf5.querySelector("[name=key_contact_phone]").value = "+91 98300 00000";
  bf5.querySelectorAll("[name=promise]").forEach((c) => { c.checked = true; });
  bf5.requestSubmit();
  await sleep(500);
  ok(q5.d.getElementById("toast").textContent.includes("once your place is verified"), "the free booking still waits for the place to be verified");
}
await admin.from("pricing_settings").update({ owners_can_pay: true }).eq("id", 1);
const q6 = await page("#book/inspection", true, sess3);
const pb6 = () => q6.d.getElementById("price-box")?.textContent.replace(/\s+/g, " ") ?? "";
ok(await q6.until(() => pb6().includes("Pay ₹1,499") && q6.d.getElementById("code-box")?.open && q6.d.getElementById("code-in")?.value === "BARIFREE"), "with payments on, the code box is open with BARIFREE in it, not applied: " + pb6().slice(0, 160));

// 9. Coming back to the tab: Supabase sends SIGNED_IN again, and a half-filled form must stay as it was
const q4 = await page("#book/inspection", true, sess2);
await q4.until(() => q4.d.querySelector("#view textarea, #view input[type=text]"));
const fld = q4.d.querySelector("#view textarea") || q4.d.querySelector("#view input[type=text]");
fld.value = "half-typed note";
const { data: s4 } = await q4.w.mbSupabase.auth.getSession();
await q4.w.mbSupabase.auth._notifyAllSubscribers("SIGNED_IN", s4.session);
await sleep(800);
ok(fld.isConnected && fld.value === "half-typed note", "back on the tab, the page isn't redrawn and what they typed stays");

for (const x of [p, a, own, q2, q3, q4, q5, q6]) if (x.errors.length) console.log("ERRORS:", x.errors.slice(0, 5));
process.exit(0);
