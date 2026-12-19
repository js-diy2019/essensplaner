/**
 * M4 AP6: Feste Supermarkt-Reihenfolge mit genau zwölf Kategorien.
 * Unbekannte Zutaten landen konservativ in „Sonstiges“. Die Reihenfolge
 * bestimmt die spätere Darstellung (Sortierung der Einkaufsliste).
 */

export const SHOPPING_CATEGORIES = [
  "Getränke",
  "Brot & Backwaren",
  "Obst & Gemüse",
  "Fleisch & Wurst",
  "Fisch & Meeresfrüchte",
  "Kühl & Käse",
  "Vorrat & Trockenwaren",
  "Konserven & Gläser",
  "Gefrorenes",
  "Gewürze & Öle",
  "Süßes & Snacks",
  "Sonstiges",
] as const;

export type ShoppingCategory = (typeof SHOPPING_CATEGORIES)[number];

export const FALLBACK_CATEGORY: ShoppingCategory = "Sonstiges";

/** Position einer Kategorie in der festen Reihenfolge (Sonstiges = letzte). */
export function categoryOrder(category: string): number {
  const index = SHOPPING_CATEGORIES.indexOf(category as ShoppingCategory);
  return index === -1 ? SHOPPING_CATEGORIES.length - 1 : index;
}

/** Faltet für den Keyword-Vergleich (lowercase, umlautfrei). */
function fold(value: string): string {
  return value
    .toLowerCase()
    .replace(/ä/g, "a")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ß/g, "ss");
}

/**
 * Keyword-Regeln in genau der Prüfreihenfolge: spezifische Treffer
 * (Gefrorenes, Fleisch, Fisch …) zuerst, danach breitere Listen,
 * zuletzt Sonstiges. Ein Wortgrenzen-Check verhindert Treffer
 * innerhalb längerer Wörter.
 */
const CATEGORY_RULES: Array<{ category: ShoppingCategory; keywords: string[] }> = [
  {
    category: "Gefrorenes",
    keywords: ["tiefkuehl", "tk", "gefroren", "eis", "sorbet", "frozen"],
  },
  {
    category: "Fleisch & Wurst",
    keywords: [
      "hahnchen", "huhn", "puten", "truthahn", "schwein", "rind", "hack",
      "wurst", "salami", "schinken", "bacon", "schnitzel", "steak",
      "braten", "keule", "gyros", "kebab", "hähnchen", "pute",
    ],
  },
  {
    category: "Fisch & Meeresfrüchte",
    keywords: [
      "lachs", "thunfisch", "garnelen", "fisch", "krabben", "muscheln",
      "shrimp", "kabeljau", "schellfisch", "sardelle", "sardinen",
      "garnelen", "meeresfruechte",
    ],
  },
  {
    category: "Brot & Backwaren",
    keywords: [
      "brot", "broetchen", "brötchen", "baguette", "bagel", "toast",
      "ciabatta", "pita", "fladen", "croissant", "semmel", "backwaren",
    ],
  },
  {
    category: "Obst & Gemüse",
    keywords: [
      "zwiebel", "knoblauch", "kartoffel", "mohre", "paprika", "tomate",
      "gurke", "salat", "spinat", "brokkoli", "blumenkohl", "lauch",
      "sellerie", "zucchini", "aubergine", "champignon", "pilz", "ingwer",
      "fruehlingszwiebel", "apfel", "birne", "banane", "zitrone", "orange",
      "mandarine", "beere", "erdbeere", "himbeere", "brombeere", "traube",
      "kiwi", "mango", "ananas", "avocado", "kuerbis", "erbsen",
      "schnittlauch", "petersilie", "basilikum", "rosmarin", "thymian",
      "majoran", "minze", "physalis", "kokosnuss",
    ],
  },
  {
    category: "Gewürze & Öle",
    keywords: [
      "olivenol", "sonnenblumenol", "rapsol", "kokosol", "sesamol",
      "essig", "senf", "mayonnaise", "salz", "pfeffer", "paprikapulver",
      "chilipulver", "chiliflocken", "knoblauchpulver", "zwiebelpulver",
      "curry", "kurkuma", "cumin", "kreuzkummel", "oregano", "zimt",
      "muskat", "vanille", "gewuerz", "chili", "tomatenmark",
    ],
  },
  {
    category: "Kühl & Käse",
    keywords: [
      "milch", "joghurt", "quark", "butter", "sahne", "kaese", "gouda",
      "emmentaler", "mozzarella", "parmesan", "feta", "camembert",
      "ricotta", "creme fraiche", "ei", "eier", "frischkase", "schmand",
      "buttermilch", "sojamilch", "hafermilch", "mandelmilch",
    ],
  },
  {
    category: "Getränke",
    keywords: [
      "wasser", "saft", "limonade", "cola", "bier", "wein", "kaffee",
      "tee", "kakao", "mineralwasser", "apfelschorle", "brause",
      "kokoswasser",
    ],
  },
  {
    category: "Vorrat & Trockenwaren",
    keywords: [
      "mehl", "zucker", "reis", "nudel", "linsen", "haferflocken",
      "griess", "grieß", "speisestaerke", "backpulver", "hefe",
      "vanillezucker", "puderzucker", "honig", "sirup", "dinkelmehl",
      "weizenmehl", "roggenmehl", "polenta", "couscous", "bulgur",
      "quinoa", "hirse", "kicherbohnen", "kidneybohnen", "naturreis",
      "langkornreis", "basmati", "spaghetti", "penne", "makkaroni",
      "lasagneblaetter", "paniermehl", "musli", "müsli", "cornflakes",
      "mandeln", "haselnuesse", "walnuesse", "cashew", "kokosraspeln",
      "sesam", "sonnenblumenkerne", "kuerbiskerne", "sultaninen",
      "rosinen",
    ],
  },
  {
    category: "Konserven & Gläser",
    keywords: [
      "dose", "dosen", "glas", "glaeser", "passiert", "eingelegt",
      "sauerkraut", "pelati", "sugo", "marmelade", "gelee", "konfituere",
      "pesto", "essiggurken",
    ],
  },
  {
    category: "Süßes & Snacks",
    keywords: [
      "schokolade", "keks", "praline", "bonbon", "suessigkeit",
      "nougat", "marshmallow", "gummibaer", "chip", "cracker",
      "popcorn", "pudding", "torte", "kuchen", "muffin", "cookie",
      "brownie", "nutella",
    ],
  },
];

function containsKeyword(haystack: string, keyword: string): boolean {
  const index = haystack.indexOf(keyword);
  if (index === -1) return false;
  // Wortgrenze nur VORNE: kein Treffer innerhalb eines fremden Wortes.
  // Hinter dem Keyword sind Komposita erlaubt („Hähnchenbrust“,
  // „Hackfleisch“, „Mehl“ + Einheit) – die Keyword-Listen sind dafür
  // bewusst spezifisch genug.
  if (index > 0 && /[a-z0-9]/.test(haystack[index - 1])) return false;
  return true;
}

/**
 * Kategorie für eine (bereits normalisierte) Zutat bestimmen.
 * Name und Einheit zusammen werden geprüft („Bohnen, Dose“ → Konserven).
 */
export function categorize(name: string, unit: string | null): ShoppingCategory {
  const haystack = `${fold(name)} ${fold(unit ?? "")}`.replace(/\s+/g, " ");
  for (const rule of CATEGORY_RULES) {
    for (const keyword of rule.keywords) {
      if (containsKeyword(haystack, keyword)) return rule.category;
    }
  }
  return FALLBACK_CATEGORY;
}
