// Stand-in for Google (OAuth, Drive, Gmail) and Telegram, for local tests only.
const http = require("http");
const log = [];
const sessions = {}; const files = {}; let n = 0;
const set = { meetScope: false, meetMode: "ok" };   // /_set?meetScope=1&meetMode=off|noopen|ok
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "PUT, OPTIONS, DELETE", "Access-Control-Allow-Headers": "content-range, content-type" };
const send = (res, code, obj, h = {}) => { res.writeHead(code, { "Content-Type": "application/json", ...cors, ...h }); res.end(obj === undefined ? "" : JSON.stringify(obj)); };
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
http.createServer((req, res) => {
  const chunks = []; req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const buf = Buffer.concat(chunks); const body = buf.toString();
    const u = new URL(req.url, "http://x"); const p = u.pathname;
    if (req.method === "OPTIONS") return send(res, 204);
    if (p === "/_log") return send(res, 200, log);
    if (p === "/_reset") { log.length = 0; return send(res, 200, {}); }
    if (p === "/_set") { if (u.searchParams.has("meetScope")) set.meetScope = u.searchParams.get("meetScope") === "1"; if (u.searchParams.has("meetMode")) set.meetMode = u.searchParams.get("meetMode"); return send(res, 200, set); }
    if (p === "/v2/spaces" && req.method === "POST") {
      const b = body ? JSON.parse(body) : {};
      log.push({ t: "meet", auth: req.headers.authorization, body: b });
      if (set.meetMode === "off") return send(res, 403, { error: { code: 403, message: "Google Meet REST API has not been used in project 123 before or it is disabled.", status: "PERMISSION_DENIED" } });
      if (set.meetMode === "noopen" && b.config?.accessType) return send(res, 400, { error: { code: 400, message: "Invalid access type.", status: "INVALID_ARGUMENT" } });
      const code = "abc-" + String(++n).padStart(4, "0") + "-xyz";
      return send(res, 200, { name: "spaces/" + code, meetingUri: "https://meet.google.com/" + code, meetingCode: code, config: b.config || {} });
    }
    if (p === "/token") {
      const f = new URLSearchParams(body);
      log.push({ t: "token", grant: f.get("grant_type") });
      if (f.get("grant_type") === "authorization_code") return send(res, 200, { access_token: "at1", refresh_token: "rt1", expires_in: 3600,
        scope: "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.send" + (set.meetScope ? " https://www.googleapis.com/auth/meetings.space.created" : ""),
        id_token: "x." + b64u({ email: "store@example.test" }) + ".y" });
      if (f.get("refresh_token") === "rt1") return send(res, 200, { access_token: "at2", expires_in: 3600 });
      return send(res, 400, { error: "invalid_grant" });
    }
    if (p === "/drive/v3/files" && req.method === "POST") { const id = "folder" + (++n); log.push({ t: "folder", body: JSON.parse(body) }); return send(res, 200, { id }); }
    if (p === "/upload/drive/v3/files") {
      const id = "s" + (++n); const meta = JSON.parse(body);
      sessions[id] = { total: Number(req.headers["x-upload-content-length"]), got: 0, meta, mime: req.headers["x-upload-content-type"] };
      log.push({ t: "start", origin: req.headers.origin, meta });
      return send(res, 200, {}, { Location: `http://${req.headers.host}/session/${id}` });
    }
    let m;
    if ((m = p.match(/^\/session\/(\w+)$/))) {
      const s = sessions[m[1]];
      if (!s) return send(res, 404, { error: "gone" });
      if (req.method === "DELETE") { delete sessions[m[1]]; return send(res, 499); }
      const cr = req.headers["content-range"] || "";
      const q = cr.match(/^bytes \*\/(\d+)$/); const r = cr.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
      if (r) {
        if (Number(r[1]) !== s.got) return send(res, 308, undefined, s.got ? { Range: `bytes=0-${s.got - 1}` } : {});
        s.got += buf.length; (s.bufs = s.bufs || []).push(buf); log.push({ t: "piece", via: req.headers["user-agent"]?.includes("Deno") ? "server" : "browser", len: buf.length });
      } else if (!q) return send(res, 400, { error: "bad range" });
      if (s.got >= s.total) {
        if (!s.file) { s.file = "f" + (++n); files[s.file] = { id: s.file, size: String(s.total), mimeType: s.mime, parents: s.meta.parents };
          Object.defineProperty(files[s.file], "data", { value: Buffer.concat(s.bufs || []), enumerable: false }); }
        return send(res, 200, { id: s.file, size: String(s.total), mimeType: s.mime });
      }
      return send(res, 308, undefined, s.got ? { Range: `bytes=0-${s.got - 1}` } : {});
    }
    if ((m = p.match(/^\/drive\/v3\/files\/(\w+)\/permissions$/))) {
      const b = JSON.parse(body); log.push({ t: "share", file: m[1], email: b.emailAddress, notify: u.searchParams.get("sendNotificationEmail") });
      if (/nogoogle/.test(b.emailAddress)) return send(res, 400, { error: { message: "No Google account for that address" } });
      return send(res, 200, { id: "p" + (++n) });
    }
    if ((m = p.match(/^\/drive\/v3\/files\/(\w+)$/)) && u.searchParams.get("alt") === "media") {
      const f = files[m[1]]; log.push({ t: "media", file: m[1], auth: req.headers.authorization, range: req.headers.range || "" });
      if (!f || !f.data) return send(res, 404, { error: { message: "not found" } });
      const r = (req.headers.range || "").match(/^bytes=(\d*)-(\d*)$/);
      if (!r) { res.writeHead(200, { "Content-Type": f.mimeType, "Content-Length": f.data.length }); return res.end(f.data); }
      const start = r[1] === "" ? Math.max(0, f.data.length - Number(r[2])) : Number(r[1]);
      const end = r[1] !== "" && r[2] !== "" ? Math.min(Number(r[2]), f.data.length - 1) : f.data.length - 1;
      if (start >= f.data.length) { res.writeHead(416, { "Content-Range": `bytes */${f.data.length}` }); return res.end(); }
      res.writeHead(206, { "Content-Type": f.mimeType, "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${f.data.length}` });
      return res.end(f.data.subarray(start, end + 1));
    }
    if ((m = p.match(/^\/drive\/v3\/files\/(\w+)$/)) && req.method === "DELETE") {
      log.push({ t: "delete", file: m[1], auth: req.headers.authorization });
      if (m[1].startsWith("fail")) return send(res, 403, { error: { message: "The user does not have sufficient permissions for this file." } });
      if (!files[m[1]]) return send(res, 404, { error: { message: "not found" } });
      delete files[m[1]]; res.writeHead(204, cors); return res.end();
    }
    if ((m = p.match(/^\/drive\/v3\/files\/(\w+)$/))) {
      if (m[1].startsWith("folder")) return send(res, 200, { id: m[1], trashed: false });
      return files[m[1]] ? send(res, 200, files[m[1]]) : send(res, 404, { error: { message: "not found" } });
    }
    if (p === "/gmail/v1/users/me/messages/send") {
      const raw = Buffer.from(JSON.parse(body).raw, "base64url").toString();
      const to = (raw.match(/^To: (.*)$/m) || [])[1]; const subj = (raw.match(/^Subject: =\?UTF-8\?B\?(.*)\?=$/m) || [])[1];
      const parts = [...raw.matchAll(/base64\r\n\r\n([\s\S]*?)\r\n--/g)].map((x) => Buffer.from(x[1].replace(/\r\n/g, ""), "base64").toString());
      const cc = (raw.match(/^Cc: (.*)$/m) || [])[1], replyTo = (raw.match(/^Reply-To: (.*)$/m) || [])[1];
      log.push({ t: "email", auth: req.headers.authorization, to, cc, replyTo, subject: Buffer.from(subj || "", "base64").toString(), text: parts[0] });
      return send(res, 200, { id: "m" + (++n) });
    }
    if ((m = p.match(/^\/bot([^/]+)\/(\w+)$/))) {
      const b = body ? JSON.parse(body) : {}; log.push({ t: "tg", method: m[2], token: m[1], body: b });
      if (m[2] === "getMe") return send(res, 200, { ok: true, result: { username: "mamabari_test_bot" } });
      return send(res, 200, { ok: true, result: { message_id: ++n } });
    }
    send(res, 404, { error: "mock: " + req.method + " " + p });
  });
}).listen(9998, "0.0.0.0", () => console.log("mock on 9998"));
