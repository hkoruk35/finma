/**
 * Hunter (scalp avcısı):
 *  GET              → anlık durum: açık işlemler, bugünün kaydı, endeks okumaları
 *  GET ?bars=SPY    → 1m mumlar (son günler + bugün, Tradier)
 *  GET ?report=1    → kapanan tüm işlemler (rapor)
 *  POST HunterAct   → yalnız "admin": aç/kapat, adet, işlemi kapat, gerçek hesaba bağla
 */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed, isStaffWriteAuthed } from "@/lib/apiAuth";
import { isHSym } from "@/lib/hunter/engine";
import { hunterAct, hunterBars, hunterReport, hunterView, type HunterAct } from "@/lib/hunter/store";
import { toCompact } from "@/lib/spyengine/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const H = { "Cache-Control": "no-store, max-age=0" };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function GET(req: NextRequest) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const p = req.nextUrl.searchParams, bars = p.get("bars")?.toUpperCase();
  try {
    if (bars) return isHSym(bars) ? NextResponse.json({ ok: true, m1: toCompact(await hunterBars(bars)) }, { headers: H }) : NextResponse.json({ ok: false, error: "Geçersiz sembol" }, { status: 400 });
    if (p.get("report")) return NextResponse.json({ ok: true, ...(await hunterReport()) }, { headers: H });
    return NextResponse.json({ ok: true, canWrite: isStaffWriteAuthed(req), ...(await hunterView()) }, { headers: H });
  } catch (e) { return NextResponse.json({ ok: false, error: msg(e) }, { status: 500 }); }
}

export async function POST(req: NextRequest) {
  if (!isStaffWriteAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  // başka siteden form gönderimi JSON olamaz (ön kontrol ister)
  if (!req.headers.get("content-type")?.startsWith("application/json")) return NextResponse.json({ ok: false, error: "Geçersiz istek" }, { status: 415 });
  const x = (await req.json().catch(() => null)) as HunterAct | null;
  if (!x || typeof x.a !== "string") return NextResponse.json({ ok: false, error: "Geçersiz işlem" }, { status: 400 });
  let error: string | null = null;
  try { await hunterAct(x); } catch (e) { error = msg(e); }
  return NextResponse.json({ ok: !error, error }, { status: error ? 400 : 200, headers: H });
}
