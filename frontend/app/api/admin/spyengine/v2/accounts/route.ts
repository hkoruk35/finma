/** Hesaplar (yalnız "admin"): GET → bugün · GET ?past=1 → bütün geçmiş · POST {capital|qty|tp|lock} → simülasyon ayarı · POST {a: buy|add|half|closeAll} → simülasyonda elle işlem (emir gitmez) */
import { NextRequest, NextResponse } from "next/server";
import { isStaffWriteAuthed } from "@/lib/apiAuth";
import { accountsView } from "@/lib/spyengine/accountsStore";
import { simAct } from "@/lib/spyengine/followStore";
import { setSimCfg } from "@/lib/spyengine/simCfg";
import type { SimAction } from "@/lib/spyengine/simRules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const H = { "Cache-Control": "no-store, max-age=0" };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function GET(req: NextRequest) {
  if (!isStaffWriteAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  try { return NextResponse.json({ ok: true, ...(await accountsView(!!req.nextUrl.searchParams.get("past"))) }, { headers: H }); }
  catch (e) { return NextResponse.json({ ok: false, error: msg(e) }, { status: 500 }); }
}
export async function POST(req: NextRequest) {
  if (!isStaffWriteAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  if (!req.headers.get("content-type")?.startsWith("application/json")) return NextResponse.json({ ok: false, error: "Geçersiz istek" }, { status: 415 });
  const x = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!x) return NextResponse.json({ ok: false, error: "Geçersiz istek" }, { status: 400 });
  try {
    if (x.a === undefined) await setSimCfg({ capital: x.capital, qty: x.qty, tp: x.tp, lock: x.lock });
    else if ((x.a === "buy" && (x.side === "CALL" || x.side === "PUT")) || (x.a === "add" && typeof x.id === "string") || x.a === "half" || x.a === "closeAll") await simAct(x as SimAction);
    else throw new Error("Geçersiz işlem");
    return NextResponse.json({ ok: true, ...(await accountsView(false)) }, { headers: H });
  }
  catch (e) { return NextResponse.json({ ok: false, error: msg(e) }, { status: 400 }); }
}
