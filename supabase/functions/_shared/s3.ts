// Talks to S3-compatible storage (Cloudflare R2, or Supabase Storage's S3 endpoint) for the
// inspection videos, with AWS Signature Version 4 done by hand: no outside packages.
// Secrets: VIDEO_S3_ENDPOINT  e.g. https://<account id>.r2.cloudflarestorage.com
//          VIDEO_S3_BUCKET    e.g. mamabari-videos
//          VIDEO_S3_REGION    "auto" for R2, the project's region for Supabase
//          VIDEO_S3_ACCESS_KEY_ID, VIDEO_S3_SECRET_ACCESS_KEY

const S3 = {
  endpoint: (Deno.env.get("VIDEO_S3_ENDPOINT") ?? "").replace(/\/+$/, ""),
  bucket: Deno.env.get("VIDEO_S3_BUCKET") ?? "",
  region: Deno.env.get("VIDEO_S3_REGION") ?? "auto",
  keyId: Deno.env.get("VIDEO_S3_ACCESS_KEY_ID") ?? "",
  secret: Deno.env.get("VIDEO_S3_SECRET_ACCESS_KEY") ?? "",
};
export const s3Ready = () => !!(S3.endpoint && S3.bucket && S3.keyId && S3.secret);

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (data: string | Uint8Array) =>
  hex(await crypto.subtle.digest("SHA-256", typeof data === "string" ? enc.encode(data) : data));
async function hmac(key: ArrayBuffer | Uint8Array, msg: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(msg));
}
// RFC 3986 encoding, as SigV4 wants it.
const uri = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

function objectUrl(key: string) {
  const u = new URL(S3.endpoint);
  const path = (u.pathname.replace(/\/+$/, "") + "/" + S3.bucket + "/" + key).split("/").map(uri).join("/");
  return { host: u.host, origin: u.origin, path };
}
const canonicalQuery = (q: Record<string, string>) =>
  Object.keys(q).sort().map((k) => `${uri(k)}=${uri(q[k])}`).join("&");

async function signature(method: string, path: string, query: string, headers: Record<string, string>, payloadHash: string, amzDate: string) {
  const day = amzDate.slice(0, 8);
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const canonHeaders = names.map((h) => `${h}:${String(headers[Object.keys(headers).find((k) => k.toLowerCase() === h)!]).trim()}\n`).join("");
  const canonical = [method, path, query, canonHeaders, names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${S3.region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256(canonical)].join("\n");
  let k: ArrayBuffer = await hmac(enc.encode("AWS4" + S3.secret), day);
  for (const part of [S3.region, "s3", "aws4_request"]) k = await hmac(k, part);
  return { sig: hex(await hmac(k, toSign)), scope, signed: names.join(";") };
}
const amzNow = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

// A URL the phone or the dashboard can use directly, for `expires` seconds (PUT a part, GET a video).
export async function presign(method: "GET" | "PUT", key: string, query: Record<string, string> = {}, expires = 3600) {
  const { host, origin, path } = objectUrl(key);
  const amzDate = amzNow();
  const q: Record<string, string> = {
    ...query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${S3.keyId}/${amzDate.slice(0, 8)}/${S3.region}/s3/aws4_request`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": "host",
  };
  const { sig } = await signature(method, path, canonicalQuery(q), { host }, "UNSIGNED-PAYLOAD", amzDate);
  return `${origin}${path}?${canonicalQuery({ ...q, "X-Amz-Signature": sig })}`;
}

// A signed request made by the server itself (start, finish or cancel a multipart upload).
export async function s3(method: string, key: string, query: Record<string, string> = {}, body = "") {
  const { host, origin, path } = objectUrl(key);
  const amzDate = amzNow();
  const payloadHash = await sha256(body);
  const headers: Record<string, string> = { host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
  if (body) headers["content-type"] = "application/xml";
  const qs = canonicalQuery(query);
  const { sig, scope, signed } = await signature(method, path, qs, headers, payloadHash, amzDate);
  const { host: _h, ...send } = headers;
  return fetch(`${origin}${path}${qs ? "?" + qs : ""}`, {
    method,
    headers: { ...send, Authorization: `AWS4-HMAC-SHA256 Credential=${S3.keyId}/${scope}, SignedHeaders=${signed}, Signature=${sig}` },
    body: body || undefined,
  });
}

const tag = (xml: string, name: string) => (xml.match(new RegExp(`<${name}>([^<]*)</${name}>`)) ?? [])[1] ?? "";
const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const multipart = {
  async create(key: string, mime: string) {
    const { host, origin, path } = objectUrl(key);
    // Content-Type goes in as a signed header so the finished file plays with the right type.
    const amzDate = amzNow();
    const payloadHash = await sha256("");
    const headers: Record<string, string> = { host, "content-type": mime, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
    const { sig, scope, signed } = await signature("POST", path, "uploads=", headers, payloadHash, amzDate);
    const { host: _h, ...send } = headers;
    const res = await fetch(`${origin}${path}?uploads=`, {
      method: "POST",
      headers: { ...send, Authorization: `AWS4-HMAC-SHA256 Credential=${S3.keyId}/${scope}, SignedHeaders=${signed}, Signature=${sig}` },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Storage said ${res.status}: ${text.slice(0, 300)}`);
    const id = tag(text, "UploadId");
    if (!id) throw new Error("Storage gave no upload id");
    return id;
  },
  partUrl: (key: string, uploadId: string, n: number) => presign("PUT", key, { partNumber: String(n), uploadId }),
  async complete(key: string, uploadId: string, parts: { n: number; etag: string }[]) {
    const body = "<CompleteMultipartUpload>" + parts
      .sort((a, b) => a.n - b.n)
      .map((p) => `<Part><PartNumber>${p.n}</PartNumber><ETag>${xmlEsc('"' + p.etag.replace(/"/g, "") + '"')}</ETag></Part>`)
      .join("") + "</CompleteMultipartUpload>";
    const res = await s3("POST", key, { uploadId }, body);
    const text = await res.text();
    // Some stores answer 200 with an <Error> inside, so check the body too.
    if (!res.ok || /<Error>/.test(text)) return { ok: false, code: tag(text, "Code") || String(res.status), text: text.slice(0, 300) };
    return { ok: true };
  },
  async abort(key: string, uploadId: string) {
    await s3("DELETE", key, { uploadId }).then((r) => r.body?.cancel()).catch(() => {});
  },
  // Size of a finished file, or null if it isn't there.
  async head(key: string) {
    const res = await s3("HEAD", key);
    return res.ok ? Number(res.headers.get("content-length") ?? 0) : null;
  },
};
