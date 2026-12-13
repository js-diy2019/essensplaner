import { describe, expect, it } from "vitest";
import {
  loginSchema,
  normalizeEmail,
  registerSchema,
} from "@/lib/validation/auth";

describe("normalizeEmail", () => {
  it("trimmt und kleinschreibt", () => {
    expect(normalizeEmail("  Max@EXAMPLE.de ")).toBe("max@example.de");
  });

  it("ist idempotent", () => {
    const once = normalizeEmail("USER@Example.COM");
    expect(normalizeEmail(once)).toBe(once);
  });
});

describe("loginSchema / registerSchema", () => {
  it("normalisiert die E-Mail direkt im Schema", () => {
    const result = loginSchema.safeParse({
      email: "  USER@Example.de ",
      password: "geheim123",
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.email).toBe("user@example.de");
  });

  it("akzeptiert gültige Daten", () => {
    expect(
      registerSchema.safeParse({
        email: "a@b.de",
        password: "geheim123",
      }).success,
    ).toBe(true);
  });

  it("lehnt ungültige E-Mail-Adressen ab", () => {
    for (const email of ["keine-mail", "@example.de", "a@b", ""]) {
      const result = registerSchema.safeParse({
        email,
        password: "geheim123",
      });
      expect(result.success, email).toBe(false);
    }
  });

  it("begrenzt die E-Mail-Länge auf 320 Zeichen", () => {
    const result = registerSchema.safeParse({
      email: `${"a".repeat(310)}@example.de`,
      password: "geheim123",
    });
    expect(result.success).toBe(false);
  });

  it("verlangt mindestens 8 Passwortzeichen", () => {
    for (const password of ["", "kurz123", "1234567"]) {
      const result = registerSchema.safeParse({
        email: "a@b.de",
        password,
      });
      expect(result.success, password).toBe(false);
    }
  });

  it("lehnt Passwörter über 72 Bytes ab (bcrypt-Grenze)", () => {
    const result = registerSchema.safeParse({
      email: "a@b.de",
      password: "x".repeat(73),
    });
    expect(result.success).toBe(false);

    const ok = registerSchema.safeParse({
      email: "a@b.de",
      password: "x".repeat(72),
    });
    expect(ok.success).toBe(true);
  });

  it("verlangt beide Felder (deutsche Meldungen)", () => {
    const result = registerSchema.safeParse({});
    expect(result.success).toBe(false);
    if (result.success) return;
    const messages = result.error.issues.map((i) => i.message);
    expect(messages).toContain("E-Mail-Adresse ist erforderlich.");
    expect(messages).toContain("Passwort ist erforderlich.");
  });
});
