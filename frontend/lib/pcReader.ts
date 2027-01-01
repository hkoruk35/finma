/**
 * Robinhood bilgisayar programının okuma anahtarı (2027-01-01, kullanıcı talebi: program şifre sormadan bağlansın).
 * Yalnız `isPcReader` çağıran üç GET ucunu açar (Şef'in kaydı, deneyim notları ve SPY Opsiyon primleri); yönetim oturumu değildir, hiçbir şeyi değiştiremez.
 * Burada yalnız anahtarın SHA-256 özeti durur; anahtarın kendisi kullanıcının bilgisayarında şifrelidir. Kapatmak için özeti boşaltın.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

const KEY_SHA256 = "228babb55bf52159f4f4cecbd48ecc0e6c539e31dc22a7696842d0c8d0230c3a";

export function isPcReader(req: NextRequest, want = KEY_SHA256): boolean {
  const k = req.headers.get("x-boga-pc");
  if (!k || k.length > 100 || want.length !== 64 || req.method !== "GET") return false;
  return timingSafeEqual(createHash("sha256").update(k).digest(), Buffer.from(want, "hex"));
}
