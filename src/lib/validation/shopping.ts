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
    /** M5 AP4: optionaler Serverstand für die Konfliktprüfung (409). */
    expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
  })
  .refine(
    (value) =>
      Object.keys(value).some((key) => key !== "expectedUpdatedAt"),
    { message: "Mindestens ein Feld muss angegeben sein." },
  );

/** M5 AP4: ein Eintrag der Änderungs-Queue (Batch-Synchronisation). */
export const SYNC_CHANGE_KINDS = [
  "checked",
  "unchecked",
  "manual-item-created",
  "manual-item-updated",
  "manual-item-deleted",
] as const;

export const syncChangeSchema = z.object({
  clientChangeId: z.string().uuid(),
  /** Bei manuellen Änderungen: client-generierte Item-ID (Idempotenz). */
  itemId: z.string().uuid().nullable(),
  change: z.enum(SYNC_CHANGE_KINDS),
  payload: z
    .object({
      displayName: z.string().trim().min(1).max(120).optional(),
      quantity: quantityInput.optional(),
      unit: z.string().trim().max(24).optional(),
      category: shoppingCategorySchema.optional(),
      position: z.number().int().min(0).max(10_000).optional(),
    })
    .nullish(),
  expectedServerUpdatedAt: z
    .string()
    .datetime({ offset: true })
    .nullable(),
  localTimestamp: z.string().datetime({ offset: true }),
});

/** M5 AP4: Batch-Request – feste Obergrenze gegen Payload-Übergriffe. */
export const MAX_SYNC_CHANGES = 200;

export const syncBatchSchema = z.object({
  changes: z.array(syncChangeSchema).min(1).max(MAX_SYNC_CHANGES),
});

export type SyncBatchInput = z.infer<typeof syncBatchSchema>;
export type SyncChangeInput = z.infer<typeof syncChangeSchema>;

export type ShoppingListGenerateInput = z.infer<
  typeof shoppingListGenerateSchema
>;
export type ManualShoppingItemInput = z.infer<
  typeof manualShoppingItemSchema
>;
export type ShoppingItemUpdateInput = z.infer<typeof shoppingItemUpdateSchema>;
