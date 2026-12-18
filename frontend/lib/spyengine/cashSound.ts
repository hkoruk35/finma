/**
 * v3.52 (2026-12-18, kullanıcı talebi: "her kâr hedefine ulaştığında para kazanma sesi çalsın, yazar kasa açma sesi gibi").
 * Ses dosyası yok: Web Audio ile üretilir — tuş tıkı + çekmece "kunk" + iki zil ("ka-ching") + bozuk para tıkırtısı (~1 sn).
 * Yalnız tarayıcıda; ses bağlamı sayfanın kendisinden gelir (ilk tıklamada açılır).
 */
export function playCashRegister(ctx: AudioContext): void {
  const t0 = ctx.currentTime + 0.01;
  const out = ctx.createGain();
  out.gain.value = 0.9;
  out.connect(ctx.destination);

  /** kısa gürültü patlaması (bant geçiren): tuş ve çekmece */
  const noise = (at: number, dur: number, freq: number, q: number, vol: number) => {
    const n = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = freq;
    bp.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(bp);
    bp.connect(g);
    g.connect(out);
    src.start(at);
  };

  /** metal zil: uyumsuz kısmi tonlar, yüksek kısmiler daha çabuk söner */
  const bell = (at: number, f: number, vol: number, dur: number) => {
    for (const [m, v] of [[1, 1], [2.76, 0.45], [5.4, 0.25], [8.93, 0.12]] as const) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const end = at + dur / Math.sqrt(m);
      o.type = "sine";
      o.frequency.value = f * m;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(vol * v, at + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
      o.connect(g);
      g.connect(out);
      o.start(at);
      o.stop(end + 0.02);
    }
  };

  noise(t0, 0.04, 2600, 1.2, 0.5); // tuş
  noise(t0 + 0.06, 0.13, 850, 0.8, 0.7); // çekmece açılır
  bell(t0 + 0.12, 1568, 0.26, 1.2); // "ka-"
  bell(t0 + 0.24, 2093, 0.22, 1.0); // "-ching"
  for (let i = 0; i < 7; i++) bell(t0 + 0.36 + i * 0.045 + Math.random() * 0.03, 3200 + Math.random() * 2200, 0.05, 0.12); // bozuk paralar
}
