import type { Metadata } from "next";
import { AppHeader } from "@/components/app-header";
import { LazyShoppingListView } from "@/components/lazy-views";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";



// Nutzerspezifisch (Session) – nie statisch rendern:
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Einkaufslisten",
  description:
    "Einkaufslisten aus dem Wochenplan erzeugen, abhaken und ergänzen.",
};

/**
 * M4 AP8: Einkaufslisten-Seite – Server-Wrapper sorgt für 401 ohne
 * Session, die Liste selbst lädt clientseitig über die Shopping-API.
 */
export default async function ShoppingListsPage(): Promise<React.JSX.Element> {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  return (
    <>
      <AppHeader email={user.email} />
      <main className="mx-auto max-w-4xl px-4 py-8">
      <header className="mb-6">
        <p className="text-sm font-semibold uppercase tracking-wide text-neutral-500">
          Alltag
        </p>
        <h1 className="text-2xl font-bold text-neutral-900">
          Einkaufslisten
        </h1>
        <p className="mt-2 text-sm text-neutral-600">
          Aus dem Wochenplan erzeugt, in festen Supermarkt-Kategorien –
          inklusive Herkunft pro Posten.
        </p>
        <a
          href="/meal-plan"
          className="mt-2 inline-block text-sm text-amber-800 hover:underline"
        >
          ← Zurück zum Wochenplan
        </a>
      </header>

      <LazyShoppingListView />
      </main>
    </>
  );
}
