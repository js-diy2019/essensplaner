import {
  index,
  pgTable,
  primaryKey,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { households } from "./households";
import { recipes } from "./recipes";

/**
 * Household-scoped recipe tags (M3).
 *
 * `name` keeps the original/last-used display form, `normalizedName` is the
 * comparison form (trimmed + lowercased) so "Vegan", "vegan" and " vegan "
 * are one tag per household while identical names in other households stay
 * separate.
 */
export const tags = pgTable(
  "tags",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 40 }).notNull(),
    normalizedName: varchar("normalized_name", { length: 40 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("tags_household_normalized_unique").on(t.householdId, t.normalizedName),
    index("tags_household_idx").on(t.householdId),
  ],
);

/**
 * Recipe ↔ tag links. Composite primary key prevents duplicates; both sides
 * cascade so deleting a recipe or tag removes the links.
 */
export const recipeTags = pgTable(
  "recipe_tags",
  {
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.recipeId, t.tagId] })],
);

export type Tag = typeof tags.$inferSelect;
export type RecipeTag = typeof recipeTags.$inferSelect;
