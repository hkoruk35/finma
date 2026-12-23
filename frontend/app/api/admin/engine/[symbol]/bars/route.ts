/** Mum arşivi: GET ?tf=5m|1m[&before=YYYY-MM(-DD)] → `before`'dan eski mumlar (5m: 3 ay · 1m: 3 gün). Depo: lib/spyengine/barStore.ts. */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { readBars } from "@/lib/spyengine/barStore";
import { isEngineSymbol } from "@/lib/spyengine/engines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const sym = (await params).symbol.toUpperCase();
  if (!isEngineSymbol(sym)) return NextResponse.json({ ok: false, error: "Geçersiz sembol" }, { status: 400 });
  const q = req.nextUrl.searchParams;
  const tf = q.get("tf") === "1m" ? "1m" : "5m";
  const before = q.get("before");
  if (before && !/^\d{4}-\d{2}(-\d{2})?$/.test(before)) return NextResponse.json({ ok: false, error: "Geçersiz tarih" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await readBars(sym, tf, before, 3)) }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
