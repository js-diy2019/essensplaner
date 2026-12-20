"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useOnlineStatus } from "@/hooks/use-online-status";
import type { RecipeListItem } from "@/server/recipes/service";
import { addDays, startOfWeek, weekDays } from "@/lib/planning/dates";

/**
 * M4 AP3: Wochenplan-Ansicht – Wochenraster (Desktop) bzw. tagesweise
 * Liste (mobil, ohne horizontales Scrollen). Anlegen, Bearbeiten,
 * Verschieben und Löschen laufen über die Meal-Plan-API im Formular.
 * Alle Datumsangaben sind Date-only (YYYY-MM-DD); „heute" wird im
 * Browser lokal bestimmt.
 */

type Slot = "breakfast" | "lunch" | "dinner" | "other";

type PlanEntry = {
  id: string;
  date: string;
  slot: Slot;
  servings: string;
  includeInShopping: boolean;
  recipe: { id: string; title: string };
};

type EditingState =
  | { mode: "create"; date: string; slot: Slot }
  | { mode: "update"; entry: PlanEntry };

const SLOT_ORDER: Slot[] = ["breakfast", "lunch", "dinner", "other"];
const SLOT_LABELS: Record<Slot, string> = {
  breakfast: "Frühstück",
  lunch: "Mittagessen",
  dinner: "Abendessen",
  other: "Übriges",
};
const WEEKDAY_SHORT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

/** Lokales Kalenderdatum des Browsers als Date-only-String. */
function localToday(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function weekdayShort(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return WEEKDAY_SHORT[(day + 6) % 7];
}

/** „21.-27. Dezember 2026" bzw. über Monatsgrenzen „28.12.2026-3.1.2027". */
function weekLabel(from: string, to: string): string {
  const fmtDayMonth = new Intl.DateTimeFormat("de-DE", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const fmtFull = new Intl.DateTimeFormat("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
  const fromDate = new Date(`${from}T00:00:00Z`);
  const toDate = new Date(`${to}T00:00:00Z`);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const sameMonth = sameYear && from.slice(5, 7) === to.slice(5, 7);
  if (sameMonth) {
    return `${fromDate.getUTCDate()}.${toDate.getUTCDate()}. ${fmtDayMonth.format(fromDate)}`;
  }
  if (sameYear) {
    return `${fromDate.getUTCDate()}.${fmtDayMonth.format(fromDate)} - ${toDate.getUTCDate()}. ${fmtDayMonth.format(toDate)}`;
  }
  return `${fmtFull.format(fromDate)} - ${fmtFull.format(toDate)}`;
}

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as
    | { error?: string }
    | null;
  if (!response.ok) {
    throw new Error(body?.error ?? `Fehler (${response.status})`);
  }
  return body as T;
}

export function WeekPlan() {
  const online = useOnlineStatus();
  // Lazy-Initialisierung: „heute", laufende Woche und ausgewählter Tag
  // entstehen ausschließlich lokal im Browser (ssr:false in der Seite).
  const [today] = useState(() => localToday());
  const [weekStart, setWeekStart] = useState(() => startOfWeek(localToday()));
  const [entries, setEntries] = useState<PlanEntry[]>([]);
  const [recipes, setRecipes] = useState<RecipeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [selectedDay, setSelectedDay] = useState(() =>
    startOfWeek(localToday()),
  );

  const loadEntries = useCallback(async (from: string) => {
    const to = addDays(from, 6);
    const data = await readJson<{ entries: PlanEntry[] }>(
      await fetch(`/api/meal-plan?from=${from}&to=${to}`),
    );
    return data.entries;
  }, []);

  // Wochendaten laden, sobald die Woche steht oder wechselt. Alle
  // SetState-Aufrufe liegen hinter Promises (react-hooks/set-state-in-effect):
  useEffect(() => {
    if (!weekStart) return;
    let cancelled = false;
    loadEntries(weekStart)
      .then((loaded) => {
        if (!cancelled) {
          setEntries(loaded);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Ladefehler");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [weekStart, loadEntries]);

  // Einmalig die Rezepte für die Auswahl laden:
  useEffect(() => {
    let cancelled = false;
    fetch("/api/recipes?limit=100")
      .then((response) => readJson<{ recipes: RecipeListItem[] }>(response))
      .then((data) => {
        if (!cancelled) setRecipes(data.recipes);
      })
      .catch(() => {
        // Auswahl-Fehler wird beim Speichern sichtbar.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const days = useMemo(
    () => (weekStart ? weekDays(weekStart) : []),
    [weekStart],
  );
  const weekEnd = days.length > 0 ? days[days.length - 1] : "";

  const entriesByDay = useMemo(() => {
    const map = new Map<string, PlanEntry[]>();
    for (const entry of entries) {
      const list = map.get(entry.date) ?? [];
      list.push(entry);
      map.set(entry.date, list);
    }
    return map;
  }, [entries]);

  async function reload() {
    if (!weekStart) return;
    try {
      setEntries(await loadEntries(weekStart));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ladefehler");
    }
  }

  function goToWeek(start: string) {
    setWeekStart(start);
    setSelectedDay(start);
    setEditing(null);
  }

  function openCreate(date: string) {
    setEditing({ mode: "create", date, slot: "dinner" });
  }

  function openUpdate(entry: PlanEntry) {
    setEditing({ mode: "update", entry });
  }

  function groupedEntries(dayEntries: PlanEntry[]): Array<{
    slot: Slot;
    items: PlanEntry[];
  }> {
    return SLOT_ORDER.map((slot) => ({
      slot,
      items: dayEntries.filter((entry) => entry.slot === slot),
    })).filter((group) => group.items.length > 0);
  }

  function renderEntry(entry: PlanEntry) {
    return (
      <button
        key={entry.id}
        type="button"
        onClick={() => openUpdate(entry)}
        className="w-full rounded border border-input bg-background px-2 py-1 text-left text-xs hover:bg-muted"
      >
        <span className="block font-medium">{entry.recipe.title}</span>
        <span className="block text-muted-foreground">
          {entry.servings} Port.
          {!entry.includeInShopping && (
            <span
              className="ml-1 rounded bg-amber-100 px-1 text-[10px] text-amber-900"
              title="Reste – nicht erneut einkaufen (im Plan belassen, ohne Einkaufsbedarf)"
            >
              Reste
            </span>
          )}
        </span>
      </button>
    );
  }

  function renderDayContent(date: string) {
    const dayEntries = entriesByDay.get(date) ?? [];
    return (
      <>
        {groupedEntries(dayEntries).map((group) => (
          <div key={group.slot} className="space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {SLOT_LABELS[group.slot]}
            </p>
            {group.items.map(renderEntry)}
          </div>
        ))}
        <button
          type="button"
          onClick={() => openCreate(date)}
          disabled={!online}
          title={
            online
              ? undefined
              : "Offline nicht verfügbar – braucht eine Verbindung"
          }
          className="mt-auto w-full rounded border border-dashed border-input px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
        >
          + Essen einplanen
        </button>
      </>
    );
  }

  return (
    <div className="mt-6 space-y-4">
      {/* Wochennavigation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => weekStart && goToWeek(addDays(weekStart, -7))}
            className="rounded-md border border-input px-3 py-1.5 text-sm hover:bg-muted"
            aria-label="Vorherige Woche"
          >
            ←
          </button>
          <button
            type="button"
            onClick={() => weekStart && goToWeek(addDays(weekStart, 7))}
            className="rounded-md border border-input px-3 py-1.5 text-sm hover:bg-muted"
            aria-label="Nächste Woche"
          >
            →
          </button>
          <button
            type="button"
            onClick={() => {
              const now = localToday();
              goToWeek(startOfWeek(now));
              setSelectedDay(now);
            }}
            className="rounded-md border border-input px-3 py-1.5 text-sm hover:bg-muted"
          >
            Diese Woche
          </button>
        </div>
        <p className="text-sm font-semibold">
          {weekStart && weekEnd ? weekLabel(weekStart, weekEnd) : "…"}
        </p>
        <a
          href="/shopping-lists"
          className="ml-auto rounded-md border border-input px-3 py-1.5 text-sm font-medium hover:bg-muted"
        >
          Einkaufsliste
        </a>
      </div>

      {error && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {/* Formular für Anlegen/Bearbeiten/Verschieben */}
      {editing && (
        <PlanEntryForm
          editing={editing}
          recipes={recipes}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
          }}
        />
      )}

      {loading && <p className="text-sm text-muted-foreground">Lade …</p>}

      {/* Desktop: Wochenraster */}
      {!loading && days.length > 0 && (
        <div className="hidden md:grid md:grid-cols-7 md:gap-2">
          {days.map((day) => (
            <div
              key={day}
              className={`flex min-h-40 flex-col gap-2 rounded-lg border p-2 ${
                day === today ? "border-primary/60 bg-primary/5" : "border-input"
              }`}
            >
              <header className="text-center text-xs">
                <span className="font-semibold">{weekdayShort(day)}</span>{" "}
                <span className="text-muted-foreground">{day.slice(8, 10)}.</span>
                {day === today && (
                  <span className="ml-1 rounded bg-primary px-1 text-[10px] text-primary-foreground">
                    heute
                  </span>
                )}
              </header>
              {renderDayContent(day)}
            </div>
          ))}
        </div>
      )}

      {/* Mobil: Tagesauswahl + Tagesliste (kein horizontales Scrollen) */}
      {!loading && days.length > 0 && (
        <div className="space-y-3 md:hidden">
          <div className="grid grid-cols-7 gap-1">
            {days.map((day) => (
              <button
                key={day}
                type="button"
                onClick={() => setSelectedDay(day)}
                className={`rounded-md border px-1 py-1.5 text-center text-xs ${
                  selectedDay === day
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input"
                }`}
              >
                <span className="block font-semibold">{weekdayShort(day)}</span>
                <span className="block">{day.slice(8, 10)}.</span>
                {day === today && (
                  <span className="block text-[9px] opacity-80">heute</span>
                )}
              </button>
            ))}
          </div>
          <div className="space-y-3 rounded-lg border border-input p-3">
            {renderDayContent(selectedDay || days[0])}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Formular für Anlegen (Datum/Slot vorbelegt), Bearbeiten, Verschieben
 * und Löschen eines Planeintrags.
 */
function PlanEntryForm({
  editing,
  recipes,
  onCancel,
  onSaved,
}: {
  editing: EditingState;
  recipes: RecipeListItem[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const isUpdate = editing.mode === "update";
  const initial = isUpdate ? editing.entry : null;
  const [recipeId, setRecipeId] = useState(
    initial ? initial.recipe.id : (recipes[0]?.id ?? ""),
  );
  const [servings, setServings] = useState(initial ? initial.servings : "4");
  const [slot, setSlot] = useState<Slot>(
    initial ? initial.slot : editing.mode === "create" ? editing.slot : "dinner",
  );
  const [date, setDate] = useState(
    initial ? initial.date : editing.mode === "create" ? editing.date : "",
  );
  const [includeInShopping, setIncludeInShopping] = useState(
    initial ? initial.includeInShopping : true,
  );
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Rezepte können sich nach dem Öffnen noch nachladen – deshalb wird der
  // effektive Wert abgeleitet und nicht per setState „nachgezogen":
  const effectiveRecipeId = recipeId || recipes[0]?.id || "";

  // Für das Select genügen id + title (der Select zeigt nur Titel an):
  const recipeOptions = useMemo<Array<{ id: string; title: string }>>(() => {
    const options: Array<{ id: string; title: string }> = recipes.map(
      (recipe) => ({ id: recipe.id, title: recipe.title }),
    );
    if (initial && !options.some((option) => option.id === initial.recipe.id)) {
      options.unshift({
        id: initial.recipe.id,
        title: initial.recipe.title,
      });
    }
    return options;
  }, [recipes, initial]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!effectiveRecipeId) {
      setFormError("Bitte ein Rezept auswählen.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        recipeId: effectiveRecipeId,
        date,
        slot,
        servings,
        includeInShopping,
      };
      const response = await fetch(
        isUpdate
          ? `/api/meal-plan-entries/${editing.mode === "update" ? editing.entry.id : ""}`
          : "/api/meal-plan-entries",
        {
          method: isUpdate ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      await readJson(response);
      onSaved();
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "Speichern fehlgeschlagen");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (editing.mode !== "update") return;
    if (!window.confirm("Diesen Planeintrag wirklich löschen?")) return;
    setSaving(true);
    setFormError(null);
    try {
      const response = await fetch(
        `/api/meal-plan-entries/${editing.entry.id}`,
        { method: "DELETE" },
      );
      await readJson(response);
      onSaved();
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "Löschen fehlgeschlagen");
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-lg border border-primary/40 bg-card p-4 shadow-sm"
    >
      <h2 className="text-sm font-semibold">
        {isUpdate ? "Eintrag bearbeiten" : "Essen einplanen"}
      </h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="block text-xs font-medium sm:col-span-2 lg:col-span-2">
          Rezept
          <select
            required
            value={effectiveRecipeId}
            onChange={(event) => setRecipeId(event.target.value)}
            className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            {recipeOptions.map((recipe) => (
              <option key={recipe.id} value={recipe.id}>
                {recipe.title}
              </option>
            ))}
            {recipeOptions.length === 0 && (
              <option value="">Keine Rezepte vorhanden</option>
            )}
          </select>
        </label>
        <label className="block text-xs font-medium">
          Menge (Portionen)
          <input
            type="number"
            required
            min="0.01"
            max="9999"
            step="0.01"
            value={servings}
            onChange={(event) => setServings(event.target.value)}
            className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
        </label>
        <label className="block text-xs font-medium">
          Zeitfenster
          <select
            value={slot}
            onChange={(event) => setSlot(event.target.value as Slot)}
            className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            {SLOT_ORDER.map((value) => (
              <option key={value} value={value}>
                {SLOT_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium">
          Datum
          <input
            type="date"
            required
            value={date}
            onChange={(event) => setDate(event.target.value)}
            className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
        </label>
      </div>
      <label
        className="mt-3 flex items-start gap-2 text-xs text-muted-foreground"
        title="Reste – nicht erneut einkaufen (im Plan belassen, ohne Einkaufsbedarf)"
      >
        <input
          type="checkbox"
          checked={includeInShopping}
          onChange={(event) => setIncludeInShopping(event.target.checked)}
          className="mt-0.5 h-4 w-4"
        />
        <span>
          Einkaufsbedarf erzeugen
          <span className="block">
            Häkchen entfernt = „Reste – nicht erneut einkaufen“ (bleibt im
            Plan, ohne Einkaufsbedarf).
          </span>
        </span>
      </label>
      {formError && (
        <p className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {formError}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          {saving ? "Speichert …" : "Speichern"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-input px-4 py-2 text-sm hover:bg-muted"
        >
          Abbrechen
        </button>
        {isUpdate && (
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={saving}
            className="ml-auto rounded-md border border-destructive/40 px-4 py-2 text-sm text-destructive hover:bg-destructive/10 disabled:opacity-50"
          >
            Löschen
          </button>
        )}
      </div>
      {isUpdate && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Datum und Zeitfenster zu ändern verschiebt den Eintrag.
        </p>
      )}
    </form>
  );
}
