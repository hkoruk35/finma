/** SPY Opsiyon sayfasının prim verisi (yalnız okuma): GET ?occs=<SPY Engine'in önerdiği kontratlar>&otm=<onların OTM1 / OTM2'leri>&since=<sn>&have=<occ,occ> · ?atm=737 (OTM2 çifti) · ?engine=1 (SPY Engine'in bugünkü işlem ve uyarıları, grafik işaretleri için) · arşiv: ?days=1 (kayıtlı günler) · ?date=YYYY-MM-DD (o gün) */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { isPcReader } from "@/lib/pcReader";
import { listDays, readDay } from "@/lib/spyopt/archive";
import { engineNow } from "@/lib/spyopt/engineDay";
import { board, OCC, picksBoard } from "@/lib/spyopt/feed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: NextRequest) {
  if (!isEngineAuthed(req) && !isPcReader(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const p = req.nextUrl.searchParams, atm = p.get("atm"), since = Number(p.get("since") ?? 0);
  if ((atm && !/^\d{2,4}$/.test(atm)) || !Number.isFinite(since)) return NextResponse.json({ ok: false, error: "Geçersiz istek" }, { status: 400 });
  const date = p.get("date"), H = { headers: { "Cache-Control": "no-store, max-age=0" } };
  try {
    if (p.get("days")) return NextResponse.json({ ok: true, days: await listDays() }, H);
    if (p.get("engine")) return NextResponse.json({ ok: true, ...(await engineNow()) }, H);
    if (date) {
      const doc = /^\d{4}-\d{2}-\d{2}$/.test(date) ? await readDay(date) : null;
      return doc ? NextResponse.json({ ok: true, doc }, H) : NextResponse.json({ ok: false, error: "Bu günün kaydı yok" }, { status: 404 });
    }
    const occs = p.get("occs")?.split(",").slice(0, 12), otm = (p.get("otm") ?? "").split(",").filter(Boolean).slice(0, 24), have = new Set((p.get("have") ?? "").split(",").slice(0, 36));
    if (occs) {
      if (![...occs, ...otm].every((o) => OCC.test(o))) return NextResponse.json({ ok: false, error: "Geçersiz istek" }, { status: 400 });
      return NextResponse.json({ ok: true, ...(await picksBoard(occs, otm, have, since)) }, H);
    }
    return NextResponse.json({ ok: true, ...(await board(atm ? Number(atm) : null, have, since)) }, H);
  } catch (e) { return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 }); }
}
