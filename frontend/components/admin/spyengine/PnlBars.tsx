"use client";

/**
 * Sermaye sonucu çubuk grafiği (2026-12-10) — Önerilen İşlemler gün grafiği (son 7 / 30 gün) ve haftalık karşılaştırma sayfası.
 * a = ana seri (+%20 kâr al sonucu, $; yeşil/kırmızı) · b = ikinci seri (taşısaydık, $; mavi, isteğe bağlı) · kümülatif a çizgisi (isteğe bağlı).
 */

export interface PnlBar { key: string; label: string; a: number; b?: number; title: string }

const kfmt = (v: number) => {
  const s = v >= 0 ? "+" : "−", x = Math.abs(v);
  return x >= 1000 ? `${s}${(x / 1000).toFixed(x >= 10000 ? 0 : 1)}k` : `${s}${Math.round(x)}`;
};

export default function PnlBars({ items, aLabel, bLabel, cumulative = false, height = 210 }: { items: PnlBar[]; aLabel: string; bLabel?: string; cumulative?: boolean; height?: number }) {
  if (!items.length) return <div className="px-3 py-6 text-center text-[12.5px] text-slate-500">Bu dönemde sonuçlanmış işlem yok.</div>;
  const hasB = items.some((x) => x.b != null);
  const cum: number[] = [];
  items.reduce((acc, x, i) => (cum[i] = acc + x.a), 0);
  const vals = [0, ...items.map((x) => x.a), ...(hasB ? items.map((x) => x.b ?? 0) : []), ...(cumulative ? cum : [])];
  const max = Math.max(...vals), min = Math.min(...vals);
  const slot = Math.max(38, 900 / items.length);
  const W = items.length * slot + 56, padT = 18, padB = 30, H = height;
  const span = max - min || 1;
  const y = (v: number) => padT + ((max - v) / span) * (H - padT - padB);
  const y0 = y(0);
  const bw = hasB ? Math.min(14, slot * 0.32) : Math.min(24, slot * 0.55);
  const xOf = (i: number) => 48 + i * slot + slot / 2;
  return (
    <div className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ maxHeight: H + 40 }} role="img" aria-label={aLabel}>
        {[max, max / 2, 0, min / 2, min].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
          <g key={v}>
            <line x1={44} x2={W} y1={y(v)} y2={y(v)} stroke={v === 0 ? "#475569" : "#1c2635"} strokeWidth={v === 0 ? 1 : 0.6} strokeDasharray={v === 0 ? undefined : "3 3"} />
            <text x={40} y={y(v) + 3.5} textAnchor="end" fontSize={10} fill="#64748b">{kfmt(v)}</text>
          </g>
        ))}
        {items.map((x, i) => {
          const cx = xOf(i);
          const ax = hasB ? cx - bw - 1 : cx - bw / 2;
          return (
            <g key={x.key}>
              <title>{x.title}</title>
              <rect x={cx - slot / 2} y={padT} width={slot} height={H - padT - padB} fill="transparent" />
              <rect x={ax} y={Math.min(y(x.a), y0)} width={bw} height={Math.max(1, Math.abs(y(x.a) - y0))} rx={2} fill={x.a >= 0 ? "#22c55e" : "#ef4444"} opacity={0.85} />
              {hasB && x.b != null && <rect x={cx + 1} y={Math.min(y(x.b), y0)} width={bw} height={Math.max(1, Math.abs(y(x.b) - y0))} rx={2} fill="#38bdf8" opacity={0.55} />}
              <text x={hasB ? ax + bw / 2 : cx} y={x.a >= 0 ? y(x.a) - 4 : y(x.a) + 11} textAnchor="middle" fontSize={9.5} fill={x.a >= 0 ? "#86efac" : "#fca5a5"}>{kfmt(x.a)}</text>
              <text x={cx} y={H - 12} textAnchor="middle" fontSize={10} fill="#94a3b8">{x.label}</text>
            </g>
          );
        })}
        {cumulative && items.length > 1 && (
          <>
            <polyline points={cum.map((v, i) => `${xOf(i)},${y(v)}`).join(" ")} fill="none" stroke="#fbbf24" strokeWidth={1.6} />
            {cum.map((v, i) => <circle key={i} cx={xOf(i)} cy={y(v)} r={2.4} fill="#fbbf24"><title>{`kümülatif ${kfmt(v)} $`}</title></circle>)}
          </>
        )}
      </svg>
      <div className="flex flex-wrap gap-3 px-1 text-[11.5px] text-slate-500">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#22c55e]" />{aLabel}</span>
        {hasB && bLabel && <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#38bdf8]/60" />{bLabel}</span>}
        {cumulative && <span><span className="mr-1 inline-block h-0.5 w-3 bg-[#fbbf24] align-middle" />kümülatif ({aLabel})</span>}
        <span>· çubuğun üzerine gel: ayrıntı</span>
      </div>
    </div>
  );
}
