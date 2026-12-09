# mamaBARI

A Kolkata inspection service for owners whose place sits empty while they live away.

- `index.html`: landing page
- `dashboard.html`: owner dashboard
- `assets/config.js`: switches the dashboard between **demo** and **real** mode
- `assets/app.js`: demo dashboard (sample data, nothing leaves your browser)
- `assets/flow.js`: the 8 steps of a visit and visit times in the owner's time zone, used by both dashboards
- `assets/live.js`: real dashboard (sign-in, owners' places, priced bookings with proof of ownership, Razorpay payment, visit codes, inspectors, live call links, admin page for reports, prices and area rates)
- `supabase/`: database schema with row-level security and the pricing rules, three server functions for payments, and the checks in `supabase/tests/`
- `SETUP.md`: what to sign up for and where each key goes

## Modes

`assets/config.js` ships with `mode: "demo"`, so the public site shows sample data and takes no
payment. Fill in a Supabase project URL and publishable key and set `mode: "test"` to use real
sign-in with Razorpay test payments, then `"live"` once Razorpay is activated. See `SETUP.md`.

No secret keys live in this repository. Razorpay's key secret and webhook secret go into the
Supabase dashboard as function secrets.

## Credits

Preview videos are streamed from [Mixkit](https://mixkit.co/) and used under the Mixkit Stock Video Free License. They stand in for real inspection footage.

Fonts: Fraunces and Inter from Google Fonts (SIL Open Font License).
