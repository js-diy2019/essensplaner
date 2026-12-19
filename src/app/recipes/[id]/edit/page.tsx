import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { RecipeEditor } from "@/components/recipe-editor";
import { getSessionUser } from "@/server/auth/session";
import { getRecipe } from "@/server/recipes/service";

export const metadata: Metadata = {
  title: "Rezept bearbeiten · Essensplaner",
};

export default async function EditRecipePage({
  params,
}: PageProps<"/recipes/[id]/edit">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const { id } = await params;
  const recipe = await getRecipe(user.id, id);
  if (!recipe) notFound();

  return (
    <div className="min-h-screen">
      <AppHeader email={user.email} />
      <main className="mx-auto w-full max-w-3xl px-4 py-6">
        <div className="mb-6 flex items-center gap-3">
          <Link
            href={`/recipes/${recipe.id}`}
            className="text-sm font-medium text-indigo-600 hover:text-indigo-500"
          >
            ← Zurück zum Rezept
          </Link>
          <h1 className="text-2xl font-semibold text-slate-900">
            Rezept bearbeiten
          </h1>
        </div>
        <RecipeEditor
          mode="edit"
          recipeId={recipe.id}
          initial={{
            title: recipe.title,
            description: recipe.description ?? "",
            defaultServings: recipe.defaultServings,
            servingsLabel: recipe.servingsLabel,
            sourceUrl: recipe.sourceUrl ?? "",
            sourceName: recipe.sourceName ?? "",
            ingredientLines: recipe.ingredientLines.map((line) => ({
              rawText: line.rawText,
              quantity: line.quantity,
              unit: line.unit,
              ingredientName: line.ingredientName,
              preparation: line.preparation,
              isOptional: line.isOptional,
            })),
            steps: recipe.steps.map((step) => ({ text: step.text })),
            tags: recipe.tags,
          }}
        />
      </main>
    </div>
  );
}
