/**
 * M4 AP5: Konservative Alias-Tabelle für die Einkaufs-Aggregation.
 *
 * Nur echte Äquivalente desselben Produkts (grammatikalische Formen und
 * gesicherte Synonyme). Bewusst KEINE semantischen Sprünge („Paprikaschote“
 * bleibt, was es ist) und kein Stemming.
 */

const ALIASES: Record<string, string> = {
  // Singular/Plural derselben Ware:
  tomate: "tomaten",
  zwiebel: "zwiebeln",
  karotte: "möhren",
  möhre: "möhren",
  moehre: "möhren",
  apfel: "äpfel",
  kartoffel: "kartoffeln",
  bohne: "bohnen",
  linse: "linsen",
  nudel: "nudeln",
  ei: "eier",
  zehe: "zehen",
  knolle: "knollen",
  scheibe: "scheiben",
  dose: "dosen",
  packung: "packungen",
  frühlingszwiebel: "frühlingszwiebeln",
  fruehlingszwiebel: "frühlingszwiebeln",
};

/**
 * Aggregationsschlüssel: Faltung (lowercase, umlautfrei) + Alias-Nachschlag.
 */
export function foldForAggregation(value: string): string {
  const folded = value
    .trim()
    .toLowerCase()
    .replace(/ä/g, "a")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ß/g, "ss")
    .replace(/\s+/g, " ");
  return ALIASES[folded] ?? folded;
}
