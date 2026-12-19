import { z } from "zod";
import { dateSchema, MAX_PLAN_RANGE_DAYS } from "./meal-plan";
import { daysInclusive } from "@/lib/planning/dates";
import { SHOPPING_CATEGORIES } from "@/lib/shopping/categories";

/**
 * M4 AP7: Validierung der Shopping-API – Zeitraumgleiche Regeln wie der
 * Wochenplan (Date-only, max. 62 Tage), feste Kategorien, konservative
 * Mengeneingabe (Komma oder Punkt, Speicherung als DB-Numerik).
 */

export const shoppingListGenerateSchema = z
  .object({
    from: dateSchema,
    to: dateSchema,
    title: z.string().trim().min(1).max(80).optional(),
  })
  .refine((value) => value.from <= value.to, {
    message: "Der Zeitraum beginnt vor dem Enddatum.",
    path: ["from"],
  })
  .refine(
    (value) => daysInclusive(value.from, value.to) <= MAX_PLAN_RANGE_DAYS,
    {
      message: "Der Zeitraum darf höchstens 62 Tage umfassen.",
      path: ["from"],
    },
  );

export const shoppingCategorySchema = z.enum(SHOPPING_CATEGORIES);

/** Menge: „1.5“ oder „1,5“ → Speicherform mit Punkt (max. 3 Nachkommastellen). */
const quantityInput = z
  .string()
  .trim()
  .regex(/^\d+([.,]\d{1,3})?$/, "Bitte eine gültige Menge eingeben.")
  .transform((value) => value.replace(",", "."));

export const manualShoppingItemSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  quantity: quantityInput.optional(),
  unit: z.string().trim().max(24).optional(),
  category: shoppingCategorySchema.optional(),
});

export const shoppingItemUpdateSchema = z
  .object({
    checked: z.boolean().optional(),
    category: shoppingCategorySchema.optional(),
    displayName: z.string().trim().min(1).max(120).optional(),
    quantity: quantityInput.optional(),
    unit: z.string().trim().max(24).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Mindestens ein Feld muss angegeben sein.",
  });

export type ShoppingListGenerateInput = z.infer<
  typeof shoppingListGenerateSchema
>;
export type ManualShoppingItemInput = z.infer<
  typeof manualShoppingItemSchema
>;
export type ShoppingItemUpdateInput = z.infer<typeof shoppingItemUpdateSchema>;
