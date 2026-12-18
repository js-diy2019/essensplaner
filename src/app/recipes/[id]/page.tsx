import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { DeleteRecipeButton } from "@/components/delete-recipe-button";
import { formatNumber, formatServings } from "@/lib/format";
import { getSessionUser } from "@/server/auth/session";
import { getRecipe } from "@/server/recipes/service";

export const metadata: Metadata = {
  title: "Rezept · Essensplaner",
};

function formatUpdated(date: Date): string {
  return date.toLocaleString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function RecipeDetailPage({
  params,
}: PageProps<"/recipes/[id]">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const { id } = await params;
  const recipe = await getRecipe(user.id, id);
  if (!recipe) notFound();

  const sourceLabel =
    recipe.sourceName ??
    (recipe.sourceUrl ? new URL(recipe.sourceUrl).hostname : null);

  return (
    <div className="min-h-screen">
      <AppHeader email={user.email} />
      <main className="mx-auto w-full max-w-3xl px-4 py-6">
        <div className="mb-4">
          <Link
            href="/recipes"
            className="text-sm font-medium text-indigo-600 hover:text-indigo-500"
          >
            ← Zurück zur Übersicht
          </Link>
        </div>

        <article>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">
                {recipe.title}
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                {formatServings(recipe.defaultServings)}{" "}
                {recipe.servingsLabel} · zuletzt geändert am{" "}
                {formatUpdated(recipe.updatedAt)}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link
                href={`/recipes/${recipe.id}/edit`}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
              >
                Bearbeiten
              </Link>
              <DeleteRecipeButton recipeId={recipe.id} />
            </div>
          </div>

          {recipe.description ? (
            <p className="mt-4 whitespace-pre-wrap text-slate-700">
              {recipe.description}
            </p>
          ) : null}

          {recipe.sourceUrl ? (
            <p className="mt-3 text-sm text-slate-600">
              Quelle:{" "}
              <a
                href={recipe.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-indigo-600 underline hover:text-indigo-500"
              >
                {sourceLabel ?? recipe.sourceUrl}
              </a>
            </p>
          ) : null}

          <section className="mt-6">
            <h2 className="text-lg font-semibold text-slate-900">Zutaten</h2>
            <ul className="mt-2 space-y-1.5">
              {recipe.ingredientLines.map((line) => (
                <li key={line.id} className="flex gap-2 text-slate-800">
                  <span className="w-28 shrink-0 text-right font-medium tabular-nums">
                    {[
                      line.quantity ? formatNumber(line.quantity) : null,
                      line.unit || null,
                    ]
                      .filter(Boolean)
                      .join(" ") || "–"}
                  </span>
                  <span>
                    {line.ingredientName}
                    {line.preparation ? (
                      <span className="text-slate-500">
                        {" "}
                        ({line.preparation})
                      </span>
                    ) : null}
                    {line.isOptional ? (
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                        optional
                      </span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="mt-6">
            <h2 className="text-lg font-semibold text-slate-900">
              Zubereitung
            </h2>
            <ol className="mt-2 list-decimal space-y-2 pl-5 text-slate-800">
              {recipe.steps.map((step) => (
                <li key={step.id} className="whitespace-pre-wrap">
                  {step.text}
                </li>
              ))}
            </ol>
          </section>
        </article>
      </main>
    </div>
  );
}
