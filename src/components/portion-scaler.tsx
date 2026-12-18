"use client";

import { useId, useState } from "react";
import { formatNumber, formatServings } from "@/lib/format";
import type { Decimal } from "@/lib/recipes/scaling/decimal";
import {
  MAX_TARGET_SERVINGS,
  parseTargetServings,
  scaleRecipe,
} from "@/lib/recipes/scaling/scale-recipe";
import type {
  ScalableIngredientLine,
  ScalableRecipe,
} from "@/lib/recipes/scaling/types";

/**
 * Portionsrechner in der Rezeptdetailansicht (M3).
 *
 * Reine Anzeigeberechnung im Browser: kein API-Aufruf, keine
 * Datenbankänderung. Das Originalrezept bleibt unangetastet; nach einem
 * Neuladen gilt wieder die gespeicherte Standardmenge. Zutatenzeilen ohne
 * eindeutige Menge (Bereiche, Alternativen, mengenlos) werden unverändert
 * übernommen – nichts wird geraten.
 */

type Props = {
  defaultServings: string;
  servingsLabel: string;
  ingredientLines: ScalableIngredientLine[];
};

const INVALID_HINT =
  "Bitte eine gültige Menge eingeben: größer als 0, höchstens " +
  `${MAX_TARGET_SERVINGS}, mit höchstens zwei Nachkommastellen.`;

export function PortionScaler({
  defaultServings,
  servingsLabel,
  ingredientLines,
}: Props) {
  const inputId = useId();
  // Anzeige „4.00" → „4“ wie in der M1-Darstellung; der Zielwert-String
  // entspricht der Eingabe des Benutzers.
  const defaultInput = formatServings(defaultServings);
  const [input, setInput] = useState(defaultInput);
  // Letzter gültiger Zielwert – ungültige Eingaben zeigen einen Hinweis,
  // ohne die Anzeige zum Absturz oder Sprung zu bringen.
  const [lastValidTarget, setLastValidTarget] = useState<Decimal | null>(() =>
    parseTargetServings(defaultInput),
  );

  const target = parseTargetServings(input);
  const isValid = target !== null;
  const effectiveTarget = target ?? lastValidTarget;

  const basis: ScalableRecipe = {
    defaultServings,
    servingsLabel,
    ingredientLines,
    steps: [],
  };
  const result =
    effectiveTarget !== null ? scaleRecipe(basis, effectiveTarget) : null;

  function applyValue(next: string) {
    setInput(next);
    const parsed = parseTargetServings(next);
    if (parsed !== null) {
      setLastValidTarget(parsed);
    }
  }

  function stepBy(delta: number) {
    const current = parseTargetServings(input) ?? lastValidTarget;
    if (current === null) return;
    const next = current.plus(delta);
    if (next.lte(0) || next.gt(MAX_TARGET_SERVINGS)) return;
    // Dezimalstellen-Grenze der Eingabe einhalten:
    if (next.decimalPlaces() > 2) return;
    applyValue(next.toFixed());
  }

  function setFactor(multiplier: number) {
    const base = parseTargetServings(defaultServings);
    if (base === null) return;
    const next = base.times(multiplier);
    if (next.lte(0) || next.gt(MAX_TARGET_SERVINGS)) return;
    if (next.decimalPlaces() > 2) return;
    applyValue(next.toFixed());
  }

  function resetToOriginal() {
    setInput(defaultInput);
    setLastValidTarget(parseTargetServings(defaultInput));
  }

  const lines = result?.ok ? result.recipe.ingredientLines : ingredientLines;
  const factorLabel = result?.ok ? result.factor : null;

  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold text-slate-900">Zutaten</h2>

      {/* Steuerelemente – reine Anzeigeberechnung */}
      <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label
              htmlFor={inputId}
              className="block text-xs font-medium uppercase tracking-wide text-slate-600"
            >
              {servingsLabel}
            </label>
            <div className="mt-1 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => stepBy(-1)}
                aria-label={`Eine Einheit weniger ${servingsLabel}`}
                className="h-9 w-9 rounded-md border border-slate-300 bg-white text-lg font-semibold text-slate-700 shadow-sm hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                −
              </button>
              <input
                id={inputId}
                type="number"
                inputMode="decimal"
                step="any"
                min="0.01"
                max={String(MAX_TARGET_SERVINGS)}
                value={input}
                onChange={(event) => applyValue(event.target.value)}
                aria-invalid={!isValid || undefined}
                className="h-9 w-24 rounded-md border border-slate-300 bg-white px-2 text-center text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={() => stepBy(1)}
                aria-label={`Eine Einheit mehr ${servingsLabel}`}
                className="h-9 w-9 rounded-md border border-slate-300 bg-white text-lg font-semibold text-slate-700 shadow-sm hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                +
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { label: "½×", factor: 0.5 },
              { label: "1×", factor: 1 },
              { label: "2×", factor: 2 },
            ].map((quick) => (
              <button
                key={quick.label}
                type="button"
                onClick={() => setFactor(quick.factor)}
                className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {quick.label}
              </button>
            ))}
            <button
              type="button"
              onClick={resetToOriginal}
              className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              Original
            </button>
          </div>

          {factorLabel && factorLabel !== "1" ? (
            <p
              aria-live="polite"
              className="pb-1.5 text-sm font-medium text-indigo-700"
            >
              Faktor {factorLabel}
            </p>
          ) : null}
        </div>

        {!isValid ? (
          <p role="alert" className="mt-2 text-sm font-medium text-red-700">
            {INVALID_HINT}
          </p>
        ) : null}
      </div>

      {/* Zutatenliste – skalierte Anzeige bzw. Original bei Faktor1 */}
      <ul className="mt-3 space-y-1.5">
        {lines.map((line, index) => (
          <li key={index} className="flex gap-2 text-slate-800">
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
                <span className="text-slate-500"> ({line.preparation})</span>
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

      <p className="mt-3 text-xs text-slate-500">
        Mengen in den Zubereitungsschritten sowie Garzeiten und Temperaturen
        werden nicht automatisch angepasst. Nicht eindeutig erkannte Mengen
        bleiben unverändert.
      </p>
    </section>
  );
}
