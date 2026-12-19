import type { Metadata } from "next";
import { LazyShoppingListView } from "@/components/lazy-views";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Geteilte Einkaufsliste",
  description: "Nur-Leseansicht einer geteilten Einkaufsliste.",
};

/**
 * M4 AP9: Öffentliche Nur-Lese-Ansicht einer Einkaufsliste über den
 * Share-Token. Keine Session, keine Schreibzugriffe – die Komponente
 * lädt ausschließlich über den geteilten Endpunkt.
 */
export default async function SharedShoppingListPage({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<React.JSX.Element> {
  const { token } = await params;

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <header className="mb-6">
        <p className="text-sm font-semibold uppercase tracking-wide text-neutral-500">
          Nur-Leseansicht
        </p>
        <h1 className="text-2xl font-bold text-neutral-900">
          Geteilte Einkaufsliste
        </h1>
        <p className="mt-2 text-sm text-neutral-600">
          Diese Ansicht ist öffentlich über den Link erreichbar und erlaubt
          keine Änderungen.
        </p>
      </header>

      <LazyShoppingListView sharedToken={token} />
    </main>
  );
}
