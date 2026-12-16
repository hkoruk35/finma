/**
 * Gerçek opsiyon primleri (v3.40 · yalnız SPY, Tradier):
 *  GET ?c=CALL|693|2026-12-16,…  → bugünün 1m mumları + canlı alış/satış (Kontrat paneli)
 *  GET ?date=YYYY-MM-DD          → o günün prim arşivi (kontrat mumları + dayanak)
 *  GET                           → arşivi olan günler
 * Depo: lib/spyengine/optPremStore.ts.
 */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { isEngineSymbol } from "@/lib/spyengine/engines";
import type { OptSide } from "@/lib/spyengine/optionPick";
import { listPremDays, premLive, readPremDoc } from "@/lib/spyengine/optPremStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };
const C_RE = /^(CALL|PUT)\|(\d{1,5}(?:\.\d{1,3})?)\|(\d{4}-\d{2}-\d{2})$/;

export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const sym = (await params).symbol.toUpperCase();
  if (!isEngineSymbol(sym)) return NextResponse.json({ ok: false, error: "Geçersiz sembol" }, { status: 400 });
  try {
    const q = req.nextUrl.searchParams;
    const c = q.get("c");
    if (c != null) {
      const want = c.split(",").map((x) => x.match(C_RE)).filter((m): m is RegExpMatchArray => !!m)
        .map((m) => ({ side: m[1] as OptSide, strike: Number(m[2]), expiry: m[3] }));
      const live = await premLive(sym, want);
      return NextResponse.json({ ok: !!live, live, error: live ? undefined : "gerçek prim yok" }, { headers: NO_STORE });
    }
    const date = q.get("date");
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ ok: false, error: "Geçersiz tarih" }, { status: 400 });
      return NextResponse.json({ ok: true, doc: await readPremDoc(sym, date) }, { headers: NO_STORE });
    }
    return NextResponse.json({ ok: true, days: await listPremDays(sym) }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
