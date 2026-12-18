import { z } from "zod";

/**
 * Gemeinsame Zod-Schemas für Rezept-API und Rezepteditor-Formular.
 *
 * Leere Zutaten-/Schrittzeilen werden normalisiert (komplett leere Zeilen
 * verworfen), teilweise gefüllte Zeilen erzeugen Feldfehler. Nach dem
 * Normalisieren muss jeweils mindestens eine Zeile übrig bleiben.
 */

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 5_000;
const MAX_SERVINGS_LABEL = 50;
const MAX_SOURCE_URL = 2_048;
const MAX_SOURCE_NAME = 200;
const MAX_QUANTITY = 9_999_999_999.999; // numeric(10, 3)
const MAX_SERVINGS = 999_999.99; // numeric(6, 2)
const MAX_UNIT = 50;
const MAX_INGREDIENT_NAME = 200;
const MAX_PREPARATION = 300;
const MAX_RAW_TEXT = 500;
const MAX_STEP_TEXT = 2_000;

const trimmed = (max: number, tooLong: string, required?: string) =>
  z
    .string(required ? { error: required } : undefined)
    .transform((v) => v.trim())
    .pipe(z.string().max(max, tooLong));

/** Optionales Textfeld: trimmen, leere Eingaben als null speichern. */
const optionalText = (max: number, tooLong: string) =>
  trimmed(max, tooLong)
    .optional()
    .transform((v) => (v === undefined || v === "" ? null : v));

/** Menge: Dezimalzahl als String oder Zahl, endlich und >= 0. */
const quantityField = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === "number" ? String(v) : v.trim()))
  .pipe(z.string().max(20, "Menge ist zu lang."))
  .refine(
    (v) => v === "" || /^\d+(\.\d+)?$/.test(v),
    "Menge muss eine nicht-negative Zahl sein.",
  )
  .refine(
    (v) => v === "" || Number(v) <= MAX_QUANTITY,
    "Menge ist zu groß.",
  )
  .transform((v) => (v === "" ? null : v));

/** Standardportionen: > 0 und numerisch begrenzt. */
const servingsField = z
  .union([z.string(), z.number()])
  .transform((v, ctx) => {
    const n = typeof v === "number" ? v : Number(v.trim());
    if (!Number.isFinite(n)) {
      ctx.addIssue({ code: "custom", message: "Portionen müssen eine Zahl sein." });
      return z.NEVER;
    }
    if (n <= 0) {
      ctx.addIssue({ code: "custom", message: "Portionen müssen größer als 0 sein." });
      return z.NEVER;
    }
    if (n > MAX_SERVINGS) {
      ctx.addIssue({ code: "custom", message: "Portionen sind zu groß." });
      return z.NEVER;
    }
    return n.toFixed(2);
  });

/** Optionale HTTP(S)-URL. */
const sourceUrlField = z
  .string()
  .transform((v) => v.trim())
  .pipe(z.string().max(MAX_SOURCE_URL, "Quell-URL ist zu lang."))
  .refine((v) => {
    if (v === "") return true;
    try {
      const url = new URL(v);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }, "Quell-URL muss eine gültige HTTP- oder HTTPS-URL sein.")
  .transform((v) => (v === "" ? null : v));

export const ingredientLineSchema = z.object({
  rawText: optionalText(MAX_RAW_TEXT, "Zutatentext ist zu lang."),
  quantity: quantityField.optional(),
  unit: optionalText(MAX_UNIT, "Einheit ist zu lang."),
  ingredientName: trimmed(
    MAX_INGREDIENT_NAME,
    "Zutatenname ist zu lang.",
    "Zutatenname ist erforderlich.",
  ),
  preparation: optionalText(MAX_PREPARATION, "Zubereitung ist zu lang."),
  isOptional: z.boolean().optional().default(false),
});
export type IngredientLineInput = z.infer<typeof ingredientLineSchema>;

export const stepSchema = z.object({
  text: trimmed(
    MAX_STEP_TEXT,
    "Schritttext ist zu lang.",
    "Schritttext ist erforderlich.",
  ),
});
export type StepInput = z.infer<typeof stepSchema>;

const MAX_TAG_LENGTH = 40;
const MAX_TAGS_PER_RECIPE = 20;

/**
 * Ein Rezept-Tag (M3): getrimmt, max.40 Zeichen, keine Steuer-/Format-
 * zeichen. Die Normalisierung (Vergleichsform) erfolgt serverseitig im
 * Service – hier bleibt die Anzeigeform erhalten.
 */
export const tagSchema = z
  .string({ error: "Tag ist erforderlich." })
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .min(1, "Tag darf nicht leer sein.")
      .max(MAX_TAG_LENGTH, `Tag höchstens ${MAX_TAG_LENGTH} Zeichen.`)
      .refine(
        (value) => !/[\p{Cc}\p{Cf}]/u.test(value),
        "Tag enthält unzulässige Steuerzeichen.",
      ),
  );

export const recipeInputSchema = z.object({
  title: trimmed(
    MAX_TITLE,
    "Titel darf höchstens 200 Zeichen haben.",
    "Titel ist erforderlich.",
  ).pipe(z.string().min(1, "Titel ist erforderlich.")),
  description: trimmed(MAX_DESCRIPTION, "Beschreibung ist zu lang.")
    .optional()
    .transform((v) => (v === undefined || v === "" ? null : v)),
  defaultServings: servingsField,
  servingsLabel: trimmed(MAX_SERVINGS_LABEL, "Bezeichnung ist zu lang.")
    .optional()
    .transform((v) => (v === undefined || v === "" ? "Portionen" : v)),
  sourceUrl: sourceUrlField.optional(),
  sourceName: trimmed(MAX_SOURCE_NAME, "Quellenname ist zu lang.")
    .optional()
    .transform((v) => (v === undefined || v === "" ? null : v)),
  ingredientLines: z
    .array(ingredientLineSchema)
    // Komplett leere Zeilen (z. B. leere Editorzeile am Ende) verwerfen:
    .transform((lines) =>
      lines.filter((line) =>
        [
          line.rawText ?? "",
          line.quantity ?? "",
          line.unit ?? "",
          line.ingredientName,
          line.preparation ?? "",
        ].some((v) => v !== ""),
      ),
    )
    .refine((lines) => lines.length > 0, {
      message: "Mindestens eine Zutatenzeile ist erforderlich.",
    })
    .superRefine((lines, ctx) => {
      // Teilweise gefüllte Zeilen brauchen einen Zutatennamen.
      lines.forEach((line, index) => {
        if (line.ingredientName === "") {
          ctx.addIssue({
            code: "custom",
            path: [index, "ingredientName"],
            message: "Zutatenname ist erforderlich.",
          });
        }
      });
    }),
  steps: z
    .array(stepSchema)
    .transform((steps) => steps.filter((step) => step.text !== ""))
    .refine((steps) => steps.length > 0, {
      message: "Mindestens ein Zubereitungsschritt ist erforderlich.",
    }),
  // Tags sind optional – bestehende Rezeptformulare ohne Tags laufen weiter.
  tags: z
    .array(tagSchema)
    .max(
      MAX_TAGS_PER_RECIPE,
      `Höchstens ${MAX_TAGS_PER_RECIPE} Tags pro Rezept.`,
    )
    .optional(),
});

export type RecipeInput = z.infer<typeof recipeInputSchema>;
