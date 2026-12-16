/**
 * Yönetim (staff) oturum çerezi — `boga_auth` — imzalama ve doğrulama. TEK KAYNAK.
 *
 * 2026-10-17 güvenlik düzeltmesi: çerez eskiden düz rol metniydi ("admin" / "readonly" / "engine");
 * tarayıcıda `document.cookie = "boga_auth=admin"` yazan herkes /admin/** ve admin API'lerine giriyordu.
 * Artık değer: `v2.<rol>.<sonKullanma(unix sn)>.<girişAnı(unix sn)>.<HMAC-SHA256 base64url>` (girişAnı'sız eski `v1`
 * imzaları da süresi dolana dek geçerli). Eski düz çerezler REDDEDİLİR
 * (→ yeniden giriş). Rol kararı yalnız readStaffRole()'dan gelir; çerez değerini asla doğrudan karşılaştırmayın.
 *
 * Süre: 24 saat. Engine sayfası açıkken /api/auth/renew süreyi 24 saate tazeler, ama şifreyle girişten en geç
 * 7 gün sonra oturum kapanır (2026-12-16, kullanıcı onayı). Giriş anı imzanın içindedir, uzatma onu değiştirmez.
 *
 * Sır: BOGA_AUTH_SECRET (≥32 karakter). Tanımlı değilse sunucuda zaten bulunan Supabase service-role
 * anahtarından etiketli HMAC ile türetilir (deploy sırasında oturumlar kırılmasın diye); ikisi de yoksa
 * imzalama/doğrulama başarısız olur (fail-closed). Sırrı değiştirmek tüm yönetim oturumlarını düşürür.
 *
 * proxy.ts (Next 16 proxy = Node runtime), route handler'lar ve server component'ler aynı fonksiyonu kullanır.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

export const STAFF_COOKIE = "boga_auth";
export const STAFF_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24; // 24 saat

/** Uzatmalarla birlikte, şifreyle girişten itibaren en uzun oturum */
export const STAFF_SESSION_ABSOLUTE_MAX_SECONDS = 60 * 60 * 24 * 7;

export const STAFF_ROLE_VALUES = ["admin", "readonly", "engine"] as const;
export type StaffRole = (typeof STAFF_ROLE_VALUES)[number];

const VERSION = "v2";
const OLD_VERSION = "v1";

let cachedKey: Buffer | null | undefined;

function signingKey(): Buffer | null {
  if (cachedKey !== undefined) return cachedKey;
  const explicit = process.env.BOGA_AUTH_SECRET;
  if (explicit && explicit.length >= 32) {
    cachedKey = Buffer.from(explicit, "utf8");
  } else {
    const base = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
    cachedKey = base ? createHmac("sha256", base).update("boga_auth/v1 signing key").digest() : null;
  }
  return cachedKey;
}

function mac(key: Buffer, payload: string): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

const isStaffRoleValue = (v: string): v is StaffRole => (STAFF_ROLE_VALUES as readonly string[]).includes(v);

/** Giriş başarılı olduğunda (ya da uzatmada, ilk giriş anıyla) çereze yazılacak imzalı değer. Sır yoksa null (giriş reddedilmeli). */
export function signStaffSession(role: string, loginAt = Math.floor(Date.now() / 1000)): string | null {
  const key = signingKey();
  if (!key || !isStaffRoleValue(role)) return null;
  const exp = Math.min(Math.floor(Date.now() / 1000) + STAFF_SESSION_MAX_AGE_SECONDS, loginAt + STAFF_SESSION_ABSOLUTE_MAX_SECONDS);
  const payload = `${VERSION}.${role}.${exp}.${loginAt}`;
  return `${payload}.${mac(key, payload)}`;
}

/** Alanları ayırır; İMZAYI DOĞRULAMAZ. v1'de giriş anı = son kullanma − 24 saat. */
function parseToken(value: string): { role: StaffRole; exp: number; loginAt: number; payload: string; sig: string } | null {
  const parts = value.split(".");
  const isNew = parts[0] === VERSION && parts.length === 5;
  if (!isNew && !(parts[0] === OLD_VERSION && parts.length === 4)) return null;
  const sig = parts[parts.length - 1];
  const role = parts[1];
  if (!isStaffRoleValue(role) || !parts.slice(2, -1).every((p) => /^\d{1,12}$/.test(p))) return null;
  const exp = Number(parts[2]);
  return { role, exp, loginAt: isNew ? Number(parts[3]) : exp - STAFF_SESSION_MAX_AGE_SECONDS, payload: parts.slice(0, -1).join("."), sig };
}

/** Çerez değerini doğrular; imzası geçerli ve süresi dolmamışsa oturumu, aksi halde null döner. */
export function readStaffSession(value: string | null | undefined): { role: StaffRole; exp: number; loginAt: number } | null {
  const t = value ? parseToken(value) : null;
  if (!t || t.exp <= Math.floor(Date.now() / 1000)) return null;
  const key = signingKey();
  if (!key) return null;
  const expected = Buffer.from(mac(key, t.payload));
  const given = Buffer.from(t.sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (isRevokedEngineToken(value)) return null; // engellenen hesap (aşağıya bakın)
  return { role: t.role, exp: t.exp, loginAt: t.loginAt };
}

/** Çerez değerini doğrular; geçerli ve süresi dolmamışsa rolü, aksi halde null döner. */
export function readStaffRole(value: string | null | undefined): StaffRole | null {
  return readStaffSession(value)?.role ?? null;
}

/** İstekteki `boga_auth` çerezinden doğrulanmış rol (route handler'lar ve proxy.ts için). */
export function getStaffRole(req: Pick<NextRequest, "cookies">): StaffRole | null {
  return readStaffRole(req.cookies.get(STAFF_COOKIE)?.value);
}

/* ─── Engellenen yönetim hesapları (2026-11-10, kullanıcı talebi: şüpheli girişler) ─────────────────
 * - Giriş: app/api/auth/login bu e-postalara oturum açmaz, STAFF_BLOCKED_MESSAGE ile 403 döner.
 * - Açık oturumlar: çerez e-posta taşımadığı için, engellenen tek hesabın rolü olan "engine" için
 *   ENGINE_SESSIONS_NOT_BEFORE'dan önce imzalanmış tüm çerezler geçersiz sayılır (readStaffRole null döner).
 * - proxy.ts: engellenen oturumla /admin/** açılırsa çerezler silinir, giriş sayfası mesajı gösterir.
 * Engeli kaldırmak: e-postayı listeden çıkar (eski çerezler yine de geçersiz kalır → yeniden giriş). */
export const BLOCKED_STAFF_EMAILS: readonly string[] = ["afk2351@outlook.com"];
export const STAFF_BLOCKED_MESSAGE = "Şüpheli girişler nedeniyle erişiminiz engellendi.";
export const STAFF_USER_COOKIE = "boga_user";

/** Bu andan önce imzalanmış "engine" oturumları reddedilir (unix sn). */
const ENGINE_SESSIONS_NOT_BEFORE = Math.floor(Date.parse("2026-11-12T00:00:00Z") / 1000);

export function isBlockedStaffEmail(email: string | null | undefined): boolean {
  return !!email && BLOCKED_STAFF_EMAILS.includes(email.trim().toLowerCase());
}

/** İmzası geçerli ama iptal edilmiş eski bir "engine" oturumu mu? (imza kontrolünü readStaffRole yapar) */
function isRevokedEngineToken(value: string | null | undefined): boolean {
  const t = value ? parseToken(value) : null;
  return t?.role === "engine" && t.loginAt < ENGINE_SESSIONS_NOT_BEFORE;
}

/** proxy.ts: istek engellenen bir hesaba mı ait? (boga_user e-postası ya da iptal edilmiş engine çerezi) */
export function isBlockedStaffRequest(req: Pick<NextRequest, "cookies">): boolean {
  if (isBlockedStaffEmail(req.cookies.get(STAFF_USER_COOKIE)?.value)) return true;
  return isRevokedEngineToken(req.cookies.get(STAFF_COOKIE)?.value);
}
