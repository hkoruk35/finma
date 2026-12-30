/**
 * SPY Engine grafik işaretleri (saf): erken uyarı ⚡, giriş, çıkış, opsiyon +%20, dönüş uyarısı ⚠.
 * TEK KAYNAK: SPY Engine sayfası (TrackerEnginePage) ve SPY Opsiyon sayfası aynı işlevi çağırır, iki grafik birbirinden ayrılmaz.
 */
import type { ChartMark } from "@/components/admin/spyengine/LiveCharts";
import { nyDateTimeToEpoch, nyParts } from "./core";
import type { TrackAlert, TrackTrade } from "./tracker";
import type { TurnWarn } from "./turnWarn";

export interface EngineMarkInput {
  date: string;
  /** sayfada görülen erken uyarılar (ilk görüldüğü an) */ seen: { t: number; side: "CALL" | "PUT" | null; text: string }[];
  /** sunucuya kaydedilen uyarılar */ log: { date: string; clock: string; level: string; side: string | null; text: string }[];
  alerts: Pick<TrackAlert, "level" | "t" | "side" | "text">[];
  /** şu anki erken uyarı */ now: { t: number; side: string | null | undefined; text: string } | null;
  trades: Pick<TrackTrade, "entryTime" | "exitTime" | "side" | "tag" | "entry" | "exit" | "exitReason">[];
  tps: { date: string; side: "CALL" | "PUT"; tp?: { t: number } | null }[];
  turns: TurnWarn[];
  /** kapanmış sayılan son 5m dilim */ barClock: number;
}

export function engineMarks(x: EngineMarkInput): ChartMark[] {
  const { date } = x;
  if (!date) return [];
  const sd = (s: string | null | undefined) => (s === "CALL" || s === "PUT" ? s : null);
  const out: ChartMark[] = [];
  const warnAt = new Set<string>();
  const addWarn = (t: number, side: "CALL" | "PUT" | null, text: string) => {
    const k = `${side}|${Math.floor(t / 300)}`;
    if (warnAt.has(k)) return;
    warnAt.add(k);
    out.push({ t, kind: "warn", side, text });
  };
  for (const w of x.seen) if (nyParts(w.t).ymd === date) addWarn(w.t, w.side, w.text);
  // sunucuya kaydedilen canlı erken uyarılar (sayfa yeniden açıldıysa): kapanışa kalan saniyeden uyarı anı
  for (const a of x.log) {
    if (a.date !== date || a.level !== "HAZIRLAN") continue;
    const [hh, mm] = a.clock.split(":").map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
    const close = nyDateTimeToEpoch(date, hh * 60 + mm), left = Number(/(\d+) sn kaldı/.exec(a.text)?.[1] ?? 60);
    addWarn(close - Math.min(299, Math.max(1, left)), sd(a.side), a.text);
  }
  for (const a of x.alerts) if (a.level === "HAZIRLAN") addWarn(a.t + 300, sd(a.side), a.text);
  if (x.now) addWarn(x.now.t, sd(x.now.side), x.now.text);
  for (const t of x.trades) {
    out.push({ t: t.entryTime + 299, kind: "entry", side: t.side, text: `${t.tag} giriş ${t.entry.toFixed(2)}` });
    if (t.exitTime != null) out.push({ t: t.exitTime + 299, kind: "exit", side: t.side, text: `çıkış ${t.exit?.toFixed(2) ?? ""} ${t.exitReason ?? ""}` });
  }
  for (const r of x.tps) if (r.date === date && r.tp) out.push({ t: r.tp.t, kind: "tp", side: r.side, text: "+%20" });
  // v3.99 (kullanıcı: "⚡ işaretinin yanında açıklama da yazsın"): uyarının sonucu işaretin yanında yazar
  const fired = new Set(x.trades.map((t) => t.entryTime));
  for (const w of x.turns) out.push({ t: w.t - 1, kind: "turn", side: w.side, text: w.text });
  return out.map((m) => {
    if (m.kind !== "warn") return m;
    const bar = Math.floor(m.t / 300) * 300, s = m.side ? `${m.side} ` : "";
    return { ...m, label: fired.has(bar) ? `${s}uyarı, işlem açıldı` : x.barClock * 300 > bar ? `${s}uyarı, işlem açılmadı` : `${s}uyarı, mum kapanışı bekleniyor` };
  });
}
