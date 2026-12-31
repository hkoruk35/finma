/**
 * ROBINHOOD bağlantısı (sunucu; 2026-12-31, kullanıcı talebi). Robinhood'un ajan sunucusuna (MCP) OAuth 2.1 + PKCE ile bağlanır:
 * giriş ve izin Robinhood'un kendi sayfasında verilir, şifre bu siteye hiç gelmez. Anahtarlar shared_store'da AES-256-GCM ile şifreli durur
 * (`robinhood:auth`), tarayıcıya ve günlüğe yazılmaz. Yerelde ayrı kayıt kullanılır (`robinhooddev:auth`).
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const RH_MCP = "https://agent.robinhood.com/mcp/trading";
const REGISTER = "https://agent.robinhood.com/oauth/trading/register", AUTHORIZE = "https://robinhood.com/oauth", TOKEN = "https://api.robinhood.com/oauth2/token/", SCOPE = "internal";
const KEY = process.platform === "linux" ? "robinhood:auth" : "robinhooddev:auth";
const sec = () => Math.floor(Date.now() / 1000);

interface Auth { client: string; access: string; refresh: string | null; /** erişim anahtarının bitişi */ exp: number; /** ilk bağlantı */ at: number }
const G = globalThis as typeof globalThis & { __rhAuth?: { v: Auth | null | undefined; readAt: number; busy: Promise<Auth> | null; gen: number } };
const M = (G.__rhAuth ??= { v: undefined, readAt: 0, busy: null, gen: 0 });

/** Robinhood oturumu kapattı ya da hiç bağlanılmadı: kullanıcı yeniden bağlanmalı */
export class NotConnected extends Error {}

function cryptKey(): Buffer {
  const base = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!base) throw new Error("Sunucu anahtarı tanımlı değil");
  return createHmac("sha256", base).update("robinhood/v1 token key").digest();
}
export function seal(x: unknown): string {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", cryptKey(), iv), body = Buffer.concat([c.update(JSON.stringify(x), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}
export function unseal<T>(s: string): T | null {
  try {
    const b = Buffer.from(s, "base64url"), d = createDecipheriv("aes-256-gcm", cryptKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as T;
  } catch { return null; }
}

async function save(a: Auth | null): Promise<void> {
  const { error } = a
    ? await supabaseAdmin.from("shared_store").upsert({ key: KEY, value: { sealed: seal(a) }, updated_at: new Date().toISOString() }, { onConflict: "key" })
    : await supabaseAdmin.from("shared_store").delete().eq("key", KEY);
  M.v = a; M.readAt = sec();
  if (error) throw new Error(`Bağlantı kaydedilemedi: ${error.message}`);
}
async function load(): Promise<Auth | null> {
  if (M.v !== undefined) return M.v;
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", KEY).maybeSingle();
  if (error) throw new Error(`Bağlantı kaydı okunamadı: ${error.message}`);
  const s = (data?.value as { sealed?: string } | undefined)?.sealed;
  return (M.v = s ? unseal<Auth>(s) : null);
}
export const connectedAt = async (): Promise<number | null> => (await load())?.at ?? null;

const post = (url: string, body: BodyInit, type: string) => fetch(url, { method: "POST", headers: { "Content-Type": type, Accept: "application/json" }, body, cache: "no-store", signal: AbortSignal.timeout(15_000) });

export interface Pending { state: string; verifier: string; client: string; redirect: string; at: number }
/** Robinhood'a kaydolur, giriş adresini üretir. `pending` şifreli çerezde bekler. */
export async function beginConnect(redirect: string): Promise<{ url: string; pending: Pending }> {
  const r = await post(REGISTER, JSON.stringify({ client_name: "BogaStock", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }), "application/json");
  const client = r.ok ? ((await r.json()) as { client_id?: string }).client_id : null;
  if (!client) throw new Error(`Robinhood kaydı kabul etmedi (HTTP ${r.status})`);
  const pending: Pending = { state: randomBytes(24).toString("base64url"), verifier: randomBytes(48).toString("base64url"), client, redirect, at: sec() };
  const q = new URLSearchParams({ response_type: "code", client_id: client, redirect_uri: redirect, scope: SCOPE, state: pending.state, code_challenge: createHash("sha256").update(pending.verifier).digest("base64url"), code_challenge_method: "S256", resource: RH_MCP });
  return { url: `${AUTHORIZE}?${q}`, pending };
}
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

interface TokenReply { access_token?: string; refresh_token?: string; expires_in?: number; error?: string }
async function token(params: Record<string, string>): Promise<{ status: number; j: TokenReply }> {
  const r = await post(TOKEN, new URLSearchParams({ ...params, resource: RH_MCP }), "application/x-www-form-urlencoded");
  return { status: r.status, j: (await r.json().catch(() => ({}))) as TokenReply };
}
export async function finishConnect(p: Pending | null, q: { state: string | null; code: string | null; iss: string | null }): Promise<void> {
  if (!p || sec() - p.at > 900 || !q.state || !same(p.state, q.state)) throw new Error("Giriş süresi doldu ya da bu tarayıcıda başlatılmadı");
  if (q.iss && q.iss !== RH_MCP) throw new Error("Yanıt Robinhood'dan gelmedi");
  if (!q.code) throw new Error("İzin verilmedi");
  const { status, j } = await token({ grant_type: "authorization_code", code: q.code, redirect_uri: p.redirect, client_id: p.client, code_verifier: p.verifier });
  if (!j.access_token) throw new Error(`Robinhood anahtarı vermedi (HTTP ${status})`);
  M.gen++;
  await save({ client: p.client, access: j.access_token, refresh: j.refresh_token ?? null, exp: sec() + (j.expires_in ?? 3600), at: sec() });
}
/** Sitedeki anahtarları siler (Robinhood tarafındaki izin, Robinhood uygulamasından kaldırılır) */
export async function disconnect(): Promise<void> { M.gen++; await save(null); }

/** Geçerli erişim anahtarı; bitmek üzereyse yenilenir. `stale`: sunucunun reddettiği anahtar */
export async function accessToken(stale?: string): Promise<string> {
  const a = await load();
  if (!a) throw new NotConnected("Robinhood bağlı değil");
  if (a.access !== stale && a.exp - sec() > 120) return a.access;
  M.busy ??= (async () => {
    const gen = M.gen;
    if (!a.refresh) { await save(null); throw new NotConnected("Robinhood oturumu bitti, yeniden bağlan"); }
    const { status, j } = await token({ grant_type: "refresh_token", refresh_token: a.refresh, client_id: a.client });
    if (gen !== M.gen) throw new Error("Bağlantı bu sırada değişti");
    if (!j.access_token) {
      if (status === 400 || status === 401) { await save(null); throw new NotConnected("Robinhood oturumu kapandı, yeniden bağlan"); }
      throw new Error(`Robinhood oturumu yenilenemedi (HTTP ${status})`);
    }
    const n: Auth = { ...a, access: j.access_token, refresh: j.refresh_token ?? a.refresh, exp: sec() + (j.expires_in ?? 3600) };
    await save(n);
    return n;
  })().finally(() => { M.busy = null; });
  return (await M.busy).access;
}
