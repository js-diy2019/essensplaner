import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { ImportWizard } from "@/components/import-wizard";
import { getSessionUser } from "@/server/auth/session";

export const metadata: Metadata = {
  title: "Rezept importieren · Essensplaner",
};

/**
 * Importseite (M2): URL eingeben → Vorschau (serverseitiger Abruf,
 * keine Speicherung) → im Editor korrigieren → über die vorhandene
 * Rezept-API speichern.
 */
export default async function ImportRecipePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  return (
    <div className="min-h-screen">
      <AppHeader email={user.email} />
      <main className="mx-auto w-full max-w-3xl px-4 py-6">
        <div className="mb-6 flex items-center gap-3">
          <Link
            href="/recipes"
            className="text-sm font-medium text-indigo-600 hover:text-indigo-500"
          >
            ← Zurück
          </Link>
          <h1 className="text-2xl font-semibold text-slate-900">
            Rezept importieren
          </h1>
        </div>
        <p className="mb-6 text-sm text-slate-600">
          Füge die URL einer öffentlich erreichbaren Rezeptseite ein. Die Seite
          wird vom Server abgerufen und ein Rezeptvorschlag erstellt – noch
          nichts wird gespeichert.
        </p>
        <ImportWizard />
      </main>
    </div>
  );
}
