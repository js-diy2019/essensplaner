import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { getDb } from "@/server/db";
import { users } from "@/server/db/schema";
import { loginSchema } from "@/lib/validation/auth";
import { assertAuthSecret } from "@/server/env";

/**
 * Echter, aber ungültiger Hash: wird mit verglichen, wenn eine E-Mail-Adresse
 * nicht existiert, damit Timing nicht verrät, ob ein Konto existiert.
 */
const DUMMY_HASH =
  "$2b$12$GBM.F4yajAQ2dllpANlxfuPuLwgJNv/LjdbO7h6IR6Yev5hkZz9Dm";

assertAuthSecret();

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  trustHost: true,
  providers: [
    Credentials({
      credentials: {
        email: { label: "E-Mail", type: "email" },
        password: { label: "Passwort", type: "password" },
      },
      authorize: async (credentials) => {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;

        const { email, password } = parsed.data;
        const db = getDb();
        const rows = await db
          .select()
          .from(users)
          .where(eq(users.email, email))
          .limit(1);
        const user = rows[0];

        // Immer einen Hash vergleichen – auch wenn kein Konto existiert.
        const valid = await bcrypt.compare(
          password,
          user?.passwordHash ?? DUMMY_HASH,
        );
        if (!user || !valid) return null;

        return { id: user.id, email: user.email, name: user.email };
      },
    }),
  ],
  callbacks: {
    session({ session, token }) {
      if (token.sub && session.user) {
        session.user.id = token.sub;
      }
      return session;
    },
  },
});
