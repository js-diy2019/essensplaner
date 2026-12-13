import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { RecipeEditor } from "@/components/recipe-editor";
import { getSessionUser } from "@/server/auth/session";

export const metadata: Metadata = {
  title: "Neues Rezept · Essensplaner",
};

export default async function NewRecipePage() {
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
            Neues Rezept
          </h1>
        </div>
        <RecipeEditor mode="create" />
      </main>
    </div>
  );
}
