export const money = (v: number) => `${v < 0 ? "−" : "+"}$${Math.abs(v).toFixed(2)}`;
export const pct1 = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(v * 100).toFixed(1).replace(".", ",")}`;
export const f2 = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2));
