import {
  index,
  pgTable,
  primaryKey,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { recipes } from "./recipes";
import { users } from "./users";

/**
 * Personal (not household-wide) favorites (M3).
 *
 * Composite primary key makes favoriting idempotent per user+recipe.
 * A user can only favorite recipes they can reach through their household –
 * enforced by every write path (never by the database alone). Cascade on
 * user/recipe delete cleans up rows.
 */
export const recipeFavorites = pgTable(
  "recipe_favorites",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.recipeId] }),
    index("recipe_favorites_recipe_idx").on(t.recipeId),
  ],
);

export type RecipeFavorite = typeof recipeFavorites.$inferSelect;
