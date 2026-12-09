/**
 * v3.27 Gece gözlemi (3DTE CALL+PUT, gerçek zincir) — GET /api/admin/engine/{SPY|QQQ|IWM}/overnight
 * → { rows: bu sembolün son kayıtları (açık + kesin, yeni → eski), summary: { sym, pooled, bySlot } } — özet yalnız kesinleşen kayıtlardan.
 * Kayıtları sunucu zamanlayıcısı yazar (overnightScheduler); bu uç yalnız okur. Yön önerisi vermez.
 */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { ON_SLOTS, isOnSym, summarize, summarizePooled } from "@/lib/spyengine/overnight";
import { overnightView } from "@/lib/spyengine/overnightStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 30;

export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const sym = (await params).symbol.toUpperCase();
  if (!isOnSym(sym)) return NextResponse.json({ ok: false, error: "Gece gözlemi yalnız SPY · QQQ · IWM" }, { status: 400 });
  try {
    const v = await overnightView();
    const doneAll = v.done.map((r) => r.ev);
    const doneSym = doneAll.filter((e) => e.sym === sym);
    const rows = [...v.open, ...v.done].filter((r) => r.snap.sym === sym)
      .sort((a, b) => b.snap.t - a.snap.t).slice(0, 80);
    return NextResponse.json({
      ok: true, sym, now: Math.floor(Date.now() / 1000), rows,
      summary: {
        sym: summarize(doneSym),
        pooled: summarizePooled(doneAll),
        bySlot: ON_SLOTS.map((m) => ({ slot: m, sym: summarize(doneSym.filter((e) => e.slot === m)), pooled: summarizePooled(doneAll.filter((e) => e.slot === m)) })),
      },
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
