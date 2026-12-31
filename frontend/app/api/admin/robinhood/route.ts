/**
 * Robinhood sayfası — yalnız "admin" rolü (kişisel hesap verisi; readonly ve engine rolleri göremez). Emir ucu YOK.
 *  GET ?acc=<son 4 hane>&days=1|7|30 → bağlantı, bakiye, açık pozisyonlar, emir geçmişi
 *  POST {a:"connect"} → Robinhood giriş adresi · {a:"disconnect"} → sitedeki anahtarları siler
 */
import { NextRequest, NextResponse } from "next/server";
import { isStaffWriteAuthed } from "@/lib/apiAuth";
import { beginConnect, disconnect, seal } from "@/lib/robinhood/auth";
import { rhReset } from "@/lib/robinhood/mcp";
import { rhForget, rhView } from "@/lib/robinhood/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const H = { "Cache-Control": "no-store, max-age=0" };
const no = () => NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
const bad = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: H });

export async function GET(req: NextRequest) {
  if (!isStaffWriteAuthed(req)) return no();
  const p = req.nextUrl.searchParams, acc = p.get("acc"), days = Number(p.get("days") ?? 1);
  if ((acc && !/^\w{4}$/.test(acc)) || ![1, 7, 30].includes(days)) return bad("Geçersiz istek", 400);
  try { return NextResponse.json({ ok: true, ...(await rhView(acc, days)) }, { headers: H }); } catch (e) { return bad(e instanceof Error ? e.message : String(e), 502); }
}

export async function POST(req: NextRequest) {
  if (!isStaffWriteAuthed(req)) return no();
  if (!req.headers.get("content-type")?.startsWith("application/json")) return bad("Geçersiz istek", 415); // başka siteden form gönderilemesin
  const x = (await req.json().catch(() => null)) as { a?: string } | null;
  try {
    if (x?.a === "disconnect") { await disconnect(); rhReset(); rhForget(); return NextResponse.json({ ok: true }, { headers: H }); }
    if (x?.a !== "connect") return bad("Geçersiz işlem", 400);
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "", site = host === "www.bogastock.com" ? host : "bogastock.com"; // çerez dönüşte aynı adreste olmalı
    const { url, pending } = await beginConnect(`https://${site}/api/admin/robinhood/callback`);
    const r = NextResponse.json({ ok: true, url }, { headers: H });
    r.cookies.set("rh_oauth", seal(pending), { httpOnly: true, secure: true, sameSite: "lax", maxAge: 900, path: "/api/admin/robinhood" });
    return r;
  } catch (e) { return bad(e instanceof Error ? e.message : String(e), 502); }
}
