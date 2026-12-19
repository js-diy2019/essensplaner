import {
  boolean,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { households } from "./households";
import { users } from "./users";

/**
 * Recipes of a household including ordered ingredient lines and steps.
 * Deleting a recipe removes its lines and steps (cascade).
 * Amounts and servings are SQL `numeric` (never floating point).
 */
export const recipes = pgTable(
  "recipes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description"),
    defaultServings: numeric("default_servings", { precision: 6, scale: 2 })
      .notNull()
      .default("4"),
    servingsLabel: varchar("servings_label", { length: 50 })
      .notNull()
      .default("Portionen"),
    sourceUrl: varchar("source_url", { length: 2048 }),
    sourceName: varchar("source_name", { length: 200 }),
    /**
     * Normalized comparison form of `source_url` (M3, duplicate detection).
     * Never unique – deliberate copies stay allowed; `source_url` itself
     * keeps the original user/import URL untouched.
     */
    sourceUrlCanonical: text("source_url_canonical"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("recipes_household_idx").on(t.householdId),
    index("recipes_household_updated_idx").on(t.householdId, t.updatedAt),
    index("recipes_created_by_idx").on(t.createdBy),
    index("recipes_household_source_canonical_idx").on(
      t.householdId,
      t.sourceUrlCanonical,
    ),
  ],
);

export const recipeIngredientLines = pgTable(
  "recipe_ingredient_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    rawText: varchar("raw_text", { length: 500 }),
    quantity: numeric("quantity", { precision: 10, scale: 3 }),
    unit: varchar("unit", { length: 50 }),
    ingredientName: varchar("ingredient_name", { length: 200 }).notNull(),
    preparation: varchar("preparation", { length: 300 }),
    isOptional: boolean("is_optional").notNull().default(false),
  },
  (t) => [
    index("recipe_ingredient_lines_recipe_position_idx").on(
      t.recipeId,
      t.position,
    ),
  ],
);

export const recipeSteps = pgTable(
  "recipe_steps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    text: varchar("text", { length: 2000 }).notNull(),
  },
  (t) => [
    index("recipe_steps_recipe_position_idx").on(t.recipeId, t.position),
  ],
);

export type Recipe = typeof recipes.$inferSelect;
export type RecipeIngredientLine = typeof recipeIngredientLines.$inferSelect;
export type RecipeStep = typeof recipeSteps.$inferSelect;
