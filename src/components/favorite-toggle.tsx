"use client";

import { useState, useTransition } from "react";

/**
 * Persönlicher Favoriten-Button (M3): PUT/DELETE auf
 * /api/recipes/[id]/favorite, optimistische Anzeige, Rückfall bei Fehlern.
 */
export function FavoriteToggle({
  recipeId,
  initialIsFavorite,
  className = "",
}: {
  recipeId: string;
  initialIsFavorite: boolean;
  className?: string;
}) {
  const [isFavorite, setIsFavorite] = useState(initialIsFavorite);
  const [pending, startTransition] = useTransition();

  function toggle() {
    if (pending) return;
    const next = !isFavorite;
    setIsFavorite(next);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/recipes/${recipeId}/favorite`, {
          method: next ? "PUT" : "DELETE",
        });
        if (!response.ok) throw new Error("request failed");
        const body = (await response.json()) as { isFavorite?: boolean };
        setIsFavorite(body.isFavorite ?? next);
      } catch {
        // Fehler: alten Zustand wiederherstellen, keine Meldung nötig.
        setIsFavorite(!next);
      }
    });
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={isFavorite}
      aria-label={
        isFavorite ? "Favorit entfernen" : "Als Favorit markieren"
      }
      title={
        isFavorite ? "Favorit entfernen" : "Als Favorit markieren"
      }
      className={`flex h-9 w-9 items-center justify-center rounded-full text-xl leading-none shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-1 ${
        isFavorite
          ? "bg-amber-50 text-amber-500 hover:bg-amber-100"
          : "bg-white text-slate-400 hover:bg-slate-50 hover:text-amber-500"
      } ${className}`}
    >
      {isFavorite ? "★" : "☆"}
    </button>
  );
}
