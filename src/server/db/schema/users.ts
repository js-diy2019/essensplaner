import { pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

/**
 * Application users. Auth.js (Credentials provider, JWT sessions) only needs
 * the password hash stored here – no `accounts`/`sessions` tables are required
 * for this setup, which is why they are intentionally absent.
 *
 * `email` must always be stored normalized (trimmed + lowercased) by the
 * application before insert; the unique index relies on that.
 */
export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  passwordHash: varchar("password_hash", { length: 100 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export type User = typeof users.$inferSelect;
