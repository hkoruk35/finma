/** Robinhood girişinden dönüş: izin kodunu anahtara çevirir, sayfaya geri yollar. Yalnız girişi başlatan tarayıcı (şifreli çerez) ve "admin" rolü. */
import { NextRequest, NextResponse } from "next/server";
import { isStaffWriteAuthed } from "@/lib/apiAuth";
import { finishConnect, unseal, type Pending } from "@/lib/robinhood/auth";
import { rhReset } from "@/lib/robinhood/mcp";
import { rhForget } from "@/lib/robinhood/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const c = req.cookies.get("rh_oauth")?.value, p = c ? unseal<Pending>(c) : null, q = req.nextUrl.searchParams;
  let to = "";
  if (!isStaffWriteAuthed(req)) to = "?hata=Yetkisiz";
  else try {
    await finishConnect(p, { state: q.get("state"), code: q.get("code"), iss: q.get("iss") });
    rhReset(); rhForget();
  } catch (e) { to = `?hata=${encodeURIComponent((e instanceof Error ? e.message : "Bağlantı kurulamadı").slice(0, 120))}`; }
  // göreli adres: sunucu proxy arkasında olduğu için req.url iç adresi gösterir
  const r = new NextResponse(null, { status: 303, headers: { Location: `/admin/robinhood${to}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  r.cookies.set("rh_oauth", "", { httpOnly: true, secure: true, sameSite: "lax", maxAge: 0, path: "/api/admin/robinhood" });
  return r;
}
