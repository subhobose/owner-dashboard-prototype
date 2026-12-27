// Switches the owner dashboard between the demo and real accounts and payments.
// Everything here is safe to publish: the Supabase publishable (anon) key only allows
// what the database's row-level security rules allow. Secret keys never go in this file.
window.MB_CONFIG = {
  mode: "test",          // "demo" (sample data), "test" (Razorpay test keys) or "live" (real payments)
  supabaseUrl: "https://zjbavdmdwqxlfwsfzryu.supabase.co",// e.g. "https://abcdefghijkl.supabase.co"
  supabaseAnonKey: "sb_publishable_fhJAPDqPd5T6MVB-8DYSdg_ixQOFcmb",// the project's publishable or anon key
  // Email sign-in links go out through the mamaBARI Gmail (Supabase custom SMTP, set up 27 Dec 2026).
  // Set to false to offer Google only, for example if that sending account stops working.
  emailSignIn: true,
  // The launch code the booking page fills in for a first inspection.
  launchCode: "BARIFREE",
};
