import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { RegisterForm } from "@/components/register-form";
import { getSessionUser } from "@/server/auth/session";
import { registrationEnabled } from "@/server/env";

export const metadata: Metadata = {
  title: "Registrieren · Essensplaner",
};

export default async function RegisterPage() {
  const user = await getSessionUser();
  if (user) redirect("/recipes");

  const enabled = registrationEnabled();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <h1 className="text-2xl font-semibold text-slate-900">
          Konto erstellen
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Registriere dich, um deinen eigenen Haushalt anzulegen.
        </p>
        {enabled ? (
          <RegisterForm />
        ) : (
          <div className="mt-6">
            <p
              role="status"
              className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200"
            >
              Die Registrierung ist derzeit deaktiviert.
            </p>
            <p className="mt-4 text-sm text-slate-600">
              <Link
                href="/login"
                className="font-medium text-indigo-600 hover:text-indigo-500"
              >
                Zur Anmeldung
              </Link>
            </p>
          </div>
        )}
        <p className="mt-4 text-sm text-slate-600">
          Bereits ein Konto?{" "}
          <Link
            href="/login"
            className="font-medium text-indigo-600 hover:text-indigo-500"
          >
            Anmelden
          </Link>
        </p>
      </div>
    </main>
  );
}
