import {
  boolean,
  date,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { households } from "./households";
import { recipes } from "./recipes";
import { users } from "./users";

/**
 * M4 AP1: Wochenplaneinträge.
 *
 * - `date` ist ein reiner Kalendertag (SQL `date`, kein Timestamp) – es
 *   gibt keine UTC-Tagesverschiebung.
 * - Mehrere Einträge pro Datum+Slot und dasselbe Rezept mehrfach am selben
 *   Tag sind ausdrücklich erlaubt (kein Unique-Constraint).
 * - `servings` ist die geplante Menge (numeric wie überall, nie Float);
 *   sie verändert nie das Rezept.
 * - Löscht ein Rezept, fallen seine Planeinträge mit (cascade); bereits
 *   erzeugte Einkaufslisten-Snapshots haben keine FK und bleiben unberührt.
 */
export const MEAL_SLOTS = ["breakfast", "lunch", "dinner", "other"] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export const mealPlanEntries = pgTable(
  "meal_plan_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    /** Kalenderdatum als Date-only (YYYY-MM-DD). */
    date: date("date").notNull(),
    slot: text("slot").$type<MealSlot>().notNull(),
    /** Geplante Menge in Rezept-Portionen (Standard des Rezepts = Faktor1). */
    servings: numeric("servings", { precision: 6, scale: 2 }).notNull(),
    /** Reste-Einträge erscheinen im Plan, erzeugen aber keinen Bedarf. */
    includeInShopping: boolean("include_in_shopping").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("meal_plan_household_date_idx").on(t.householdId, t.date),
    index("meal_plan_recipe_idx").on(t.recipeId),
  ],
);

export type MealPlanEntry = typeof mealPlanEntries.$inferSelect;
