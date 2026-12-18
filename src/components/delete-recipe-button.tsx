"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export function DeleteRecipeButton({ recipeId }: { recipeId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleDelete() {
    if (pending) return;
    const confirmed = window.confirm(
      "Rezept wirklich löschen? Zutaten und Schritte werden mitgelöscht.",
    );
    if (!confirmed) return;

    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch(`/api/recipes/${recipeId}`, {
          method: "DELETE",
        });
        if (!response.ok) {
          setError("Löschen ist fehlgeschlagen. Bitte erneut versuchen.");
          return;
        }
        router.push("/recipes");
        router.refresh();
      } catch {
        setError("Löschen ist fehlgeschlagen. Bitte erneut versuchen.");
      }
    });
  }

  return (
    <div>
      <button
        type="button"
        onClick={handleDelete}
        disabled={pending}
        className="rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-red-500 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Wird gelöscht …" : "Löschen"}
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
