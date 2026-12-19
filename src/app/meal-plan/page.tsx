import type { Metadata } from "next";
import { LazyWeekPlan } from "@/components/lazy-views";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";

// Die Wochenplan-Ansicht bestimmt „heute" und die laufende Woche lokal im
// Browser (Date-only, browser-lokal) – deshalb ohne SSR:
// PROBE: direkter Import

// Nutzerspezifisch (Session) – nie statisch rendern:
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Wochenplan – Essensplaner",
};

/**
 * M4 AP3: Wochenplan unter /meal-plan – Wochenraster mit Tagesnavigation,
 * Anlegen/Bearbeiten/Verschieben im Formular (Desktop-Raster, mobil
 * tagesweise ohne horizontales Scrollen). Daten kommen über die
 * Meal-Plan-API; die Anzeige arbeitet ausschließlich mit Date-only.
 */
export default async function MealPlanPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <Link
        href="/recipes"
        className="text-sm text-muted-foreground underline-offset-2 hover:underline"
      >
        ← Zurück zu den Rezepten
      </Link>
      <h1 className="mt-4 text-2xl font-bold">Wochenplan</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Rezepte pro Tag planen – Reste bleiben im Plan, erzeugen aber keine
        Einkaufsbedarfe.
      </p>
      <LazyWeekPlan />
    </main>
  );
}
