import { z } from "zod";
import { MEAL_SLOTS } from "@/server/db/schema/meal-plan";
import { isValidDate } from "@/lib/planning/dates";
import { parseTargetServings } from "@/lib/recipes/scaling/scale-recipe";

/** Kalenderdatum YYYY-MM-DD (echtes Datum, Date-only). */
export const dateSchema = z
  .string({ error: "Datum ist erforderlich." })
  .refine(isValidDate, "Datum muss ein gültiges Kalenderdatum (YYYY-MM-DD) sein.");

/** Geplante Menge: dieselben sinnvollen Grenzen wie die M3-Skalierung. */
export const plannedServingsSchema = z
  .string({ error: "Menge ist erforderlich." })
  .refine(
    (value) => parseTargetServings(value) !== null,
    "Menge muss größer als 0 sein (höchstens 9999, max.2 Nachkommastellen).",
  );

export const mealSlotSchema = z.enum(MEAL_SLOTS, {
  error: "Slot muss breakfast, lunch, dinner oder other sein.",
});

export const createMealPlanEntrySchema = z.object({
  recipeId: z.uuid("Rezept-ID ist ungültig."),
  date: dateSchema,
  slot: mealSlotSchema,
  servings: plannedServingsSchema,
  includeInShopping: z.boolean().optional().default(true),
});

export const updateMealPlanEntrySchema = z
  .object({
    date: dateSchema.optional(),
    slot: mealSlotSchema.optional(),
    servings: plannedServingsSchema.optional(),
    includeInShopping: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.date !== undefined ||
      value.slot !== undefined ||
      value.servings !== undefined ||
      value.includeInShopping !== undefined,
    "Mindestens ein Feld muss geändert werden.",
  );

/** Höchstens62 Tage pro Abfrage (einschließlich beider Grenzen). */
export const MAX_PLAN_RANGE_DAYS = 62;

export const mealPlanQuerySchema = z
  .object({
    from: dateSchema,
    to: dateSchema,
  })
  .refine((value) => isValidDate(value.from) && isValidDate(value.to), {
    message: "Ungültiges Datum.",
  })
  .refine((value) => value.from <= value.to, {
    message: "from darf nicht nach to liegen.",
  })
  .refine(
    (value) => {
      const from = new Date(`${value.from}T00:00:00Z`).getTime();
      const to = new Date(`${value.to}T00:00:00Z`).getTime();
      const days = Math.round((to - from) / 86_400_000) + 1;
      return days <= MAX_PLAN_RANGE_DAYS;
    },
    { message: "Zeitraum höchstens62 Tage." },
  );

export type CreateMealPlanEntryInput = z.infer<
  typeof createMealPlanEntrySchema
>;
export type UpdateMealPlanEntryInput = z.infer<
  typeof updateMealPlanEntrySchema
>;
