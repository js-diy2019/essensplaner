import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { FavoriteToggle } from "@/components/favorite-toggle";
import { RecipeFilterBar } from "@/components/recipe-filter-bar";
import { formatServings } from "@/lib/format";
import { getSessionUser } from "@/server/auth/session";
import { listRecipes, listTagsForUser } from "@/server/recipes/service";

export const metadata: Metadata = {
  title: "Meine Rezepte · Essensplaner",
};

type Props = {
  searchParams: Promise<{ q?: string; tag?: string; favorite?: string }>;
};

export default async function RecipesPage({ searchParams }: Props) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const sp = await searchParams;
  const filters = {
    q: sp.q,
    tag: sp.tag,
    favoriteOnly: sp.favorite === "true",
  };
  const hasFilters = Boolean(
    (sp.q ?? "").trim() || (sp.tag ?? "").trim() || sp.favorite === "true",
  );

  const [items, tags] = await Promise.all([
    listRecipes(user.id, filters),
    listTagsForUser(user.id),
  ]);

  return (
    <div className="min-h-screen">
      <AppHeader email={user.email} />
      <main className="mx-auto w-full max-w-3xl px-4 py-6">
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-2xl font-semibold text-slate-900">
            Meine Rezepte
          </h1>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/meal-plan"
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-center text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
            >
              Wochenplan
            </Link>
            <Link
              href="/recipes/import"
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-center text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
            >
              Rezept importieren
            </Link>
            <Link
              href="/recipes/new"
              className="rounded-md bg-indigo-600 px-4 py-2 text-center text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
            >
              Neues Rezept
            </Link>
          </div>
        </div>

        <RecipeFilterBar tags={tags} />

        {items.length === 0 && hasFilters ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <p className="text-lg font-medium text-slate-900">
              Keine Treffer
            </p>
            <p className="mt-2 text-sm text-slate-600">
              Keine Rezepte entsprechen deinen Filtern.
            </p>
            <Link
              href="/recipes"
              className="mt-4 inline-block rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
            >
              Filter zurücksetzen
            </Link>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <p className="text-lg font-medium text-slate-900">
              Erstes Rezept anlegen
            </p>
            <p className="mt-2 text-sm text-slate-600">
              Noch kein Rezept vorhanden. Lege dein erstes Rezept mit Zutaten
              und Zubereitungsschritten an.
            </p>
            <Link
              href="/recipes/new"
              className="mt-4 inline-block rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
            >
              Erstes Rezept anlegen
            </Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {items.map((recipe) => (
              <li key={recipe.id} className="relative">
                <Link
                  href={`/recipes/${recipe.id}`}
                  className="block rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-300 hover:shadow focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
                >
                  <h2 className="text-base font-semibold text-slate-900">
                    {recipe.title}
                  </h2>
                  {recipe.description ? (
                    <p className="mt-1 line-clamp-2 text-sm text-slate-600">
                      {recipe.description}
                    </p>
                  ) : null}
                  {recipe.tags.length > 0 ? (
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {recipe.tags.map((tag) => (
                        <li
                          key={tag}
                          className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700"
                        >
                          {tag}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="mt-2 text-xs text-slate-500">
                    {formatServings(recipe.defaultServings)}{" "}
                    {recipe.servingsLabel} · geändert am{" "}
                    {recipe.updatedAt.toLocaleDateString("de-DE", {
                      day: "2-digit",
                      month: "2-digit",
                      year: "numeric",
                    })}
                  </p>
                </Link>
                <div className="absolute right-3 top-3">
                  <FavoriteToggle
                    recipeId={recipe.id}
                    initialIsFavorite={recipe.isFavorite}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
