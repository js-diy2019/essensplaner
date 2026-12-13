/** Formatierungshelfer für Zahlen aus SQL-numeric (Strings). */

/** "4.00" → "4", "1.500" → "1,5" (deutsche Schreibweise). */
export function formatNumber(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString("de-DE", { maximumFractionDigits: 3 });
}

/** Portionen "6.00" → "6". */
export function formatServings(value: string | number): string {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString("de-DE", { maximumFractionDigits: 2 });
}
