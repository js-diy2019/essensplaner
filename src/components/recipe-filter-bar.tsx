"use client";

import { useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Suchfeld, Tag-Auswahl und Favoritenfilter für die Rezeptübersicht (M3).
 *
 * Der Zustand lebt in der URL (q, tag, favorite) – die Seite selbst ist eine
 * Server-Komponente und filtert beim Abruf. Filterwechsel verändern nichts
 * an den Rezepten; das Suchfeld wird nach300 ms debounce abgesetzt.
 */
export function RecipeFilterBar({ tags }: { tags: string[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const activeTag = searchParams.get("tag") ?? "";
  const favoriteOnly = searchParams.get("favorite") === "true";
  const hasFilters =
    query.trim() !== "" || activeTag !== "" || favoriteOnly;

  function replaceParams(next: Record<string, string | null>) {
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(next)) {
      if (value === null || value === "") params.delete(key);
      else params.set(key, value);
    }
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  }

  function onQueryChange(value: string) {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const trimmed = value.trim();
      // Fenster-URL lesen: zwischenzeitliche Filterwechsel bleiben erhalten.
      const params = new URLSearchParams(window.location.search);
      if (trimmed) params.set("q", trimmed);
      else params.delete("q");
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname);
    }, 300);
  }

  function resetAll() {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setQuery("");
    router.replace(pathname);
  }

  return (
    <div className="mb-4 flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-end">
      <div className="flex-1">
        <label
          htmlFor="recipe-search"
          className="block text-xs font-medium uppercase tracking-wide text-slate-600"
        >
          Suche
        </label>
        <input
          id="recipe-search"
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Titel, Beschreibung oder Zutat …"
          className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>

      <div>
        <label
          htmlFor="recipe-tag-filter"
          className="block text-xs font-medium uppercase tracking-wide text-slate-600"
        >
          Tag
        </label>
        <select
          id="recipe-tag-filter"
          value={activeTag}
          onChange={(event) =>
            replaceParams({ tag: event.target.value || null })
          }
          className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="">Alle Tags</option>
          {tags.map((tag) => (
            <option key={tag} value={tag}>
              {tag}
            </option>
          ))}
        </select>
      </div>

      <label className="flex h-10 items-center gap-2 pb-0.5 text-sm font-medium text-slate-700">
        <input
          type="checkbox"
          checked={favoriteOnly}
          onChange={(event) =>
            replaceParams({ favorite: event.target.checked ? "true" : null })
          }
          className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
        />
        Nur Favoriten
      </label>

      {hasFilters ? (
        <button
          type="button"
          onClick={resetAll}
          className="h-10 shrink-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          Filter zurücksetzen
        </button>
      ) : null}
    </div>
  );
}
