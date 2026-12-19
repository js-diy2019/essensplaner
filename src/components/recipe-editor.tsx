"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { flattenZodIssues } from "@/lib/validation/auth";
import { recipeInputSchema } from "@/lib/validation/recipe";

/**
 * Rezepteditor für Anlegen und Bearbeiten.
 * - dynamische Zutaten- und Schrittzeilen mit Auf-/Ab-Buttons
 * - Validierung clientseitig über dasselbe Zod-Schema wie die API,
 *   Feldfehler auch aus der 422-Antwort der API (indexmapping, weil leere
 *   Zeilen vor der Validierung verworfen werden)
 * - doppeltes Absenden wird während `pending` unterdrückt
 */

type LineDraft = {
  rawText: string;
  quantity: string;
  unit: string;
  ingredientName: string;
  preparation: string;
  isOptional: boolean;
};

type StepDraft = { text: string };

export type RecipeEditorInitial = {
  title: string;
  description: string;
  defaultServings: string;
  servingsLabel: string;
  sourceUrl: string;
  sourceName: string;
  ingredientLines: Array<{
    rawText: string | null;
    quantity: string | null;
    unit: string | null;
    ingredientName: string;
    preparation: string | null;
    isOptional: boolean;
  }>;
  steps: Array<{ text: string }>;
  /** Vorhandene Tags beim Bearbeiten (optional, M3). */
  tags?: string[];
};

const emptyLine = (): LineDraft => ({
  rawText: "",
  quantity: "",
  unit: "",
  ingredientName: "",
  preparation: "",
  isOptional: false,
});

const emptyStep = (): StepDraft => ({ text: "" });

function isBlankLine(line: LineDraft): boolean {
  return [
    line.rawText,
    line.quantity,
    line.unit,
    line.ingredientName,
    line.preparation,
  ].every((v) => v.trim() === "");
}

function isBlankStep(step: StepDraft): boolean {
  return step.text.trim() === "";
}

/**
 * Da leere Zeilen vor der Validierung verworfen werden, beziehen sich
 * Fehlerindizes auf das gefilterte Array – hier auf die Formularindizes
 * zurückgemappt.
 */
function remapFieldErrors(
  fields: Record<string, string[]>,
  lineMap: number[],
  stepMap: number[],
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [key, messages] of Object.entries(fields)) {
    const lineMatch = key.match(/^ingredientLines\.(\d+)\.(.+)$/);
    if (lineMatch) {
      const original = lineMap[Number(lineMatch[1])] ?? lineMatch[1];
      out[`ingredientLines.${original}.${lineMatch[2]}`] = messages;
      continue;
    }
    const stepMatch = key.match(/^steps\.(\d+)\.(.+)$/);
    if (stepMatch) {
      const original = stepMap[Number(stepMatch[1])] ?? stepMatch[1];
      out[`steps.${original}.${stepMatch[2]}`] = messages;
      continue;
    }
    out[key] = messages;
  }
  return out;
}

function FieldErrors({ messages }: { messages?: string[] }) {
  if (!messages || messages.length === 0) return null;
  return (
    <>
      {messages.map((msg) => (
        <p key={msg} className="mt-1 text-sm text-red-700">
          {msg}
        </p>
      ))}
    </>
  );
}

type Props = {
  mode: "create" | "edit";
  recipeId?: string;
  initial?: RecipeEditorInitial;
  /** Zielseite des Abbrechen-Links (Standard: Übersicht bzw. Detailseite). */
  cancelHref?: string;
  /** Beschriftung des Speichern-Buttons (Standard je nach mode). */
  submitLabel?: string;
};

export function RecipeEditor({
  mode,
  recipeId,
  initial,
  cancelHref,
  submitLabel,
}: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [defaultServings, setDefaultServings] = useState(
    initial?.defaultServings ?? "4",
  );
  const [servingsLabel, setServingsLabel] = useState(
    initial?.servingsLabel ?? "Portionen",
  );
  const [sourceUrl, setSourceUrl] = useState(initial?.sourceUrl ?? "");
  const [sourceName, setSourceName] = useState(initial?.sourceName ?? "");
  const [tagList, setTagList] = useState<string[]>(initial?.tags ?? []);
  const [tagDraft, setTagDraft] = useState("");
  const [tagSuggestions, setTagSuggestions] = useState<string[]>([]);
  // M3 AP6:409 DUPLICATE_SOURCE – Kandidaten plus der letzte Spendeversuch.
  const [duplicate, setDuplicate] = useState<{
    candidates: Array<{ id: string; title: string; sourceUrl: string | null }>;
    pending: { payload: Record<string, unknown>; lineMap: number[]; stepMap: number[] };
  } | null>(null);
  const [lines, setLines] = useState<LineDraft[]>(
    initial && initial.ingredientLines.length > 0
      ? initial.ingredientLines.map((l) => ({
          rawText: l.rawText ?? "",
          quantity: l.quantity ?? "",
          unit: l.unit ?? "",
          ingredientName: l.ingredientName,
          preparation: l.preparation ?? "",
          isOptional: l.isOptional,
        }))
      : [emptyLine()],
  );
  const [steps, setSteps] = useState<StepDraft[]>(
    initial && initial.steps.length > 0
      ? initial.steps.map((s) => ({ text: s.text }))
      : [emptyStep()],
  );

  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);

  function updateLine(index: number, patch: Partial<LineDraft>) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  function moveLine(index: number, direction: -1 | 1) {
    setLines((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function removeLine(index: number) {
    setLines((prev) => prev.filter((_, i) => i !== index));
  }

  function updateStep(index: number, text: string) {
    setSteps((prev) => prev.map((s, i) => (i === index ? { text } : s)));
  }

  function moveStep(index: number, direction: -1 | 1) {
    setSteps((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function removeStep(index: number) {
    setSteps((prev) => prev.filter((_, i) => i !== index));
  }

  // Haushalts-Tags als Vorschläge (nur lesend; Fehler sind unkritisch).
  useEffect(() => {
    let cancelled = false;
    fetch("/api/tags")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { tags?: string[] } | null) => {
        if (!cancelled && Array.isArray(data?.tags)) {
          setTagSuggestions(data.tags);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  function addTag(raw: string) {
    const name = raw.trim();
    setTagDraft("");
    if (name === "") return;
    if (name.length > 40) {
      setFieldErrors((prev) => ({
        ...prev,
        tags: ["Tag höchstens 40 Zeichen."],
      }));
      return;
    }
    if (tagList.length >= 20) {
      setFieldErrors((prev) => ({
        ...prev,
        tags: ["Höchstens 20 Tags pro Rezept."],
      }));
      return;
    }
    const normalized = name.toLowerCase();
    if (tagList.some((tag) => tag.trim().toLowerCase() === normalized)) {
      setFieldErrors((prev) => ({ ...prev, tags: [] }));
      return;
    }
    setFieldErrors((prev) => ({ ...prev, tags: [] }));
    setTagList((prev) => [...prev, name]);
  }

  function removeTag(name: string) {
    setTagList((prev) => prev.filter((tag) => tag !== name));
    setFieldErrors((prev) => ({ ...prev, tags: [] }));
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);

    // Leere Zeilen vorab filtern, damit die Fehlerindizes dem Formular
    // entsprechen (Mapping über die behaltenen Indizes).
    const lineMap = lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => !isBlankLine(line))
      .map(({ index }) => index);
    const stepMap = steps
      .map((step, index) => ({ step, index }))
      .filter(({ step }) => !isBlankStep(step))
      .map(({ index }) => index);

    const payload = {
      title,
      description,
      defaultServings,
      servingsLabel,
      sourceUrl,
      sourceName,
      ingredientLines: lineMap.map((i) => {
        const l = lines[i];
        return {
          rawText: l.rawText,
          quantity: l.quantity,
          unit: l.unit,
          ingredientName: l.ingredientName,
          preparation: l.preparation,
          isOptional: l.isOptional,
        };
      }),
      steps: stepMap.map((i) => ({ text: steps[i].text })),
      tags: tagList,
    };

    const parsed = recipeInputSchema.safeParse(payload);
    if (!parsed.success) {
      setFieldErrors(
        remapFieldErrors(flattenZodIssues(parsed.error), lineMap, stepMap),
      );
      setFormError("Bitte prüfe die markierten Felder.");
      return;
    }

    setFieldErrors({});
    startTransition(() => performSave(payload, lineMap, stepMap));
  }

  /**
   * Speichervorgang (M3):409 DUPLICATE_SOURCE öffnet den Dialog mit den
   * Kandidaten; „Trotzdem als Kopie speichern“ ruft diese Funktion mit
   * allowDuplicateSource erneut auf.
   */
  async function performSave(
    payload: Record<string, unknown>,
    lineMap: number[],
    stepMap: number[],
  ) {
    try {
      const response = await fetch(
        mode === "create" ? "/api/recipes" : `/api/recipes/${recipeId}`,
        {
          method: mode === "create" ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          // Rohwerte senden – die Validierung (inkl. Normalisierung)
          // erfolgt serverseitig mit demselben Schema.
          body: JSON.stringify(payload),
        },
      );

      if (response.ok) {
        const data = (await response.json()) as {
          recipe?: { id: string };
        };
        const targetId = data.recipe?.id ?? recipeId;
        router.push(`/recipes/${targetId}`);
        router.refresh();
        return;
      }

      const body = (await response.json().catch(() => null)) as {
        error?: {
          code?: string;
          message?: string;
          fields?: Record<string, string[]>;
          candidates?: Array<{
            id: string;
            title: string;
            sourceUrl?: string | null;
          }>;
        };
      } | null;

      if (response.status === 422 && body?.error?.fields) {
        setFieldErrors(
          remapFieldErrors(body.error.fields, lineMap, stepMap),
        );
        setFormError(
          body.error.message ?? "Bitte prüfe die markierten Felder.",
        );
        return;
      }

      // M3 AP6: vorhandene Quelle → Dialog statt Fehlermeldung.
      if (response.status === 409 && body?.error?.code === "DUPLICATE_SOURCE") {
        setFormError(null);
        setDuplicate({
          candidates: (body.error.candidates ?? []).map((candidate) => ({
            id: candidate.id,
            title: candidate.title,
            sourceUrl: candidate.sourceUrl ?? null,
          })),
          pending: { payload, lineMap, stepMap },
        });
        return;
      }

      setFormError(
        body?.error?.message ?? "Speichern ist fehlgeschlagen.",
      );
    } catch {
      setFormError("Speichern ist fehlgeschlagen. Bitte erneut versuchen.");
    }
  }

  /** M3 AP6: ausdrücklich als Kopie speichern (Flag wird nie persistiert). */
  function saveAsDuplicate() {
    if (!duplicate || pending) return;
    const { payload, lineMap, stepMap } = duplicate.pending;
    setDuplicate(null);
    startTransition(() =>
      performSave({ ...payload, allowDuplicateSource: true }, lineMap, stepMap),
    );
  }

  const inputClass =
    "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500";
  const labelClass = "block text-sm font-medium text-slate-700";

  function hasError(name: string): boolean {
    return Boolean(fieldErrors[name]?.length);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-8">
      {formError ? (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-sm font-medium text-red-800 ring-1 ring-red-200"
        >
          {formError}
        </p>
      ) : null}

      {/* Stammdaten */}
      <section className="space-y-4">
        <div>
          <label htmlFor="recipe-title" className={labelClass}>
            Titel *
          </label>
          <input
            id="recipe-title"
            name="title"
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-invalid={hasError("title") || undefined}
            aria-describedby={hasError("title") ? "recipe-title-error" : undefined}
            className={inputClass}
          />
          <div id="recipe-title-error">
            <FieldErrors messages={fieldErrors.title} />
          </div>
        </div>

        <div>
          <label htmlFor="recipe-description" className={labelClass}>
            Beschreibung
          </label>
          <textarea
            id="recipe-description"
            name="description"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            aria-invalid={hasError("description") || undefined}
            className={inputClass}
          />
          <FieldErrors messages={fieldErrors.description} />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="recipe-servings" className={labelClass}>
              Standardportionen *
            </label>
            <input
              id="recipe-servings"
              name="defaultServings"
              type="number"
              min="0.01"
              step="any"
              required
              value={defaultServings}
              onChange={(e) => setDefaultServings(e.target.value)}
              aria-invalid={hasError("defaultServings") || undefined}
              className={inputClass}
            />
            <FieldErrors messages={fieldErrors.defaultServings} />
          </div>
          <div>
            <label htmlFor="recipe-servings-label" className={labelClass}>
              Portionsbezeichnung
            </label>
            <input
              id="recipe-servings-label"
              name="servingsLabel"
              type="text"
              value={servingsLabel}
              onChange={(e) => setServingsLabel(e.target.value)}
              aria-invalid={hasError("servingsLabel") || undefined}
              className={inputClass}
            />
            <FieldErrors messages={fieldErrors.servingsLabel} />
          </div>
        </div>

        <div>
          <label htmlFor="recipe-source-url" className={labelClass}>
            Quell-URL (optional)
          </label>
          <input
            id="recipe-source-url"
            name="sourceUrl"
            type="url"
            placeholder="https://…"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            aria-invalid={hasError("sourceUrl") || undefined}
            className={inputClass}
          />
          <FieldErrors messages={fieldErrors.sourceUrl} />
        </div>

        <div>
          <label htmlFor="recipe-source-name" className={labelClass}>
            Quellenname (optional)
          </label>
          <input
            id="recipe-source-name"
            name="sourceName"
            type="text"
            value={sourceName}
            onChange={(e) => setSourceName(e.target.value)}
            aria-invalid={hasError("sourceName") || undefined}
            className={inputClass}
          />
          <FieldErrors messages={fieldErrors.sourceName} />
        </div>
      </section>

      {/* Tags (M3) */}
      <section className="space-y-2">
        <div>
          <label
            htmlFor="recipe-tags-input"
            className="block text-sm font-medium text-slate-700"
          >
            Tags (optional)
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="recipe-tags-input"
              list="recipe-tag-suggestions"
              value={tagDraft}
              onChange={(event) => setTagDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addTag(tagDraft);
                }
              }}
              placeholder="z. B. schnell, vegetarisch"
              aria-invalid={hasError("tags") || undefined}
              className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="button"
              onClick={() => addTag(tagDraft)}
              className="shrink-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              Hinzufügen
            </button>
          </div>
          <datalist id="recipe-tag-suggestions">
            {tagSuggestions.map((suggestion) => (
              <option key={suggestion} value={suggestion} />
            ))}
          </datalist>
          <FieldErrors messages={fieldErrors.tags} />
        </div>

        {tagList.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {tagList.map((tag) => (
              <li
                key={tag}
                className="flex items-center gap-1 rounded-full bg-indigo-50 py-0.5 pl-2.5 pr-1.5 text-sm font-medium text-indigo-700"
              >
                {tag}
                <button
                  type="button"
                  onClick={() => removeTag(tag)}
                  aria-label={`Tag ${tag} entfernen`}
                  className="flex h-5 w-5 items-center justify-center rounded-full text-indigo-500 hover:bg-indigo-100 hover:text-indigo-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {/* Zutaten */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">Zutaten</h2>
          <button
            type="button"
            onClick={() => setLines((prev) => [...prev, emptyLine()])}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
          >
            Zutat hinzufügen
          </button>
        </div>
        <FieldErrors messages={fieldErrors.ingredientLines} />

        <ul className="space-y-4">
          {lines.map((line, index) => (
            <li
              key={index}
              className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Zutat {index + 1}
                </span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => moveLine(index, -1)}
                    disabled={index === 0 || pending}
                    aria-label={`Zutat ${index + 1} nach oben verschieben`}
                    className="rounded border border-slate-300 px-2 py-1 text-sm text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    onClick={() => moveLine(index, 1)}
                    disabled={index === lines.length - 1 || pending}
                    aria-label={`Zutat ${index + 1} nach unten verschieben`}
                    className="rounded border border-slate-300 px-2 py-1 text-sm text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ▼
                  </button>
                  <button
                    type="button"
                    onClick={() => removeLine(index)}
                    disabled={pending}
                    aria-label={`Zutat ${index + 1} entfernen`}
                    className="rounded border border-slate-300 px-2 py-1 text-sm text-red-700 hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {line.rawText ? (
                <p className="mb-2 rounded-md bg-slate-50 px-2 py-1.5 text-xs text-slate-600">
                  <span className="font-semibold">Originaltext:</span>{" "}
                  {line.rawText}
                </p>
              ) : null}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label
                    htmlFor={`line-${index}-quantity`}
                    className="block text-xs font-medium text-slate-600"
                  >
                    Menge
                  </label>
                  <input
                    id={`line-${index}-quantity`}
                    type="text"
                    inputMode="decimal"
                    value={line.quantity}
                    onChange={(e) => updateLine(index, { quantity: e.target.value })}
                    aria-invalid={hasError(`ingredientLines.${index}.quantity`) || undefined}
                    className={inputClass}
                  />
                  <FieldErrors messages={fieldErrors[`ingredientLines.${index}.quantity`]} />
                </div>
                <div>
                  <label
                    htmlFor={`line-${index}-unit`}
                    className="block text-xs font-medium text-slate-600"
                  >
                    Einheit
                  </label>
                  <input
                    id={`line-${index}-unit`}
                    type="text"
                    value={line.unit}
                    onChange={(e) => updateLine(index, { unit: e.target.value })}
                    aria-invalid={hasError(`ingredientLines.${index}.unit`) || undefined}
                    className={inputClass}
                  />
                  <FieldErrors messages={fieldErrors[`ingredientLines.${index}.unit`]} />
                </div>
                <div className="col-span-2">
                  <label
                    htmlFor={`line-${index}-name`}
                    className="block text-xs font-medium text-slate-600"
                  >
                    Zutatenname *
                  </label>
                  <input
                    id={`line-${index}-name`}
                    type="text"
                    required
                    value={line.ingredientName}
                    onChange={(e) =>
                      updateLine(index, { ingredientName: e.target.value })
                    }
                    aria-invalid={
                      hasError(`ingredientLines.${index}.ingredientName`) || undefined
                    }
                    className={inputClass}
                  />
                  <FieldErrors messages={fieldErrors[`ingredientLines.${index}.ingredientName`]} />
                </div>
                <div className="col-span-2 sm:col-span-3">
                  <label
                    htmlFor={`line-${index}-preparation`}
                    className="block text-xs font-medium text-slate-600"
                  >
                    Zubereitung (optional)
                  </label>
                  <input
                    id={`line-${index}-preparation`}
                    type="text"
                    placeholder="z. B. klein gewürfelt"
                    value={line.preparation}
                    onChange={(e) =>
                      updateLine(index, { preparation: e.target.value })
                    }
                    aria-invalid={
                      hasError(`ingredientLines.${index}.preparation`) || undefined
                    }
                    className={inputClass}
                  />
                  <FieldErrors messages={fieldErrors[`ingredientLines.${index}.preparation`]} />
                </div>
                <div className="col-span-2 sm:col-span-1 sm:self-end">
                  <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={line.isOptional}
                      onChange={(e) =>
                        updateLine(index, { isOptional: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    optional
                  </label>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* Zubereitungsschritte */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">
            Zubereitung
          </h2>
          <button
            type="button"
            onClick={() => setSteps((prev) => [...prev, emptyStep()])}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
          >
            Schritt hinzufügen
          </button>
        </div>
        <FieldErrors messages={fieldErrors.steps} />

        <ol className="space-y-4">
          {steps.map((step, index) => (
            <li
              key={index}
              className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Schritt {index + 1}
                </span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => moveStep(index, -1)}
                    disabled={index === 0 || pending}
                    aria-label={`Schritt ${index + 1} nach oben verschieben`}
                    className="rounded border border-slate-300 px-2 py-1 text-sm text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    onClick={() => moveStep(index, 1)}
                    disabled={index === steps.length - 1 || pending}
                    aria-label={`Schritt ${index + 1} nach unten verschieben`}
                    className="rounded border border-slate-300 px-2 py-1 text-sm text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ▼
                  </button>
                  <button
                    type="button"
                    onClick={() => removeStep(index)}
                    disabled={pending}
                    aria-label={`Schritt ${index + 1} entfernen`}
                    className="rounded border border-slate-300 px-2 py-1 text-sm text-red-700 hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ✕
                  </button>
                </div>
              </div>
              <label htmlFor={`step-${index}-text`} className="sr-only">
                Text für Schritt {index + 1}
              </label>
              <textarea
                id={`step-${index}-text`}
                rows={2}
                value={step.text}
                onChange={(e) => updateStep(index, e.target.value)}
                aria-invalid={hasError(`steps.${index}.text`) || undefined}
                className={inputClass}
              />
              <FieldErrors messages={fieldErrors[`steps.${index}.text`]} />
            </li>
          ))}
        </ol>
      </section>

      {/* Aktionen */}
      <div className="flex flex-col gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:justify-end">
        <Link
          href={
            cancelHref ??
            (mode === "edit" && recipeId ? `/recipes/${recipeId}` : "/recipes")
          }
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-center text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
        >
          Abbrechen
        </Link>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending
            ? "Wird gespeichert …"
            : (submitLabel ??
              (mode === "create"
                ? "Rezept anlegen"
                : "Änderungen speichern"))}
        </button>
      </div>
      {/* M3 AP6: Duplikatdialog beim Speichern */}
      {duplicate ? (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="duplicate-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl">
            <h2
              id="duplicate-dialog-title"
              className="text-lg font-semibold text-slate-900"
            >
              Rezept möglicherweise bereits vorhanden
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Für diese Quelle existiert in deinem Haushalt bereits:
            </p>
            <ul className="mt-3 space-y-2">
              {duplicate.candidates.map((candidate) => (
                <li
                  key={candidate.id}
                  className="rounded-md bg-slate-50 px-3 py-2 text-sm"
                >
                  <Link
                    href={`/recipes/${candidate.id}`}
                    className="font-medium text-indigo-600 underline"
                  >
                    {candidate.title}
                  </Link>
                  {candidate.sourceUrl ? (
                    <span className="mt-0.5 block truncate text-xs text-slate-500">
                      {candidate.sourceUrl}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
              <button
                type="button"
                onClick={() => {
                  const first = duplicate.candidates[0];
                  if (first) {
                    setDuplicate(null);
                    router.push(`/recipes/${first.id}`);
                  }
                }}
                className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
              >
                Vorhandenes Rezept öffnen
              </button>
              <button
                type="button"
                onClick={saveAsDuplicate}
                disabled={pending}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
              >
                Trotzdem als Kopie speichern
              </button>
              <button
                type="button"
                onClick={() => setDuplicate(null)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                Abbrechen
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </form>
  );
}
