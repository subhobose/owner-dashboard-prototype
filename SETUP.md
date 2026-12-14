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
- **Razorpay Checkout** opens on the booking page: UPI, cards and netbanking.

## What you set up (about 30 minutes)

### 1. Supabase project
1. Sign up at supabase.com and create a project. Pick the Mumbai (ap-south-1) region.
2. Open **SQL Editor**, paste all of `supabase/migrations/20261209160000_init.sql`, and run it.
   Then paste and run `supabase/migrations/20261214130000_lowest_price.sql` and
   `supabase/migrations/20261214150000_first_visit_offer.sql` the same way, in that order. Each file is safe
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
2. Create three functions named `create-order`, `verify-payment` and `razorpay-webhook`. In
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
   with your real details: business name, address, phone, support email, grievance officer, the
   video storage provider, and whether prices include GST. Search the files for `class="ph"` to
   find them all. Read every page once: they are drafts for you to check, not legal advice.
2. **Remove the prototype notes.** Take out the "Prototype · placeholder brand name" bar at the
   top of `index.html` and the "placeholder name" line in its footer, and make sure the landing
   page shows no example quotes as if they were real.
3. **Business verification (KYC).** In Razorpay, complete account activation: business type, PAN,
   bank account, and business proof. When it asks for your website, give
   `https://subhobose.github.io/owner-dashboard-prototype/` (or your own domain) and these links:
   - About us and Contact us: `contact.html`
   - Pricing: `terms.html#pricing`
   - Terms and conditions: `terms.html`
   - Privacy policy: `privacy.html`
   - Refund and cancellation policy: `refunds.html`
   - Shipping and delivery policy: `delivery.html`
   Razorpay may also ask for a sample invoice and, because owners sign in to pay, a test login.
   Create a separate Google account for their reviewer rather than sharing yours.
4. **Request international payments.** Once activated: Account & Settings → International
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
×1.5 above. Rooms are bedrooms, living rooms, kitchens and bathrooms. The inspector's share is
30%. No inspection ever costs less than ₹1,499: a small place that works out lower is charged
₹1,499, and the owner's price breakdown shows both figures. The database works the price out, so
the browser can't change it.

**Launch offer.** While it's on, each owner's first inspection costs ₹750, paid through Razorpay like
any other; their next 4 cost ₹1,499. The inspector still gets their share of ₹1,499 for it. Change the
price, or untick the offer to end it, on the Prices page: bookings already made keep their price, and
the landing page and dashboard wording follow the setting by themselves. If you set the price to ₹0,
the first inspection is free: no payment, the owner must upload proof of ownership to book it, the
database won't let it be scheduled until you've checked that proof, and each account gets one.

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

- **Visit code.** Every booking gets a word and two digits, like `LOTUS 48`, made by the database.
  The owner sees it once they've paid. Send it to whoever opens the door and to the inspector;
  the inspector says it on camera before the door opens.
- **Proof of ownership.** At booking the owner uploads a property tax receipt or a deed page, or
  ticks that they'll add it before the visit (their booking page keeps asking until they do).
  Files are private: only that owner and admins can open them. On the booking's admin page, open
  the file and press **Mark checked**, or **Ask for a clearer one**. Owners can't mark their own.
- **Spare key.** Owners can choose "mamaBARI holds my spare key"; then a contact at the place is
  optional. Arranging the key itself is up to you.
- **Inspectors.** Add them under **Admin → Inspectors** with a photo and the date their police
  verification came through. Assign one on the booking's admin page; the owner sees the name,
  photo and date. Photos are private: an owner only sees the inspector on their own booking.
- **Time and live call.** The owner's time zone is taken from their browser when they first sign
  in (they can change it under Account). Set an exact time in Kolkata time on the booking's admin
  page if you have one, and paste a WhatsApp or Google Meet link: the owner sees the time in IST
  and in their own time, and a **Join live** button.
- **Free redo.** For 7 days after you publish a report, the owner can ask for a redo and say what
  was missed. It shows on the admin list as "redo asked"; book the redo with them yourself.

## Inspection videos
On the admin page you can upload a file of up to 50 MB (the free plan's limit), or paste a link.
A 10–15 minute walkthrough is usually much bigger than 50 MB, so an **unlisted YouTube** link is
the easy route; it plays inside the owner's report. Google Drive links shared as "anyone with
the link" also play inside the report. Uploaded files stay private: only that owner can play
them, and only after you publish the report.

## Trying it on your own computer
With Docker and the Supabase command-line tool installed, run `supabase start`, then
`supabase functions serve --env-file <file with the four secrets>`. Point `assets/config.js` at
`http://127.0.0.1:54321` with the local anon key. The checks in `supabase/tests/` run against
that local copy, using `mock-razorpay.js` in place of Razorpay.
