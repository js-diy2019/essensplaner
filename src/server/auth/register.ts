import bcrypt from "bcryptjs";
import { getDb } from "@/server/db";
import {
  householdMembers,
  households,
  users,
} from "@/server/db/schema";
import {
  normalizeEmail,
  registerSchema,
} from "@/lib/validation/auth";

export type RegisterResult =
  | { ok: true; userId: string }
  | { ok: false; code: "VALIDATION_ERROR"; fields: Record<string, string[]> }
  | { ok: false; code: "EMAIL_TAKEN" }
  | { ok: false; code: "REGISTRATION_DISABLED" }
  | { ok: false; code: "INTERNAL_ERROR" };

const PG_UNIQUE_VIOLATION = "23505";
const BCRYPT_ROUNDS = 12;

/**
 * Legt Benutzer, persönlichen Haushalt und Owner-Mitgliedschaft
 * in EINER Datenbanktransaktion an.
 */
export async function registerUser(input: unknown): Promise<RegisterResult> {
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      fields: flattenIssues(parsed.error.issues),
    };
  }

  const email = normalizeEmail(parsed.data.email);
  const passwordHash = await bcrypt.hash(parsed.data.password, BCRYPT_ROUNDS);
  const db = getDb();

  try {
    const userId = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ email, passwordHash })
        .returning({ id: users.id });
      if (!user) throw new Error("user insert failed");

      const [household] = await tx
        .insert(households)
        .values({ name: "Mein Haushalt" })
        .returning({ id: households.id });
      if (!household) throw new Error("household insert failed");

      await tx.insert(householdMembers).values({
        householdId: household.id,
        userId: user.id,
        role: "owner",
      });

      return user.id;
    });

    return { ok: true, userId };
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { ok: false, code: "EMAIL_TAKEN" };
    }
    return { ok: false, code: "INTERNAL_ERROR" };
  }
}

function isUniqueViolation(err: unknown): boolean {
  // Drizzle kann Fehler wrappen – der pg-Fehlercode sitzt ggf. in `cause`.
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (typeof current === "object" && "code" in current) {
      if ((current as { code?: string }).code === PG_UNIQUE_VIOLATION) {
        return true;
      }
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function flattenIssues(
  issues: { path: PropertyKey[]; message: string }[],
): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_";
    (fields[key] ??= []).push(issue.message);
  }
  return fields;
}
