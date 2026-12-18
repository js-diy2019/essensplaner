import "server-only";
import { auth } from "@/server/auth";

export type SessionUser = {
  id: string;
  email: string;
};

/**
 * Liest den angemeldeten Benutzer serverseitig aus der Session.
 * Gibt null zurück, wenn niemand angemeldet ist.
 *
 * Wird in Route Handlern und in Seit-Komponenten hinter einer
 * <Suspense>-Grenze aufgerufen (Cache Components).
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  const id = session?.user?.id;
  const email = session?.user?.email;
  if (!id || !email) return null;
  return { id, email };
}

/** Wie getSessionUser, wirft aber einen Fehler statt null zurückzugeben. */
export async function requireSessionUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    throw new Error("UNAUTHORIZED");
  }
  return user;
}
