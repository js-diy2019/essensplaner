import { z } from "zod";

/**
 * Shared auth validation used by the API routes *and* the client forms,
 * so both sides apply exactly the same rules.
 */

/** E-Mail normalisieren: trimmen + lowercasen (Vergleich immer normalisiert). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const emailField = z
  .string({ error: "E-Mail-Adresse ist erforderlich." })
  .trim()
  .toLowerCase()
  .pipe(
    z
      .email({ message: "Bitte gib eine gültige E-Mail-Adresse ein." })
      .max(320, "E-Mail-Adresse darf höchstens 320 Zeichen haben."),
  );

/**
 * bcrypt kann nur 72 Bytes verarbeiten – darüber hinaus wird abgeschnitten,
 * deshalb begrenzen wir die Länge bereits in der Validierung.
 */
const passwordField = z
  .string({ error: "Passwort ist erforderlich." })
  .min(8, "Passwort muss mindestens 8 Zeichen lang sein.")
  .max(72, "Passwort darf höchstens 72 Zeichen lang sein.")
  .refine(
    (value) => Buffer.byteLength(value, "utf8") <= 72,
    "Passwort darf höchstens 72 Bytes lang sein.",
  );

export const loginSchema = z.object({
  email: emailField,
  password: passwordField,
});
export type LoginInput = z.infer<typeof loginSchema>;

export const registerSchema = loginSchema;
export type RegisterInput = z.infer<typeof registerSchema>;

/** Zod-Fehler in ein für die API geeignetes Feld-Fehler-Format bringen. */
export function flattenZodIssues(
  error: z.ZodError,
): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_";
    (fields[key] ??= []).push(issue.message);
  }
  return fields;
}
