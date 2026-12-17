// Google Drive (walkthrough videos) and Gmail (emails to owners) through the storage Google
// account an admin connects once. No outside packages.
// Secrets: GOOGLE_CLIENT_ID      the same OAuth client the sign-in uses (a public value)
//          GOOGLE_CLIENT_SECRET  that client's secret
// Test hooks: GOOGLE_OAUTH_BASE, GOOGLE_API_BASE, GOOGLE_UPLOAD_BASE point at a mock.

const G = {
  clientId: Deno.env.get("GOOGLE_CLIENT_ID") ?? "",
  clientSecret: Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "",
  oauth: Deno.env.get("GOOGLE_OAUTH_BASE") ?? "https://oauth2.googleapis.com",
  accounts: Deno.env.get("GOOGLE_ACCOUNTS_BASE") ?? "https://accounts.google.com",
  api: Deno.env.get("GOOGLE_API_BASE") ?? "https://www.googleapis.com",
  upload: Deno.env.get("GOOGLE_UPLOAD_BASE") ?? "https://www.googleapis.com",
  gmail: Deno.env.get("GOOGLE_GMAIL_BASE") ?? "https://gmail.googleapis.com",
  meet: Deno.env.get("GOOGLE_MEET_BASE") ?? "https://meet.googleapis.com",
};
export const googleConfigured = () => !!(G.clientId && G.clientSecret);
export const GOOGLE_SCOPES = [
  "openid", "email",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/meetings.space.created",
];
// Meet came later: an account connected before it still works for videos and emails, and the
// Setup page asks to connect again to turn on Meet links.
export const MEET_SCOPE = "https://www.googleapis.com/auth/meetings.space.created";
export const REQUIRED_SCOPES = GOOGLE_SCOPES.filter((s) => s.startsWith("https://") && s !== MEET_SCOPE);

export function googleAuthUrl(redirectUri: string, state: string) {
  const q = new URLSearchParams({
    client_id: G.clientId, redirect_uri: redirectUri, response_type: "code", scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline", prompt: "consent", include_granted_scopes: "false", state,
  });
  return `${G.accounts}/o/oauth2/v2/auth?${q}`;
}

// Swaps the one-time code from Google for tokens. Returns the account's address too.
export async function googleExchange(code: string, redirectUri: string) {
  const res = await fetch(`${G.oauth}/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: G.clientId, client_secret: G.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google refused the sign-in: ${d.error ?? res.status} ${d.error_description ?? ""}`.trim());
  let email = "";
  try { email = JSON.parse(atob(String(d.id_token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).email ?? ""; } catch { /* below */ }
  if (!email && d.access_token) {
    const u = await fetch(`${G.api}/oauth2/v3/userinfo`, { headers: { Authorization: `Bearer ${d.access_token}` } });
    if (u.ok) email = (await u.json()).email ?? "";
  }
  return { refresh: d.refresh_token as string | undefined, access: d.access_token as string, scopes: String(d.scope ?? ""), email };
}

// An access token for the connected account, refreshed when it runs out.
let cached: { token: string; until: number; refresh: string } | null = null;
export async function googleToken(refresh: string): Promise<string> {
  if (cached && cached.refresh === refresh && cached.until > Date.now() + 60_000) return cached.token;
  const res = await fetch(`${G.oauth}/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: G.clientId, client_secret: G.clientSecret, refresh_token: refresh, grant_type: "refresh_token" }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(d.error === "invalid_grant"
      ? "Google no longer accepts the storage account's connection. Connect it again on the admin Setup page."
      : `Google said ${res.status}: ${d.error ?? ""}`);
    (err as any).code = d.error === "invalid_grant" ? "GOOGLE_DISCONNECTED" : "GOOGLE_ERROR";
    throw err;
  }
  cached = { token: d.access_token, until: Date.now() + (Number(d.expires_in) || 3000) * 1000, refresh };
  return d.access_token;
}

async function gjson(res: Response) {
  const text = await res.text();
  let d: any = {};
  try { d = text ? JSON.parse(text) : {}; } catch { d = { raw: text.slice(0, 300) }; }
  if (!res.ok) throw new Error(`Google said ${res.status}: ${d.error?.message ?? d.raw ?? ""}`);
  return d;
}

export const drive = {
  async makeFolder(token: string, name: string) {
    const d = await gjson(await fetch(`${G.api}/drive/v3/files?fields=id`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder" }),
    }));
    return d.id as string;
  },
  async folderOk(token: string, id: string) {
    const res = await fetch(`${G.api}/drive/v3/files/${encodeURIComponent(id)}?fields=id,trashed`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return false;
    return !(await res.json()).trashed;
  },
  // Starts a resumable upload. The answer's address takes the file's bytes, in pieces.
  // The browser's origin goes in, so the inspector's phone may send pieces straight to Google.
  async startUpload(token: string, o: { name: string; folder: string; mime: string; bytes: number; origin: string }) {
    const res = await fetch(`${G.upload}/upload/drive/v3/files?uploadType=resumable&fields=id,size,mimeType`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": o.mime, "X-Upload-Content-Length": String(o.bytes), Origin: o.origin,
      },
      body: JSON.stringify({ name: o.name, parents: [o.folder], mimeType: o.mime }),
    });
    const where = res.headers.get("Location");
    if (!res.ok || !where) throw new Error(`Google wouldn't start the upload (${res.status}): ${(await res.text()).slice(0, 200)}`);
    await res.body?.cancel();
    return where;
  },
  // Where an upload stands: how many bytes Google has, or the finished file.
  async uploadState(session: string, total: number): Promise<{ offset: number; done: boolean; file?: any; gone?: boolean }> {
    const res = await fetch(session, { method: "PUT", redirect: "manual", headers: { "Content-Range": `bytes */${total}`, "Content-Length": "0" } });
    return readUploadAnswer(res);
  },
  // Sends one piece through the server, for phones whose browser can't reach Google directly.
  async putPiece(session: string, body: Uint8Array, offset: number, total: number) {
    const res = await fetch(session, {
      method: "PUT", redirect: "manual", headers: { "Content-Range": `bytes ${offset}-${offset + body.length - 1}/${total}`, "Content-Length": String(body.length) }, body,
    });
    return readUploadAnswer(res);
  },
  async file(token: string, id: string) {
    return gjson(await fetch(`${G.api}/drive/v3/files/${encodeURIComponent(id)}?fields=id,size,mimeType,parents,trashed`,
      { headers: { Authorization: `Bearer ${token}` } }));
  },
  // View-only for one Google address, with no email from Google.
  async shareWith(token: string, id: string, email: string) {
    const res = await fetch(`${G.api}/drive/v3/files/${encodeURIComponent(id)}/permissions?sendNotificationEmail=false&fields=id`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ type: "user", role: "reader", emailAddress: email }),
    });
    if (res.ok) { await res.body?.cancel(); return null; }
    const d = await res.json().catch(() => ({}));
    return String(d.error?.message ?? `Google said ${res.status}`).slice(0, 300);
  },
  // The file's bytes (or the part a video player asks for), straight from Drive, to pass on as they come.
  async media(token: string, id: string, range?: string | null) {
    const h: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (range && /^bytes=\d*-\d*$/.test(range)) h.Range = range;
    return await fetch(`${G.api}/drive/v3/files/${encodeURIComponent(id)}?alt=media`, { headers: h });
  },
  // Deletes a file for good. Returns an error message, or null when it's gone (a missing file counts as gone).
  async deleteFile(token: string, id: string): Promise<string | null> {
    try {
      const r = await fetch(`${G.api}/drive/v3/files/${encodeURIComponent(id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      const t = await r.text().catch(() => "");
      if (r.ok || r.status === 404) return null;
      let msg = "";
      try { msg = JSON.parse(t)?.error?.message ?? ""; } catch { /* not JSON */ }
      return msg || `Drive said ${r.status}`;
    } catch (e) {
      return "Couldn't reach Google Drive.";
    }
  },
  async remove(token: string, id: string) {
    await fetch(`${G.api}/drive/v3/files/${encodeURIComponent(id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.body?.cancel()).catch(() => {});
  },
};

async function readUploadAnswer(res: Response) {
  if (res.status === 200 || res.status === 201) return { offset: -1, done: true, file: await res.json().catch(() => ({})) };
  if (res.status === 308) {
    await res.body?.cancel();
    const m = (res.headers.get("Range") ?? "").match(/bytes=0-(\d+)/);
    return { offset: m ? Number(m[1]) + 1 : 0, done: false };
  }
  const text = await res.text().catch(() => "");
  if (res.status === 404 || res.status === 410) return { offset: 0, done: false, gone: true };
  throw new Error(`Google upload said ${res.status}: ${text.slice(0, 200)}`);
}

// An email from the connected account. Plain text with a simple HTML twin.
export async function gmailSend(token: string, o: { from: string; to: string; subject: string; text: string; html: string; cc?: string; replyTo?: string }) {
  const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  const boundary = "mb" + crypto.randomUUID().replace(/-/g, "");
  const subject = `=?UTF-8?B?${b64(o.subject)}?=`;
  const lines = [
    `From: =?UTF-8?B?${b64("mamaBARI")}?= <${o.from}>`, `To: ${o.to}`, ...(o.cc ? [`Cc: ${o.cc}`] : []), ...(o.replyTo ? [`Reply-To: ${o.replyTo}`] : []),
    `Subject: ${subject}`, "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`, "",
    `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(b64(o.text)),
    `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(b64(o.html)),
    `--${boundary}--`, "",
  ];
  const raw = b64(lines.join("\r\n")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const res = await fetch(`${G.gmail}/gmail/v1/users/me/messages/send`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw }),
  });
  await gjson(res);
}
const wrap = (s: string) => s.replace(/(.{76})/g, "$1\r\n");

// A Google Meet room for one visit. Open access, so the owner and the inspector join straight
// from the link without knocking: the storage account that owns the room is never in the call.
// Some accounts can't choose open access; then the room uses Google's default.
export async function meetCreate(token: string): Promise<string> {
  const make = (config?: unknown) => fetch(`${G.meet}/v2/spaces`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(config ? { config } : {}),
  });
  let res = await make({ accessType: "OPEN" });
  if (res.status === 400) res = await make();
  const text = await res.text();
  let d: any = {};
  try { d = text ? JSON.parse(text) : {}; } catch { /* below */ }
  if (!res.ok) {
    const msg = String(d.error?.message ?? text).slice(0, 300);
    const err = new Error(`Google Meet said ${res.status}: ${msg}`);
    (err as any).code = /has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(text) ? "MEET_API_OFF"
      : res.status === 403 || res.status === 401 ? "MEET_NO_PERMISSION" : "MEET_ERROR";
    throw err;
  }
  if (typeof d.meetingUri !== "string" || !/^https:\/\/meet\.google\.com\/[\w-]+$/.test(d.meetingUri)) throw new Error("Google Meet sent back no link.");
  return d.meetingUri;
}

