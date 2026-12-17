// Shared helpers for the mamaBARI server functions. No outside packages: the database is
// reached through Supabase's REST API with the service key, which only these functions hold.

// The dashboard is served from GitHub Pages; SITE_ORIGIN lets you lock calls to that origin.
const ORIGIN = Deno.env.get("SITE_ORIGIN") ?? "*";
export const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-mb-key, x-mb-video, x-mb-offset, x-mb-test, x-mb-photo",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const BASE = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY") ?? "";
const keyHeaders = (): Record<string, string> =>
  KEY.startsWith("eyJ") ? { apikey: KEY, Authorization: `Bearer ${KEY}` } : { apikey: KEY };

type Row = Record<string, any>;
async function rest(method: string, path: string, body?: unknown): Promise<Row[]> {
  const res = await fetch(`${BASE}/rest/v1/${path}`, {
    method,
    headers: { ...keyHeaders(), "Content-Type": "application/json", Prefer: "return=representation" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Database said ${res.status}: ${await res.text()}`);
  return res.status === 204 ? [] : await res.json();
}
const q = (filters: Record<string, string>) =>
  Object.entries(filters).map(([k, v]) => `${k}=eq.${encodeURIComponent(v)}`).join("&");

// Minimal table access with the service key. Filters are "column equals value".
export const db = {
  one: async (table: string, cols: string, filters: Record<string, string>) =>
    (await rest("GET", `${table}?select=${cols}&${q(filters)}&limit=1`))[0] ?? null,
  insert: async (table: string, row: Row) => (await rest("POST", table, row))[0],
  update: (table: string, filters: Record<string, string>, patch: Row) =>
    rest("PATCH", `${table}?${q(filters)}`, patch),
  // Any read the REST API understands, e.g. "bookings?select=id,properties(label)&status=eq.paid".
  get: (path: string) => rest("GET", path),
  // A change to every row a REST filter matches, e.g. "notifications?id=in.(a,b)". Returns the rows.
  patch: (pathQuery: string, patch: Row) => rest("PATCH", pathQuery, patch),
  del: (table: string, filters: Record<string, string>) => rest("DELETE", `${table}?${q(filters)}`),
  upsert: async (table: string, row: Row) => {
    const res = await fetch(`${BASE}/rest/v1/${table}`, {
      method: "POST",
      headers: { ...keyHeaders(), "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(row),
    });
    if (!res.ok) throw new Error(`Database said ${res.status}: ${await res.text()}`);
    return (await res.json())[0];
  },
  // Calls a database function, e.g. quote_place.
  rpc: async (fn: string, args: Row) => (await rest("POST", `rpc/${fn}`, args)) as unknown as Row,
};

// A link to a private file in Supabase Storage that works for `expires` seconds, or null.
export async function storageLink(bucket: string, path: string, expires = 3600): Promise<string | null> {
  const res = await fetch(`${BASE}/storage/v1/object/sign/${bucket}/${path}`, {
    method: "POST", headers: { ...keyHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: expires }),
  });
  if (!res.ok) return null;
  const d = await res.json();
  return d.signedURL ? `${BASE}/storage/v1${d.signedURL}` : null;
}

// Puts a file into a private Storage bucket (replacing one at the same path). Returns true when stored.
export async function storagePut(bucket: string, path: string, bytes: Uint8Array, type: string): Promise<boolean> {
  const res = await fetch(`${BASE}/storage/v1/object/${bucket}/${path}`, {
    method: "POST", headers: { ...keyHeaders(), "Content-Type": type, "x-upsert": "true", "cache-control": "3600" }, body: bytes,
  });
  if (!res.ok) console.error("storage put", res.status, await res.text().catch(() => ""));
  else await res.body?.cancel();
  return res.ok;
}
// Removes files from a Storage bucket. Missing files are fine.
export async function storageRemove(bucket: string, paths: string[]): Promise<boolean> {
  if (!paths.length) return true;
  const res = await fetch(`${BASE}/storage/v1/object/${bucket}`, {
    method: "DELETE", headers: { ...keyHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: paths }),
  });
  await res.body?.cancel();
  return res.ok;
}

// Returns the signed-in user ({ id, email }) for this request, or null.
export async function requestUser(req: Request): Promise<{ id: string; email?: string } | null> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token || token === KEY) return null;
  const res = await fetch(`${BASE}/auth/v1/user`, { headers: { apikey: KEY, Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const u = await res.json();
  return u?.id ? { id: u.id, email: u.email } : null;
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const razorpay = {
  base: Deno.env.get("RAZORPAY_API_BASE") ?? "https://api.razorpay.com",
  keyId: Deno.env.get("RAZORPAY_KEY_ID") ?? "",
  keySecret: Deno.env.get("RAZORPAY_KEY_SECRET") ?? "",
};

// Runs a handler and turns any unexpected failure into a plain 500 answer.
export const serve = (fn: (req: Request) => Promise<Response>) =>
  Deno.serve(async (req) => {
    try { return await fn(req); }
    catch (e) { console.error(e); return json({ error: "Something went wrong on our side. Please try again." }, 500); }
  });
