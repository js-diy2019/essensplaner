"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useOnlineStatus } from "@/hooks/use-online-status";
import {
  RecipeEditor,
  type RecipeEditorInitial,
} from "@/components/recipe-editor";

/**
 * Rezeptimport über eine URL:
 * 1. URL eingeben und Vorschau laden (Serverseitenabruf, keine Speicherung)
 * 2. Vorschau prüfen, Warnungen beachten, alle Felder korrigieren
 * 3. ausdrücklich speichern – über die vorhandene POST /api/recipes
 *
 * Doppeltes Absenden wird während `pending` unterdrückt; Fehler erscheinen
 * als verständliche deutsche Meldung (stabiler Fehlercode der API).
 */

type WarningDto = {
  code: string;
  message: string;
  field?: string;
};

type PreviewIngredientDto = {
  rawText: string;
  quantity: string | null;
  unit: string | null;
  ingredientName: string;
  preparation: string | null;
  isOptional: boolean;
};

type PreviewRecipeDto = {
  title: string;
  description: string | null;
  defaultServings: string;
  servingsLabel: string;
  sourceUrl: string;
  sourceName: string | null;
  ingredients: PreviewIngredientDto[];
  steps: Array<{ text: string }>;
};

type DuplicateCandidateDto = {
  id: string;
  title: string;
  sourceUrl: string | null;
};

type PreviewResponse = {
  recipe: PreviewRecipeDto;
  extractor: string;
  warnings: WarningDto[];
  /** M3 AP6: nur lesende Hinweise, kein Speichern/Anlegen. */
  duplicateCandidates: DuplicateCandidateDto[];
};

const EXTRACTOR_LABELS: Record<string, string> = {
  "json-ld": "JSON-LD (strukturierte Daten)",
  microdata: "Microdata (strukturierte Daten)",
};

function extractorLabel(extractor: string): string {
  if (EXTRACTOR_LABELS[extractor]) return EXTRACTOR_LABELS[extractor];
  if (extractor.startsWith("adapter:")) {
    return `Seitenadapter „${extractor.slice("adapter:".length)}“`;
  }
  return extractor;
}

function toEditorInitial(recipe: PreviewRecipeDto): RecipeEditorInitial {
  return {
    title: recipe.title,
    description: recipe.description ?? "",
    defaultServings: recipe.defaultServings,
    servingsLabel: recipe.servingsLabel,
    sourceUrl: recipe.sourceUrl,
    sourceName: recipe.sourceName ?? "",
    ingredientLines: recipe.ingredients.map((line) => ({
      rawText: line.rawText,
      quantity: line.quantity,
      unit: line.unit,
      ingredientName: line.ingredientName,
      preparation: line.preparation,
      isOptional: line.isOptional,
    })),
    steps: recipe.steps.map((step) => ({ text: step.text })),
    // Die Vorschau enthält keine Tags – beim Speichern bleiben sie leer.
    tags: [],
  };
}

export function ImportWizard() {
  const online = useOnlineStatus();
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return; // Schutz vor doppelter Übermittlung
    setErrorMessage(null);

    const submittedUrl = url.trim();
    if (submittedUrl === "") {
      setErrorMessage("Bitte gib eine Rezept-URL ein.");
      return;
    }

    startTransition(async () => {
      try {
        const response = await fetch("/api/recipes/import/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: submittedUrl }),
        });
        const body = (await response.json().catch(() => null)) as {
          recipe?: PreviewRecipeDto;
          extractor?: string;
          warnings?: WarningDto[];
          duplicateCandidates?: DuplicateCandidateDto[];
          error?: { message?: string };
        } | null;

        if (!response.ok || !body?.recipe) {
          setErrorMessage(
            body?.error?.message ??
              "Import fehlgeschlagen. Bitte prüfe die URL und versuche es erneut.",
          );
          return;
        }

        setPreview({
          recipe: body.recipe,
          extractor: body.extractor ?? "json-ld",
          warnings: body.warnings ?? [],
          duplicateCandidates: body.duplicateCandidates ?? [],
        });
      } catch {
        setErrorMessage(
          "Netzwerkfehler beim Abrufen der Vorschau. Bitte erneut versuchen.",
        );
      }
    });
  }

  function resetPreview() {
    setPreview(null);
    setErrorMessage(null);
    setUrl("");
  }

  return (
    <div className="space-y-6">
      {preview === null ? (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label
              htmlFor="import-url"
              className="block text-sm font-medium text-slate-700"
            >
              Rezept-URL
            </label>
            <input
              id="import-url"
              name="url"
              type="url"
              inputMode="url"
              required
              placeholder="https://…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-invalid={errorMessage !== null || undefined}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {errorMessage ? (
            <p
              role="alert"
              className="rounded-md bg-red-50 px-3 py-2 text-sm font-medium text-red-800 ring-1 ring-red-200"
            >
              {errorMessage}
            </p>
          ) : null}

          <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
            <Link
              href="/recipes"
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-center text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
            >
              Zurück zur Rezeptübersicht
            </Link>
            <button
              type="submit"
              disabled={pending || !online}
              title={
                online && !pending
                  ? undefined
                  : "Offline nicht verfügbar – braucht eine Verbindung"
              }
              className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? "Wird geladen …" : "Rezept laden"}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-6">
          {/* Kennzeichnung: noch nichts gespeichert */}
          <div className="flex flex-wrap items-center gap-3 rounded-md bg-amber-50 px-3 py-2 ring-1 ring-amber-200">
            <span className="text-xs font-semibold uppercase tracking-wide text-amber-800">
              Vorschau – noch nicht gespeichert
            </span>
            <span className="text-xs text-amber-700">
              Erkannt über {extractorLabel(preview.extractor)} · Quelle:{" "}
              {preview.recipe.sourceName ?? preview.recipe.sourceUrl}
            </span>
          </div>

          {preview.warnings.length > 0 ? (
            <section
              aria-label="Hinweise zur Vorschau"
              className="rounded-md bg-amber-50 px-3 py-2 ring-1 ring-amber-200"
            >
              <h2 className="text-sm font-semibold text-amber-900">
                Hinweise zur Vorschau
              </h2>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-amber-800">
                {preview.warnings.map((warning) => (
                  <li key={`${warning.code}-${warning.field ?? ""}`}>
                    {warning.message}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {preview.duplicateCandidates.length > 0 ? (
            <section
              aria-label="Mögliche Duplikate"
              className="rounded-md bg-indigo-50 px-3 py-2 ring-1 ring-indigo-200"
            >
              <h2 className="text-sm font-semibold text-indigo-900">
                Möglicherweise bereits vorhanden
              </h2>
              <p className="mt-1 text-sm text-indigo-800">
                Für diese Quelle existiert in deinem Haushalt bereits:
              </p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-indigo-800">
                {preview.duplicateCandidates.map((candidate) => (
                  <li key={candidate.id}>
                    <Link
                      href={`/recipes/${candidate.id}`}
                      className="font-medium underline"
                    >
                      {candidate.title}
                    </Link>{" "}
                    <span className="text-xs text-indigo-600">
                      – Vorhandenes Rezept öffnen
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-indigo-700">
                Du kannst das Rezept trotzdem bearbeiten und als Kopie
                speichern.
              </p>
            </section>
          ) : null}

          <p className="text-sm text-slate-600">
            Prüfe und korrigiere die Angaben – das Rezept wird erst mit
            „Rezept speichern“ in deinem Haushalt abgelegt.
          </p>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={resetPreview}
              disabled={pending}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-60"
            >
              Andere URL laden
            </button>
          </div>

          <RecipeEditor
            mode="create"
            initial={toEditorInitial(preview.recipe)}
            cancelHref="/recipes/import"
            submitLabel="Rezept speichern"
          />
        </div>
      )}
    </div>
  );
}
