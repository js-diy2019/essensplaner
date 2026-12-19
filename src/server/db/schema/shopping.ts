import {
  boolean,
  date,
  index,
  integer,
  jsonb,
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
 * M4 AP1: Persistente Einkaufslisten (Snapshot des Wochenplans).
 *
 * - Die Liste gehörig strikt zu einem Haushalt; mehrere Listen dürfen
 *   denselben Datumsbereich abdecken.
 * - Generierte Einträge speichern ihre Herkunft als validiertes JSONB
 *   (Rezept-ID/titel, Zutatentext, skalierte Menge, Planeintrag) OHNE FK
 *   auf Rezepte – ein späteres Rezept-Löschen zerstört den Snapshot nicht.
 * - Manuelle Einträge (`kind = manual`) bleiben beim Neuberechnen erhalten.
 */

/** Herkunft eines generierten Eintrags (Snapshot, keine Live-Abhängigkeit). */
export type ShoppingItemSource = {
  recipeId: string;
  recipeTitle: string;
  /** Originaltext der Zutatenzeile zum Generierungszeitpunkt. */
  ingredientRawText: string | null;
  /** Skalierte Einzelmenge als Decimal-String (ungekürzt, vor Rundung). */
  scaledQuantity: string | null;
  /** Zutatenname und Zubereitung zum Generierungszeitpunkt. */
  ingredientName: string;
  preparation: string | null;
  /** Verknüpfter Wochenplaneintrag, soweit vorhanden. */
  planEntryId: string | null;
  planDate: string | null;
};

export const shoppingLists = pgTable(
  "shopping_lists",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    /** Kalenderdatum, inklusive (Date-only). */
    startDate: date("start_date").notNull(),
    /** Kalenderdatum, inklusive (Date-only). */
    endDate: date("end_date").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Zeitpunkt der letzten Generierung bzw. Neuberechnung. */
    generatedAt: timestamp("generated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("shopping_lists_household_idx").on(t.householdId),
    index("shopping_lists_household_start_idx").on(t.householdId, t.startDate),
  ],
);

export const SHOPPING_ITEM_KINDS = ["generated", "manual"] as const;
export type ShoppingItemKind = (typeof SHOPPING_ITEM_KINDS)[number];

export const shoppingListItems = pgTable(
  "shopping_list_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shoppingListId: uuid("shopping_list_id")
      .notNull()
      .references(() => shoppingLists.id, { onDelete: "cascade" }),
    kind: text("kind").$type<ShoppingItemKind>().notNull(),
    displayName: varchar("display_name", { length: 300 }).notNull(),
    /** Unstrukturierter Originaltext (erhalten, nie geraten). */
    rawText: varchar("raw_text", { length: 500 }),
    quantity: numeric("quantity", { precision: 10, scale: 3 }),
    unit: varchar("unit", { length: 50 }),
    /** Name der Standardkategorie (siehe lib/shopping/categories.ts). */
    category: varchar("category", { length: 100 }).notNull().default("Sonstiges"),
    position: integer("position").notNull().default(0),
    /** Gruppierungsschlüssel der Aggregation (normalisiert). */
    aggregationKey: varchar("aggregation_key", { length: 300 }),
    checked: boolean("checked").notNull().default(false),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    /** Snapshot-Herkunft generierter Einträge (null bei manuellen). */
    source: jsonb("source").$type<ShoppingItemSource | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("shopping_items_list_idx").on(t.shoppingListId),
    index("shopping_items_list_position_idx").on(t.shoppingListId, t.position),
  ],
);

export type ShoppingList = typeof shoppingLists.$inferSelect;
export type ShoppingListItem = typeof shoppingListItems.$inferSelect;
