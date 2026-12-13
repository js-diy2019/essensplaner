import {
  pgTable,
  primaryKey,
  timestamp,
  uuid,
  varchar,
  pgEnum,
  index,
} from "drizzle-orm/pg-core";
import { users } from "./users";

export const householdRoleEnum = pgEnum("household_role", ["owner", "member"]);

/**
 * A household owns recipes. Every user gets a personal household
 * ("Mein Haushalt") created in the same transaction as the registration.
 * Invitation/team UI is out of scope for M1, the model is prepared for it.
 */
export const households = pgTable(
  "households",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 100 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("households_name_idx").on(t.name)],
);

export const householdMembers = pgTable(
  "household_members",
  {
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: householdRoleEnum("role").notNull().default("member"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    // A user can be a member of a household only once.
    primaryKey({ columns: [t.householdId, t.userId] }),
    index("household_members_user_idx").on(t.userId),
  ],
);

export type Household = typeof households.$inferSelect;
export type HouseholdMember = typeof householdMembers.$inferSelect;
