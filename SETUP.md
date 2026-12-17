# Turning on real accounts and payments

The dashboard runs in **demo mode** until `assets/config.js` has a Supabase project in it. Then it
switches to real sign-in (Google, or an emailed link), saves owners' places and bookings in a
database, takes payment through Razorpay, and gives you an admin page to attach each inspection's
video and your written summary.

## How it fits together

- **GitHub Pages** still serves the site. Nothing changes there.
- **Supabase** (free plan to start) holds the database, the sign-in, and the inspection videos.
  Every table has row-level security: an owner can only ever read their own places, bookings and
  published reports. Only an admin can see everyone's and write reports.
- **Three small server functions** on Supabase do what the browser must not:
  - `create-order` makes the booking and a Razorpay order. The price comes from the database,
    never from the browser.
  - `verify-payment` checks Razorpay's signature before a booking counts as paid.
  - `razorpay-webhook` is a backstop that marks a booking paid if the owner closed the page too early.
  - `inspector-api` serves the inspector's phone page (`inspect.html`): their visits, and the
    upload of each walkthrough straight to video storage.
  - `video-access` plays a walkthrough for its owner or an admin, and makes inspectors' phone links.
  - `integrations` connects the Google storage account and sends owners' automatic emails.
    (It can also run a Telegram bot for inspectors, but that's off unless `TELEGRAM_BOT_TOKEN` is set.)
- **Razorpay Checkout** opens on the booking page: UPI, cards and netbanking.

## What you set up (about 30 minutes)

### 1. Supabase project
1. Sign up at supabase.com and create a project. Pick the Mumbai (ap-south-1) region.
2. Open **SQL Editor**, paste all of `supabase/migrations/20261209160000_init.sql`, and run it.
   Then paste and run the other files in `supabase/migrations/` the same way, in the order of
   their names (the date at the start), through `20261215150000_whatsapp.sql`. Each file is safe
   to run again, so if you ran the earlier ones already, run only the ones after them.
3. Under **Authentication → URL Configuration**:
   - Site URL: `https://subhobose.github.io/owner-dashboard-prototype/dashboard.html`
   - Redirect URLs: add the same address.
4. Copy the **Project URL** and the **publishable (anon) key**. Both are safe to share and go in
   `assets/config.js`. Never share the secret or service-role key.

The free plan pauses a project after a week with no visits. Opening the dashboard wakes it.

### 2. Google sign-in
1. In Google Cloud Console, create a project, then set up the OAuth consent screen: External,
   app name mamaBARI, and your support email.
2. Create an **OAuth client ID** of type *Web application*:
   - Authorized JavaScript origin: `https://subhobose.github.io`
   - Authorized redirect URI: `https://<your-project-ref>.supabase.co/auth/v1/callback`
3. In Supabase, go to **Authentication → Sign In / Providers → Google**. Turn it on and paste the
   client ID and client secret.

Emailed sign-in links work without this step. Supabase's built-in mailer only sends a few emails
an hour, so add your own email sender (SMTP) under **Authentication → Emails** before launch.

### 3. Razorpay, test mode first
1. Sign up at dashboard.razorpay.com. Test mode is usually available straight away, before KYC.
2. In test mode, go to **Account & Settings → API Keys** and generate a key. You get a key ID
   (`rzp_test_…`) and a key secret.
3. Go to **Account & Settings → Webhooks → Add new webhook**:
   - URL: `https://<your-project-ref>.supabase.co/functions/v1/razorpay-webhook`
   - Secret: any long random phrase you make up.
   - Events: `payment.captured` and `order.paid`.

### 4. Server functions and their secrets
1. In Supabase, go to **Edge Functions → Secrets** and add:
   - `RAZORPAY_KEY_ID`: the `rzp_test_…` key ID
   - `RAZORPAY_KEY_SECRET`: the Razorpay key secret
   - `RAZORPAY_WEBHOOK_SECRET`: the webhook phrase from step 3
   - `SITE_ORIGIN`: `https://subhobose.github.io`
2. Create six functions named `create-order`, `verify-payment`, `razorpay-webhook`,
   `inspector-api`, `video-access` and `integrations`. In
   **Edge Functions**, choose *Deploy a new function → Via editor* and paste the matching file
   from `supabase/paste-into-dashboard/`.
3. In each function's settings, turn **off** "Enforce JWT verification". The functions check
   the signed-in owner themselves, and Razorpay's webhook has no sign-in.

If you use the Supabase command-line tool instead, `supabase link`, `supabase db push` and
`supabase functions deploy` do steps 1.2 and 4.2 from this repository.

### 5. Make yourself the admin
Sign in once on the dashboard. Then run this in the SQL Editor, with your own email:

```sql
update public.profiles set is_admin = true where email = 'you@example.com';
```

An **Admin** item then appears in the dashboard menu.

### 6. Switch the site on
Put the Project URL and publishable key in `assets/config.js` and set `mode: "test"`. The
dashboard then shows a "Test mode" bar, and payments use Razorpay's test cards and UPI IDs.

## Going live: checklist
Do these in order. Each one is yours to do in your own Razorpay dashboard; nothing here is
submitted for you.

1. **Fill in the policy pages.** `contact.html`, `terms.html`, `privacy.html`, `refunds.html`
   and `delivery.html` have yellow dashed boxes like **[Registered business name]**. Replace each
   with your real details: your full name as on your PAN (the pages say mamaBARI is run by you as
   an individual, not registered for GST), address, phone, support email and grievance officer. Search the files for `class="ph"` to
   find them all. Read every page once: they are drafts for you to check, not legal advice.
2. **Remove the prototype notes.** Take out the "Prototype · placeholder brand name" bar at the
   top of `index.html` and the "placeholder name" line in its footer, and make sure the landing
   page shows no example quotes as if they were real.
3. **Business verification (KYC).** In Razorpay, complete account activation as an
   **Individual / Unregistered business**: PAN, address proof and a savings account in your name. When it asks for your website, give
   `https://subhobose.github.io/owner-dashboard-prototype/` (or your own domain) and these links:
   - About us and Contact us: `contact.html`
   - Pricing: `terms.html#pricing`
   - Terms and conditions: `terms.html`
   - Privacy policy: `privacy.html`
   - Refund and cancellation policy: `refunds.html`
   - Shipping and delivery policy: `delivery.html`
   Razorpay may also ask for a sample invoice and, because owners sign in to pay, a test login.
   Create a separate Google account for their reviewer rather than sharing yours.
4. **Request international payments.** Ask Razorpay support first whether an unregistered
   individual account can take international cards; their documents don't say. If yes, once activated: Account & Settings → International
   payments → Activate, and follow the steps it shows. Razorpay needs the terms, privacy, refund
   and shipping pages above before it will turn this on.
5. **Live keys and webhook.** Generate live keys in Razorpay (Account & Settings → API keys, in
   live mode). In Supabase, replace the `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` secrets with
   the live ones. In Razorpay's live mode, add the same webhook as in test mode
   (`…/functions/v1/razorpay-webhook`, events `payment.captured` and `order.paid`) with a new
   secret, and put that secret in `RAZORPAY_WEBHOOK_SECRET`.
6. **Switch the site to live.** Set `mode: "live"` in `assets/config.js`.
7. **Try one real payment** with your own card for the lowest price, check it shows as paid on the
   dashboard and in Razorpay, then refund it from the Razorpay dashboard.

## Prices
Each owner's first 5 inspections cost ₹1,499. After that, an inspection costs
(₹500 + ₹200 per room + ₹0.50 per sq ft) × a value step, where the value is the carpet area times
the going rate per sq ft for the place's pin code: ×1.0 under ₹50 lakh, ×1.2 up to ₹1.5 crore,
×1.5 above. Rooms are bedrooms, living rooms, kitchens and bathrooms. A sakha gets a fixed ₹500 per
visit, free or paid (Prices → Sakha's pay). No inspection ever costs less than ₹1,499: a small place that works out lower is charged
₹1,499, and the owner's price breakdown shows both figures. The database works the price out, so
the browser can't change it.

**Free first inspection codes.** On the Prices page, add a code (letters and numbers), with an
optional last day and an optional most uses. An owner types it when booking (or on an unpaid
booking) and their first inspection is free: no payment, the owner must send the place's papers,
and the visit can only be set up once you've approved them. A code works only on the owner's first
inspection, once per owner account; the database checks all of this again when
the booking is saved, so the browser can't get round it. Switch a code off at any time; bookings
already made with it stay free. Codes live only in the database, never in this repo, so keep them
out of anything public you don't want them in.

**Repairs (we don't offer them yet).** In the report editor, each finding to watch or to fix has
how urgent it is (fix now, within a month, keep an eye on it) and who usually fixes it (plumber,
electrician and so on; left on "guess", it's worked out from the words). The owner sees both, plus:
- "I'd want mamaBARI to fix this", which only records interest. Admin → Repairs counts the taps by
  trade, so you know which repair service to build first.
- "Request repair quotations" (beta): a pop-up form on the report. The owner ticks items and edits
  a ready-written message, then presses Send. The site emails it from the connected Google account
  (Admin → Setup and messages) to the address set on Admin → Repairs, with the subject
  "mamaBARI repair quote request: " and the booking ref. The owner is the Reply-To and gets a copy,
  so the contractor's reply goes straight to them. Five a day per owner at most. Admin → Repairs
  lists each request and whether it went. The address starts as the business Gmail with +repairs.

**Launch price (off).** The older launch offer is switched off: without a code a first inspection
costs ₹1,499 like the next four. If you switch it back on, each owner's first inspection costs the
price you set, paid through Razorpay like any other; their next 4 cost ₹1,499. The sakha still gets ₹500 for it. Change the
price, or untick the offer to end it, on the Prices page: bookings already made keep their price, and
the landing page and dashboard wording follow the setting by themselves. If you set the price to ₹0,
the first inspection is free: no payment, the owner must send the place's papers to book it, the
database won't let it be scheduled until you've approved them, and each account gets one.

**Admin → Prices and area rates** lets you change every one of these numbers and keep the table of
rates by pin code. Only three are filled in to start (Salt Lake 700064 and 700091, Ballygunge
700019, at ₹17,500 per sq ft); every other pin code uses the citywide ₹6,950. Changes apply to
new bookings only.

On each booking's admin page, enter what the inspector counted on site. The page works out the
corrected price and shows the top-up or refund. Introductory inspections keep their flat price.
Collect a top-up or send a refund from the Razorpay dashboard.

## Each visit, step by step
Owners see the 8 steps on the booking page before they pay, and on the landing page. These parts
of the dashboard back them up:

- **Visit code.** Every booking gets its own 8-digit PIN, like `4821 7730`, made by the database
  from a secure random source; no two bookings ever share one. Only the owner sees it, once
  they've paid, next to *Join the call* on their booking page.
- **The door check.** At the door the inspector joins the call and shows their face and ID; the
  owner reads them the code and they type it on their phone page. Only the right code unlocks
  *Start recording*, and `inspector-api` refuses to start an upload until the booking is checked
  in. Who checked in and when is saved on the booking and shown on the report. Five wrong codes
  lock it and flag the visit on *Admin* home: *Let them try again* unlocks it, and *Check them in
  myself* checks the inspector in for an owner who can't join (recorded as the admin's check).
  Moving the visit or changing the inspector means checking in again. The code never goes to the
  inspector or the key holder.
- **Papers that show the place is theirs.** When an owner adds a place they type its KMC assessee
  number (12 digits) and the deed number, year and registration office, upload the registered
  deed, the latest KMC tax bill and an ID, and tick a declaration. Other papers (mutation, heir,
  will, power of attorney) are optional. Files are private: only that owner and admins can open
  them, and owners can't change the papers once you've approved them. Owners can still pay before
  you've checked, but nobody is sent until you approve the place.
- **Checking a place.** **Admin → Places to check** lists places by state. Each place's page shows
  the papers, the numbers with Copy buttons, and steps with links to the registration website
  (wbregistration.gov.in, e-Services → Searching Deed) and the KMC bill page for the assessee
  number. These sites work best from India. Tick what you checked, write down the name on the ID,
  the deed and the KMC record, note the three-way call with the key holder, then press
  **Approve the place**, **Ask for more** (with a note the owner sees) or **Decline**. Approving
  needs the first four checks and the three names; the database enforces this.
- **No inspector before the checks.** The database refuses to assign an inspector to a booking
  until its place is approved, and until the inspector's vetting is done. Bookings that already
  had an inspector keep them.
- **Spare key.** Owners can choose "mamaBARI holds my spare key"; then a contact at the place is
  optional. Arranging the key itself is up to you.
- **Inspectors.** Add them under **Admin → Inspectors** with a photo and the date their police
  verification came through. Each one has a vetting checklist that only admins see: met in
  person, Aadhaar QR checked (keep only the last 4 digits), court records searched and clear,
  police clearance applied for or clear, and supervised visits done. Once the first three are done
  and police clearance is applied for, they can be assigned with someone going with them (put who
  on the booking). Once the police result is clear and they've done 2 supervised visits, they go
  alone. Assign one on the booking's admin page; the owner sees the name, photo and police date.
  Photos are private: an owner only sees the inspector on their own booking.
- **Time and the call at the door.** The owner's time zone is taken from their browser when they
  first sign in (they can change it under Account). Set an exact time in Kolkata time on the
  booking's admin page if you have one. When you save a visit with an inspector, the storage
  Google account makes a Google Meet link for it (free), or press **Make a Meet link now**. The
  owner sees the time in IST and in their own time, and a **Join the call at the door** button.
  It's a short call: the inspector joins at the door, shows the owner the door and says the visit
  code, then hangs up and records on their phone page as usual (one phone can't do both). The
  link is in the inspector's WhatsApp message and on their page, never in the key holder's.
- **Free redo.** For 7 days after you publish a report, the owner can ask for a redo and say what
  was missed. It shows on the admin list as "redo asked"; book the redo with them yourself.

## Automatic messages and free video storage

Nothing here needs you once it's set up. It costs nothing on top of the Google One plan you have.

- **Videos** go to Google Drive, into a folder called *mamaBARI videos* in a separate Google
  account made just for storage (add it to your Google One family group so it uses your plan's
  space). The phone sends each video straight to Google in 8 MB pieces; if a phone can't reach
  Google directly, the pieces go through our server instead. When it's finished, the video is
  shared view-only with the owner's Google address, without Google emailing them, and plays on
  their booking page. The owner has to be signed in to Google with that same address to watch.
- **Owners get emails** from that same storage account, sent by Gmail: when the booking is paid,
  when an inspector and time are set, when the video is in, and when the report is published.
  Gmail lets an ordinary account send a few hundred a day.
- **Inspectors get each visit on WhatsApp, with one tap from your phone.** Once you set an
  inspector on a booking, its admin page shows a *Send on WhatsApp* card with the whole message
  ready: the time in Kolkata, the address, who has the keys and their number, what to look at
  closely, what to film, and the inspector's own phone page link, where they record and upload
  the video. The tap opens WhatsApp with the message filled in; you press send. Add each
  inspector's WhatsApp number on *Admin → Inspectors* so it opens straight in their chat. Send it
  again if the time or the inspector changes. The visit code stays off WhatsApp: the owner reads it to them at the door.
- **The key holder gets one too.** Under the inspector's card is a second one for whoever has the
  keys, built from the key holder's name and phone on the booking: the time, the address, the
  inspector's name and number, and a polite ask to be there with the keys. It never has the
  visit code: only the owner has that. It goes from whichever WhatsApp account the phone
  opens, so pick the one you want to send from if it asks.
- Every message waits in a queue in the database and is tried again every 10 minutes if it fails.
  **Admin → Setup and messages** shows what was sent, what wasn't and why, with a button to send
  the unsent ones again.

### Setting it up (about 20 minutes, all free)
1. **Make the storage Google account** (a new Gmail address used only for this) and, from your
   own account, invite it to your Google One family group.
2. In **Google Cloud Console**, in the project that has your sign-in client: **APIs & Services →
   Library**, turn on **Google Drive API**, **Gmail API** and **Google Meet REST API**.
3. **APIs & Services → Credentials**, open the OAuth client you made for sign-in, and add this
   under *Authorized redirect URIs*:
   `https://zjbavdmdwqxlfwsfzryu.supabase.co/functions/v1/integrations`
4. **OAuth consent screen**: press **Publish app** so it's *In production*. (In *Testing*, Google
   cuts the connection after 7 days.) You don't need Google's review: only the storage account
   uses these permissions.
5. **Edge Functions → Secrets** in Supabase: add `GOOGLE_CLIENT_ID` (the client ID, public) and
   `GOOGLE_CLIENT_SECRET` (type it in yourself from the Credentials page).
6. On the site, **Admin → Setup and messages**:
   - press **Connect Google Drive** and sign in as the *storage* account. Google warns that it
     hasn't verified the app: choose **Advanced → Go to mamaBARI**, tick every box (Drive files,
     sending email, Google Meet), Continue. An account connected before Meet links were added
     still works; the Setup page shows **Connect again** to turn Meet links on.
   - press **Send me a test email**.
7. On **Admin → Inspectors**, add each inspector's WhatsApp number and make their phone link.

Optional: `PUBLIC_SITE_URL` if the site moves off `https://subhobose.github.io/owner-dashboard-prototype`.
The database calls the `integrations` function at the address saved in `app_config.functions_url`;
connecting Google saves it, or set it in the SQL editor.

Paid options, not used: WhatsApp messages through Meta's Cloud API cost about ₹0.12 each plus
GST (a utility message in India) and need a business number set up with Meta; SMS in India needs
DLT registration (about ₹5,900 plus GST) before the first message. One-tap WhatsApp from your
own phone and email do the job for free.

## Inspection videos

### How it works
- **The inspector's phone page.** On **Admin → Inspectors**, press *Create phone link* and send it
  to the inspector on WhatsApp. It opens `inspect.html` in their phone's browser: nothing to
  install, no password. It's in Bengali with an English button, with big buttons and pictures.
  It shows their visits, a button to call the key holder, the map, *Join the call* and a box for
  the code the owner reads out, which unlocks recording. *Start recording* films the whole walkthrough in one take, with the phone's location
  and time at the start and the end. A new link replaces the
  old one at once, and turning off *Can be assigned* stops it too.
- **Uploading.** The video is saved on the phone every few seconds while recording, then sent in
  8 MB pieces straight to the video storage. On Android it waits for Wi-Fi unless the inspector
  taps *Send now on mobile data*. If the connection drops or the page is closed, it carries on
  from the last piece next time the page is open.
- **The owner** sees a *Walkthrough video* card on their booking as soon as the upload finishes,
  and can play it any time after, whether or not you've written the report yet. Each play uses a
  private link that works for 3 hours.
- **You** see each recording on the admin booking page: the phone's time, our server's time, map
  links for where it started and ended, how far that is from earlier recordings at the same
  place, and warnings if there's no location or the date is far from the visit.
- Phones: Chrome on Android, Safari on iPhone (iOS 14.5 or later). The first time, the phone asks
  to use the camera, microphone and location; the inspector should say yes to all three.
- Size: recordings are about 4 Mbit/s at 1080p, so roughly **30 MB a minute** (about 360 MB for a
  12-minute walkthrough), a quarter of a phone camera's usual size and still sharp.

### Video storage: Cloudflare R2 (paid alternative to Google Drive)
Use this only if you'd rather not use Drive. When Google Drive is connected, it's used first.
Prices checked on 14 December 2026, in US dollars:

| | Cloudflare R2 | Supabase Pro storage | Bunny Stream |
|---|---|---|---|
| Storage | $0.0185 per GB a month, first 10 GB free | 100 GB included in $25 a month, then $0.0213 per GB | $0.01 per GB a month |
| Owners watching | free, no download charges | 250 GB a month included, then $0.09 per GB | $0.03 per GB in Asia |
| Uploads and plays | free at this size (first million uploads a month included) | included | included |

At 100 inspections a month of about 12 minutes each, R2 comes to **under $1 the first month**,
and about **$8 a month after a year** if you keep every video (about 430 GB). Owners watching
costs nothing. Unlisted YouTube isn't private (anyone with the link can watch), so it isn't used.

**Setting it up is yours to do**, because it opens an account with a card on file:
1. Make a Cloudflare account, open **R2 Object Storage**, and turn on the R2 plan. It asks for a
   card even for the free 10 GB.
2. **Create bucket** named `mamabari-videos`, location *Asia-Pacific*. Leave public access off.
3. In the bucket's **Settings → CORS policy**, add:
   ```json
   [{"AllowedOrigins":["https://subhobose.github.io"],"AllowedMethods":["PUT","GET"],"AllowedHeaders":["Content-Type"],"ExposeHeaders":["ETag"],"MaxAgeSeconds":3600}]
   ```
4. **R2 → Manage API tokens → Create API token**: permission *Object Read & Write*, applied to
   `mamabari-videos` only. Keep the page open: it shows the access key ID, the secret access key
   and the endpoint (`https://<account id>.r2.cloudflarestorage.com`) once.
5. In Supabase, **Edge Functions → Secrets**, add these. Type the two keys in yourself; don't
   paste them into a chat.
   - `VIDEO_S3_ENDPOINT`: the endpoint from step 4
   - `VIDEO_S3_BUCKET`: `mamabari-videos`
   - `VIDEO_S3_REGION`: `auto`
   - `VIDEO_S3_ACCESS_KEY_ID` and `VIDEO_S3_SECRET_ACCESS_KEY`: from step 4
6. Make a phone link for yourself (add yourself as an inspector and assign yourself a test
   booking), open it on your phone and record 30 seconds. It should show on the booking.

Until step 5 is done, the phone page still records and keeps the video on the phone, and says
the office hasn't turned on sending yet. It sends by itself once the secrets are in.

The free Supabase plan pauses a project after 7 days without visitors, which would stop the site
working until you restore it. Plan on Supabase Pro ($25 a month) once real owners are booking.

### Older ways, still there
On the admin booking page you can still upload a file of up to 50 MB or paste a YouTube or
Google Drive link; that shows inside the report once you publish it.

## Trying it on your own computer
With Docker and the Supabase command-line tool installed, run `supabase start`, then
`supabase functions serve --env-file <file with the secrets>`. Point `assets/config.js` at
`http://127.0.0.1:54321` with the local anon key. The checks in `supabase/tests/` run against
that local copy, using `mock-razorpay.js` in place of Razorpay and the local Supabase storage's
S3 endpoint in place of R2 (`VIDEO_S3_ENDPOINT=http://host.docker.internal:54321/storage/v1/s3`,
region `local`, and the S3 keys from `supabase status`). Google and Telegram are stood in for by
`mock-google-telegram.js` (set `GOOGLE_OAUTH_BASE`, `GOOGLE_ACCOUNTS_BASE`, `GOOGLE_API_BASE`,
`GOOGLE_UPLOAD_BASE`, `GOOGLE_GMAIL_BASE` and `TELEGRAM_API_BASE` to `http://host.docker.internal:9998`).
Run them on a fresh database in this order: `backend-test.mjs`, `automation-test.mjs`,
`inspect-test.mjs`, then `ui-test.mjs` (with `TZ=America/New_York`).
