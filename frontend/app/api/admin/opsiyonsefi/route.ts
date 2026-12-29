/** Opsiyon Şefi (yalnız simülasyon): GET → anlık durum · POST ChefAct → yalnız "admin": otomasyon, adet, strike, elle al / ekle / kapat */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed, isStaffWriteAuthed } from "@/lib/apiAuth";
import { chefAct, chefView, type ChefAct } from "@/lib/optchef/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const H = { "Cache-Control": "no-store, max-age=0" };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function GET(req: NextRequest) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  try { return NextResponse.json({ ok: true, canWrite: isStaffWriteAuthed(req), ...(await chefView()) }, { headers: H }); }
  catch (e) { return NextResponse.json({ ok: false, error: msg(e) }, { status: 500 }); }
}

export async function POST(req: NextRequest) {
  if (!isStaffWriteAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  // başka siteden form gönderimi JSON olamaz (ön kontrol ister)
  if (!req.headers.get("content-type")?.startsWith("application/json")) return NextResponse.json({ ok: false, error: "Geçersiz istek" }, { status: 415 });
  const x = (await req.json().catch(() => null)) as ChefAct | null;
  if (!x || typeof x.a !== "string") return NextResponse.json({ ok: false, error: "Geçersiz işlem" }, { status: 400 });
  try { await chefAct(x); return NextResponse.json({ ok: true, error: null }, { headers: H }); }
  catch (e) { return NextResponse.json({ ok: false, error: msg(e) }, { status: 400, headers: H }); }
}
