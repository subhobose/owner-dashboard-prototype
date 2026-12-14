// Switches the owner dashboard between the demo and real accounts and payments.
// Everything here is safe to publish: the Supabase publishable (anon) key only allows
// what the database's row-level security rules allow. Secret keys never go in this file.
window.MB_CONFIG = {
  mode: "test",          // "demo" (sample data), "test" (Razorpay test keys) or "live" (real payments)
  supabaseUrl: "https://zjbavdmdwqxlfwsfzryu.supabase.co",// e.g. "https://abcdefghijkl.supabase.co"
  supabaseAnonKey: "sb_publishable_fhJAPDqPd5T6MVB-8DYSdg_ixQOFcmb",// the project's publishable or anon key
};
