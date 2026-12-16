/**
 * Yönetim oturumunu uzatır (engine sayfası açıkken components/admin/spyengine/SessionGuard.tsx çağırır).
 * Yalnız hâlâ GEÇERLİ oturum uzar; süresi dolan şifreyle girer. Giriş anından 7 gün sonrası aşılamaz (lib/staffSession.ts).
 * Her uzatmada hesap `admins` tablosundan yeniden denetlenir: silinen, rolü değişen ya da engellenen hesap uzatılmaz.
 */
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import {
  STAFF_COOKIE,
  STAFF_SESSION_MAX_AGE_SECONDS,
  STAFF_USER_COOKIE,
  isBlockedStaffRequest,
  readStaffSession,
  signStaffSession,
} from "@/lib/staffSession";

/** bu kadar tazeyse yeniden imzalanmaz */
const FRESH_SECONDS = STAFF_SESSION_MAX_AGE_SECONDS - 30 * 60;

export async function POST(req: NextRequest) {
  const s = readStaffSession(req.cookies.get(STAFF_COOKIE)?.value);
  if (!s || isBlockedStaffRequest(req)) return NextResponse.json({ ok: false, error: "Oturum süresi doldu" }, { status: 401 });

  const now = Math.floor(Date.now() / 1000);
  const keep = () => NextResponse.json({ ok: true, exp: s.exp }, { headers: { "Cache-Control": "no-store" } });
  const email = req.cookies.get(STAFF_USER_COOKIE)?.value?.toLowerCase();
  if (s.exp - now > FRESH_SECONDS || !email) return keep();

  const { data: user } = await supabaseAdmin.from("admins").select("role").eq("email", email).maybeSingle();
  const token = user?.role === s.role ? signStaffSession(s.role, s.loginAt) : null;
  const exp = readStaffSession(token)?.exp;
  if (!token || !exp || exp <= s.exp) return keep(); // uzatılamadı: mevcut oturum kendi süresinde biter

  const res = NextResponse.json({ ok: true, exp }, { headers: { "Cache-Control": "no-store" } });
  const opts = { httpOnly: true, secure: true, sameSite: "lax", maxAge: exp - now, path: "/" } as const;
  res.cookies.set(STAFF_COOKIE, token, opts);
  res.cookies.set(STAFF_USER_COOKIE, email, opts);
  return res;
}
