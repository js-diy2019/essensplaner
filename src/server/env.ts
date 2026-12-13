/**
 * Environment helpers with strict fallbacks. No secrets are ever logged.
 */

/** Öffentliche Registrierung: nur "false" (case-insensitiv) sperrt sie. */
export function registrationEnabled(): boolean {
  const raw = (process.env.REGISTRATION_ENABLED ?? "true").trim().toLowerCase();
  return raw !== "false" && raw !== "0" && raw !== "no";
}

/** AUTH_SECRET muss in der Produktion gesetzt sein (nie ausgeben). */
export function assertAuthSecret(): void {
  if (process.env.NODE_ENV === "production" && !process.env.AUTH_SECRET) {
    throw new Error("AUTH_SECRET is not set");
  }
}
