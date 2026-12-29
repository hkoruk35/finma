/**
 * v3.98 (KULLANICI KURALI 2026-12-29: "Şef 12'den sonra kurala uyuyor ama engine işlem açıp takip ediyor") — 12:00 kuralında TEK ÖLÇÜ: BOGA Şef.
 * Şef 12:00'ye kadar (12:00 dakikası dahil) alış yapmadıysa motor da o gün yeni işlem açmaz. Süreç içi kayıt: sunucuda chiefNoonStore ve followStore doldurur,
 * motor okur; sayfa değeri API'den alır. Şef kaydı yoksa null → motor kendi işlemine bakar (eski davranış).
 */
const G = globalThis as typeof globalThis & { __bogaChiefNoon?: Record<string, boolean> };
export const chiefNoonOf = (date: string): boolean | null => G.__bogaChiefNoon?.[date] ?? null;
export function putChiefNoon(date: string, bought: boolean): void { (G.__bogaChiefNoon ??= {})[date] = bought; }
