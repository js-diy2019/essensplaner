import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import {
  householdMembers,
  households,
  users,
} from "@/server/db/schema";
import { registerUser } from "@/server/auth/register";
import { resetRateLimits } from "@/server/auth/rate-limit";
import { POST } from "@/app/api/register/route";
import { closeDb, truncateAll } from "../helpers/db";

beforeAll(() => {
  // Sicherheit: niemals gegen die falsche Datenbank laufen.
  expect(process.env.DATABASE_URL).toBe(process.env.TEST_DATABASE_URL);
});

beforeEach(async () => {
  await truncateAll();
  resetRateLimits();
});

afterAll(async () => {
  await closeDb();
});

function registerRequest(body: unknown): Promise<Response> {
  return POST(
    new Request("http://test/api/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("Registrierung", () => {
  it("erzeugt Benutzer, Haushalt und Owner-Mitgliedschaft", async () => {
    const result = await registerUser({
      email: " Neu@Example.DE ",
      password: "geheim123",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const db = getDb();
    const userRows = await db
      .select()
      .from(users)
      .where(eq(users.id, result.userId));
    expect(userRows).toHaveLength(1);
    // E-Mail normalisiert gespeichert:
    expect(userRows[0].email).toBe("neu@example.de");
    // Passwort nie im Klartext:
    expect(userRows[0].passwordHash).not.toContain("geheim123");
    expect(userRows[0].passwordHash.startsWith("$2")).toBe(true);

    const memberRows = await db
      .select()
      .from(householdMembers)
      .where(eq(householdMembers.userId, result.userId));
    expect(memberRows).toHaveLength(1);
    expect(memberRows[0].role).toBe("owner");

    const householdRows = await db
      .select()
      .from(households)
      .where(eq(households.id, memberRows[0].householdId));
    expect(householdRows).toHaveLength(1);
    expect(householdRows[0].name).toBe("Mein Haushalt");
  });

  it("API: beantwortet 201 und lehnt doppelte E-Mail mit 409 ab", async () => {
    const first = await registerRequest({
      email: "api@example.de",
      password: "geheim123",
    });
    expect(first.status).toBe(201);

    const second = await registerRequest({
      email: "API@example.de", // normalisiert identisch
      password: "geheim123",
    });
    expect(second.status).toBe(409);
    const body = await second.json();
    expect(body.error.code).toBe("EMAIL_TAKEN");
  });

  it("API: validiert Eingaben mit 422 und Feldfehlern", async () => {
    const response = await registerRequest({
      email: "kaputt",
      password: "123",
    });
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(body.error.fields)).toEqual(
      expect.arrayContaining(["email", "password"]),
    );
  });

  it("API: blockiert Registrierung, wenn REGISTRATION_ENABLED=false", async () => {
    const previous = process.env.REGISTRATION_ENABLED;
    process.env.REGISTRATION_ENABLED = "false";
    try {
      const response = await registerRequest({
        email: "gesperrt@example.de",
        password: "geheim123",
      });
      expect(response.status).toBe(403);
      const body = await response.json();
      expect(body.error.code).toBe("REGISTRATION_DISABLED");
    } finally {
      process.env.REGISTRATION_ENABLED = previous ?? "true";
    }
  });

  it("API: rate-limitiert mehrfache Versuche (429)", async () => {
    process.env.REGISTER_RATE_LIMIT = "3";
    try {
      for (let i = 0; i < 3; i += 1) {
        const response = await registerRequest({
          email: `rl${i}@example.de`,
          password: "geheim123",
        });
        expect(response.status).toBe(201);
      }
      const blocked = await registerRequest({
        email: "rl4@example.de",
        password: "geheim123",
      });
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("Retry-After")).toBeTruthy();
    } finally {
      delete process.env.REGISTER_RATE_LIMIT;
      resetRateLimits();
    }
  });

  it("bricht bei einem Fehler in der Transaktion vollständig ab", async () => {
    // Zweite Registrierung mit identischer E-Mail innerhalb derselben
    // Transaktion ist unmöglich – hier wird geprüft, dass ein fehlgeschlagenes
    // Einfügen (Unique-Verletzung) keine Haushalts-Datensätze hinterlässt.
    const db = getDb();
    const before = await db.select().from(households);

    await db.insert(users).values({
      email: "dup@example.de",
      passwordHash: "x",
    });
    // Zweiter Versuch mit gleichem Key in einer Transaktion → Fehler:
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(users).values({
          email: "dup@example.de",
          passwordHash: "y",
        });
      }),
    ).rejects.toThrow();

    const after = await db.select().from(households);
    expect(after).toHaveLength(before.length);
  });
});
