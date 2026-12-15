// Private settings, the connected storage Google account and inspectors' phone links.
import { db } from "./common.ts";
import { googleConfigured, googleToken } from "./google.ts";
import { SITE } from "./notify.ts";

export async function sha256hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const randomKey = (bytes = 32) => {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const getConfig = async (key: string): Promise<string | null> => (await db.one("app_config", "value", { key }))?.value ?? null;
export const setConfig = (key: string, value: string | null) => db.upsert("app_config", { key, value });

// The storage Google account, if one is connected and the server has the Google client secret.
export async function googleLinked() {
  if (!googleConfigured()) return null;
  return await db.one("google_link", "*", { id: "1" });
}
export async function googleAccess() {
  const row = await googleLinked();
  if (!row) return null;
  return { row, token: await googleToken(row.refresh_token) };
}

// Makes (or replaces) an inspector's private phone link key. The old link stops working at once.
export async function issueInspectorKey(inspectorId: string) {
  const key = randomKey();
  const hash = await sha256hex(key);
  const had = await db.one("inspector_links", "inspector_id", { inspector_id: inspectorId });
  if (had) await db.update("inspector_links", { inspector_id: inspectorId }, { key_hash: hash, link_key: key, created_at: new Date().toISOString(), last_used_at: null });
  else await db.insert("inspector_links", { inspector_id: inspectorId, key_hash: hash, link_key: key });
  return key;
}
// The inspector's link for their messages: the one they have, or a new one if it was made
// before links were kept.
export async function inspectorLinkUrl(inspectorId: string) {
  const l = await db.one("inspector_links", "link_key", { inspector_id: inspectorId });
  const key = l?.link_key || await issueInspectorKey(inspectorId);
  return `${SITE}/inspect.html#k=${key}`;
}
