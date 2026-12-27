// Switches the owner dashboard between the demo and real accounts and payments.
// Everything here is safe to publish: the Supabase publishable (anon) key only allows
// what the database's row-level security rules allow. Secret keys never go in this file.
window.MB_CONFIG = {
  mode: "test",          // "demo" (sample data), "test" (Razorpay test keys) or "live" (real payments)
  supabaseUrl: "https://zjbavdmdwqxlfwsfzryu.supabase.co",// e.g. "https://abcdefghijkl.supabase.co"
  supabaseAnonKey: "sb_publishable_fhJAPDqPd5T6MVB-8DYSdg_ixQOFcmb",// the project's publishable or anon key
  // Email sign-in links only reach outside addresses once Supabase has an email-sending account (custom SMTP).
  // Until then the sign-in page offers Google only. Set to true after setting one up.
  emailSignIn: false,
  // The launch code the booking page fills in for a first inspection.
  launchCode: "BARIFREE",
};
