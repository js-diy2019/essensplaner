"use client";

import dynamic from "next/dynamic";

/**
 * M4: Client-seitige Lazy-Views (ssr: false). In Next 16 ist weder
 * `ssr: false` in Server-Components noch der Aufruf von „use client“-
 * Funktionen auf dem Server erlaubt – deshalb kapselt dieses Client-Modul
 * die dynamischen Imports; Server-Seiten importieren nur die Komponenten.
 */
export const LazyWeekPlan = dynamic(
  () =>
    import("./week-plan").then((module) => ({
      default: module.WeekPlan,
    })),
  {
    ssr: false,
    loading: () => (
      <p className="mt-6 text-sm text-muted-foreground">Lade Wochenplan …</p>
    ),
  },
);

export const LazyShoppingListView = dynamic<{ sharedToken?: string }>(
  () => import("./shopping-list-view"),
  { ssr: false },
);
