"use client";

import { useCallback, useEffect, useState } from "react";
import { SHOPPING_CATEGORIES } from "@/lib/shopping/categories";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { enqueueChange } from "@/lib/offline/sync-client";
import { applyQueueToItems } from "@/lib/offline/apply";
import {
  ensureUserScope,
  getActiveListId,
  loadOfflineList,
  saveListForOffline,
} from "@/lib/offline/storage";
import { offlineDb, type OfflineItem, type OfflineList } from "@/lib/offline/db";
import { SyncStatus } from "@/components/sync-status";

/**
 * M4 AP8: Einkaufslisten-UI – Übersicht aller Listen, Detailansicht in
 * festen Kategorien, Abhaken, Kategorie-Korrektur, manuelle Posten,
 * Neu berechnen (erst nach Bestätigung). Client-seitiger Datenzugriff
 * ausschließlich über die Shopping-API (relative URLs).
 */

type ListSummary = {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  generatedAt: string;
  itemCount: number;
  checkedCount: number;
};

type Source = {
  recipeId: string;
  recipeTitle: string;
  ingredientRawText: string;
  scaledQuantity: string | null;
  ingredientName: string | null;
  preparation: string | null;
  planEntryId: string;
  planDate: string;
};

type ListItem = {
  id: string;
  kind: "generated" | "manual";
  displayName: string;
  rawText: string | null;
  quantity: string | null;
  unit: string | null;
  category: string;
  position: number;
  checked: boolean;
  checkedAt: string | null;
  source: Source[] | null;
  /** Serverstand der letzten Änderung (M5 Sync-Basis). */
  updatedAt?: string;
};

type ListDetail = {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  generatedAt: string;
  shareToken?: string | null;
  items: ListItem[];
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Kalenderdatum (lokal) als Date-only-String. */
function toDateOnly(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Aktuelle Woche (lokal, Montag beginnend) – bewusst browser-lokal. */
function currentWeek(): { from: string; to: string } {
  const today = new Date();
  const day = today.getDay() === 0 ? 7 : today.getDay();
  const monday = new Date(today);
  monday.setDate(today.getDate() - (day - 1));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { from: toDateOnly(monday), to: toDateOnly(sunday) };
}

/** DB-Numerik „375.000“ → Anzeige „375“ (deutsch). */
function formatQuantity(value: string | null): string | null {
  if (!value) return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return value;
  return num.toLocaleString("de-DE", { maximumFractionDigits: 3 });
}

function formatDate(value: string): string {
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year}`;
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `Fehler ${response.status}`;
  } catch {
    return `Fehler ${response.status}`;
  }
}

const INPUT_CLASS =
  "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200";

export default function ShoppingListView({
  sharedToken,
}: {
  sharedToken?: string;
} = {}): React.JSX.Element {
  const readOnly = Boolean(sharedToken);
  const online = useOnlineStatus();
  const sharedUrl = sharedToken
    ? `/api/shared/shopping-lists/${encodeURIComponent(sharedToken)}`
    : null;
  const [loading, setLoading] = useState(true);
  const [lists, setLists] = useState<ListSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ListDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const week = currentWeek();
  const [from, setFrom] = useState(week.from);
  const [to, setTo] = useState(week.to);

  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualQuantity, setManualQuantity] = useState("");
  const [manualUnit, setManualUnit] = useState("");
  const [manualCategory, setManualCategory] = useState("Sonstiges");

  const loadLists = useCallback(async () => {
    try {
      const response = await fetch("/api/shopping-lists");
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { lists: ListSummary[] };
      setLists(body.lists);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Laden fehlgeschlagen.");
    } finally {
      setLoading(false);
    }
  }, []);

  /** M5 AP5: Aktuelle Liste dauerhaft offline sichern (best effort). */
  async function persistOffline(list: ListDetail): Promise<void> {
    if (readOnly) return;
    try {
      const me = await fetch("/api/auth/me");
      if (!me.ok) return;
      const { userId } = (await me.json()) as { userId: string };
      await ensureUserScope(userId);
      const offlineList: OfflineList = {
        id: list.id,
        userId,
        title: list.title,
        startDate: list.startDate,
        endDate: list.endDate,
        generatedAt: list.generatedAt,
        shareToken: list.shareToken ?? null,
        lastSyncedAt: Date.now(),
        savedAt: Date.now(),
      };
      const items: OfflineItem[] = list.items.map((item) => ({
        id: item.id,
        listId: list.id,
        kind: item.kind,
        displayName: item.displayName,
        rawText: item.rawText,
        quantity: item.quantity,
        unit: item.unit,
        category: item.category,
        position: item.position,
        checked: item.checked,
        checkedAt: item.checkedAt,
        source: (item.source as unknown as OfflineItem["source"]) ?? null,
        serverUpdatedAt: item.updatedAt ?? null,
        localUpdatedAt: null,
        pending: false,
        createdOffline: false,
        deletedOffline: false,
      }));
      await saveListForOffline(offlineList, items);
    } catch {
      /* Offline-Sicherung ist best effort */
    }
  }

  const loadDetail = useCallback(
    async (id: string) => {
      try {
        const url = sharedUrl
          ? sharedUrl
          : `/api/shopping-lists/${encodeURIComponent(id)}`;
        const response = await fetch(url);
        if (!response.ok) throw new Error(await readError(response));
        const body = (await response.json()) as { list: ListDetail };
        setDetail(body.list);
        setSelectedId(sharedUrl ? null : id);
        setShareUrl(
          body.list.shareToken
            ? `${window.location.origin}/shopping-lists/shared/${body.list.shareToken}`
            : null,
        );
        setError(null);
        if (!sharedUrl) void persistOffline(body.list);
      } catch (cause) {
        // M5 AP5: Offline-Fallback – gespeicherter Stand + offene Queue.
        if (!sharedUrl) {
          const stored = await loadOfflineList(id);
          if (stored) {
            const changes = await offlineDb.changes
              .where("listId")
              .equals(id)
              .toArray();
            setDetail({
              id: stored.list.id,
              title: stored.list.title,
              startDate: stored.list.startDate,
              endDate: stored.list.endDate,
              generatedAt: stored.list.generatedAt,
              shareToken: stored.list.shareToken,
              items: applyQueueToItems(stored.items, changes) as unknown as
                ListItem[],
            });
            setSelectedId(id);
            setShareUrl(null);
            setError(null);
            return;
          }
        }
        setError(
          cause instanceof Error ? cause.message : "Laden fehlgeschlagen.",
        );
      }
    },
    [sharedUrl, readOnly],
  );

  useEffect(() => {
    // Initial laden: async-Pfad mit Abbruch-Guard (kein setState im
    // synchronen Effekt-Pfad). Geteilte Listen kommen über den Token.
    let cancelled = false;
    (async () => {
      try {
        if (sharedUrl) {
          const response = await fetch(sharedUrl);
          if (!response.ok) throw new Error(await readError(response));
          const body = (await response.json()) as { list: ListDetail };
          if (!cancelled) {
            setDetail(body.list);
            setShareUrl(
              body.list.shareToken
                ? `${window.location.origin}/shopping-lists/shared/${body.list.shareToken}`
                : null,
            );
            setError(null);
          }
        } else {
          const response = await fetch("/api/shopping-lists");
          if (!response.ok) throw new Error(await readError(response));
          const body = (await response.json()) as { lists: ListSummary[] };
          if (!cancelled) {
            setLists(body.lists);
            setError(null);
          }
        }
      } catch (cause) {
        if (!cancelled && !sharedUrl) {
          // M5 AP5: ohne Netz die zuletzt verwendete Liste offline öffnen.
          const activeId = await getActiveListId();
          if (activeId) {
            await loadDetail(activeId);
          } else {
            setError(
              "Keine Verbindung – offline wurde noch keine Liste gespeichert.",
            );
          }
        } else if (!cancelled) {
          setError(
            cause instanceof Error ? cause.message : "Laden fehlgeschlagen.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sharedUrl, loadDetail]);

  async function handleGenerate(event: React.FormEvent): Promise<void> {
    if (readOnly) return;
    event.preventDefault();
    setError(null);
    try {
      const response = await fetch("/api/shopping-lists", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from, to }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { list: ListDetail };
      await loadLists();
      await loadDetail(body.list.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Erstellen fehlgeschlagen.");
    }
  }

  async function handleRegenerate(): Promise<void> {
    if (readOnly) return;
    if (!detail) return;
    if (!online) {
      setError("Neu berechnen braucht eine Verbindung.");
      return;
    }
    const confirmed = window.confirm(
      "Liste neu berechnen? Generierte Posten und Häkchen werden ersetzt, manuelle Posten bleiben erhalten.",
    );
    if (!confirmed) return;
    setError(null);
    try {
      const response = await fetch(`/api/shopping-lists/${detail.id}/regenerate`, {
        method: "POST",
      });
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { list: ListDetail };
      setDetail(body.list);
      await loadLists();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Neu berechnen fehlgeschlagen.");
    }
  }

  async function patchItem(
    itemId: string,
    patch: Record<string, unknown>,
  ): Promise<void> {
    if (readOnly) return;
    if (!detail) return;
    setError(null);
    if (!online) {
      // M5 AP5: offline lokal anwenden und in die Änderungsqueue legen.
      const item = detail.items.find((entry) => entry.id === itemId);
      if (!item) return;
      const isCheck = "checked" in patch;
      setDetail({
        ...detail,
        items: detail.items.map((entry) =>
          entry.id === itemId
            ? { ...entry, ...(patch as Partial<ListItem>) }
            : entry,
        ),
      });
      await enqueueChange({
        listId: detail.id,
        itemId,
        change: isCheck
          ? patch.checked
            ? "checked"
            : "unchecked"
          : "manual-item-updated",
        payload: isCheck ? null : patch,
        expectedServerUpdatedAt: item.updatedAt ?? null,
      });
      return;
    }
    try {
      const response = await fetch(
        `/api/shopping-lists/${detail.id}/items/${itemId}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        },
      );
      if (!response.ok) throw new Error(await readError(response));
      await loadDetail(detail.id);
      await loadLists();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ändern fehlgeschlagen.");
    }
  }

  async function handleAddManual(event: React.FormEvent): Promise<void> {
    if (readOnly) return;
    event.preventDefault();
    if (!detail || !manualName.trim()) return;
    setError(null);
    const payload: Record<string, unknown> = {
      displayName: manualName.trim(),
      category: manualCategory,
    };
    if (manualQuantity.trim()) payload.quantity = manualQuantity.trim();
    if (manualUnit.trim()) payload.unit = manualUnit.trim();
    if (!online) {
      // M5 AP5: manuelle Posten sind offline anlegbar (Queue).
      const localId = crypto.randomUUID();
      const position =
        Math.max(0, ...detail.items.map((entry) => entry.position)) + 1;
      setDetail({
        ...detail,
        items: [
          ...detail.items,
          {
            id: localId,
            kind: "manual",
            displayName: manualName.trim(),
            rawText: null,
            quantity: manualQuantity.trim() || null,
            unit: manualUnit.trim() || null,
            category: manualCategory,
            position,
            checked: false,
            checkedAt: null,
            source: null,
            updatedAt: new Date().toISOString(),
          },
        ],
      });
      setManualName("");
      setManualQuantity("");
      setManualUnit("");
      await enqueueChange({
        listId: detail.id,
        itemId: localId,
        change: "manual-item-created",
        payload: { ...payload, position },
        expectedServerUpdatedAt: null,
      });
      return;
    }
    try {
      const response = await fetch(`/api/shopping-lists/${detail.id}/items`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await readError(response));
      setManualName("");
      setManualQuantity("");
      setManualUnit("");
      await loadDetail(detail.id);
      await loadLists();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Hinzufügen fehlgeschlagen.");
    }
  }

  async function handleDelete(itemId: string): Promise<void> {
    if (readOnly) return;
    if (!detail) return;
    setError(null);
    if (!online) {
      const item = detail.items.find((entry) => entry.id === itemId);
      if (!item) return;
      if (item.kind !== "manual") {
        setError("Offline nur manuelle Posten löschbar.");
        return;
      }
      setDetail({
        ...detail,
        items: detail.items.filter((entry) => entry.id !== itemId),
      });
      await enqueueChange({
        listId: detail.id,
        itemId,
        change: "manual-item-deleted",
        payload: null,
        expectedServerUpdatedAt: item.updatedAt ?? null,
      });
      return;
    }
    try {
      const response = await fetch(
        `/api/shopping-lists/${detail.id}/items/${itemId}`,
        { method: "DELETE" },
      );
      if (!response.ok) throw new Error(await readError(response));
      await loadDetail(detail.id);
      await loadLists();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Löschen fehlgeschlagen.");
    }
  }

  async function handleShareToggle(): Promise<void> {
    if (!detail || readOnly) return;
    if (!online) {
      setError("Teilen braucht eine Verbindung.");
      return;
    }
    setError(null);
    try {
      const response = await fetch(
        `/api/shopping-lists/${detail.id}/share`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ enabled: !shareUrl }),
        },
      );
      if (!response.ok) throw new Error(await readError(response));
      const body = (await response.json()) as { shareToken: string | null };
      setShareUrl(
        body.shareToken
          ? `${window.location.origin}/shopping-lists/shared/${body.shareToken}`
          : null,
      );
      setCopied(false);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Teilen fehlgeschlagen.",
      );
    }
  }

  async function handleCopyShare(): Promise<void> {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Kopieren nicht möglich – Link markieren und kopieren.");
    }
  }

  /** Textexport: flach nach Kategorien, abgehakte Posten gekennzeichnet. */
  function toTextExport(list: ListDetail): string {
    const lines: string[] = [
      list.title,
      `${formatDate(list.startDate)} – ${formatDate(list.endDate)}`,
      "",
    ];
    for (const category of SHOPPING_CATEGORIES) {
      const items = list.items.filter((item) => item.category === category);
      if (items.length === 0) continue;
      lines.push(category);
      for (const item of items) {
        const quantity = formatQuantity(item.quantity);
        const amount = quantity
          ? `${quantity}${item.unit ? ` ${item.unit}` : ""} `
          : "";
        const mark = item.checked ? "[x]" : "[ ]";
        const manual = item.kind === "manual" ? " (manuell)" : "";
        lines.push(`${mark} ${amount}${item.displayName}${manual}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  async function handleCopyText(): Promise<void> {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(toTextExport(detail));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Kopieren nicht möglich.");
    }
  }

  function handleDownloadText(): void {
    if (!detail) return;
    const blob = new Blob([toTextExport(detail)], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${detail.title.replace(/[^\w\däöüÄÖÜ-]+/g, "_")}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  if (loading) {
    return <p className="text-sm text-neutral-500">Listen werden geladen …</p>;
  }

  const checkedCount = detail
    ? detail.items.filter((item) => item.checked).length
    : 0;

  return (
    <div className="space-y-6">
      {error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {!readOnly ? (
      <section className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-neutral-800">
          Neue Einkaufsliste aus dem Wochenplan
        </h2>
        <form onSubmit={handleGenerate} className="mt-3 flex flex-wrap gap-3">
          <label className="text-sm text-neutral-700">
            Von
            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              required
              className={`${INPUT_CLASS} mt-1`}
            />
          </label>
          <label className="text-sm text-neutral-700">
            Bis
            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              required
              className={`${INPUT_CLASS} mt-1`}
            />
          </label>
          <button
            type="submit"
            className="mt-5 self-end rounded-md bg-amber-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2"
          >
            Einkaufsliste erzeugen
          </button>
        </form>
        <p className="mt-2 text-xs text-neutral-500">
          Höchstens 62 Tage pro Liste. Bereits erzeugte Listen bleiben
          unverändert, bis Sie sie ausdrücklich neu berechnen.
        </p>
      </section>
      ) : null}

      {!readOnly ? (
      <section className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-neutral-800">
            Vorhandene Listen
          </h2>
          <SyncStatus />
        </div>
        {!online ? (
          <p
            className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800"
            data-testid="offline-notice"
          >
            Sie sind offline. Einkaufsliste, Abhaken und Textexport
            funktionieren; Rezepte, Plan und Neu berechnen sind deaktiviert.
          </p>
        ) : null}
        {lists.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500">
            Noch keine Einkaufsliste vorhanden.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-100">
            {lists.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => void loadDetail(entry.id)}
                  className={`flex w-full items-center justify-between px-2 py-3 text-left hover:bg-amber-50 ${
                    selectedId === entry.id ? "bg-amber-50" : ""
                  }`}
                >
                  <span>
                    <span className="block text-sm font-medium text-neutral-900">
                      {entry.title}
                    </span>
                    <span className="block text-xs text-neutral-500">
                      {formatDate(entry.startDate)} – {formatDate(entry.endDate)}
                    </span>
                  </span>
                  <span className="text-xs text-neutral-600">
                    {entry.checkedCount}/{entry.itemCount} erledigt
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      ) : null}

      {detail ? (
        <section className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-neutral-900">
                {detail.title}
              </h2>
              <p className="text-xs text-neutral-500">
                {formatDate(detail.startDate)} – {formatDate(detail.endDate)} ·{" "}
                {checkedCount} von {detail.items.length} erledigt
              </p>
            </div>
            {!readOnly ? (
              <button
                type="button"
                onClick={() => void handleRegenerate()}
                disabled={!online}
                title={
                  online
                    ? undefined
                    : "Offline nicht verfügbar – braucht eine Verbindung"
                }
                className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 shadow-sm hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Neu berechnen
              </button>
            ) : null}
          </div>

          {!readOnly ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleShareToggle()}
                disabled={!online}
                title={
                  online
                    ? undefined
                    : "Offline nicht verfügbar – braucht eine Verbindung"
                }
                className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 shadow-sm hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {shareUrl ? "Share-Link deaktivieren" : "Share-Link aktivieren"}
              </button>
              {shareUrl ? (
                <>
                  <input
                    readOnly
                    value={shareUrl}
                    onFocus={(event) => event.target.select()}
                    className="min-w-56 flex-1 rounded-md border border-neutral-300 bg-neutral-50 px-2 py-1.5 text-xs text-neutral-600"
                    aria-label="Share-Link"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyShare()}
                    className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 shadow-sm hover:bg-neutral-50"
                  >
                    {copied ? "Kopiert!" : "Link kopieren"}
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyText()}
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 shadow-sm hover:bg-neutral-50"
            >
              Als Text kopieren
            </button>
            <button
              type="button"
              onClick={handleDownloadText}
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 shadow-sm hover:bg-neutral-50"
            >
              Herunterladen (.txt)
            </button>
          </div>
          {!readOnly ? (
            <p className="mt-1 text-xs text-neutral-500">
              Wer den Share-Link hat, sieht die Liste nur lesen – Bearbeiten
              bleibt privat.
            </p>
          ) : null}

          <div className="mt-3 h-2 overflow-hidden rounded-full bg-neutral-100">
            <div
              className="h-full rounded-full bg-amber-500 transition-all"
              style={{
                width: `${
                  detail.items.length === 0
                    ? 0
                    : Math.round((checkedCount / detail.items.length) * 100)
                }%`,
              }}
            />
          </div>

          {detail.items.length === 0 ? (
            <p className="mt-4 text-sm text-neutral-500">
              Keine Posten – der gewählte Zeitraum enthält keine Zutaten
              (oder alle Einträge sind als „Reste“ markiert).
            </p>
          ) : (
            <div className="mt-4 space-y-5">
              {SHOPPING_CATEGORIES.map((category) => {
                const items = detail.items.filter(
                  (item) => item.category === category,
                );
                if (items.length === 0) return null;
                return (
                  <div key={category}>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      {category}
                    </h3>
                    <ul className="mt-2 divide-y divide-neutral-100">
                      {items.map((item) => (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center gap-2 py-2"
                        >
                          <input
                            type="checkbox"
                            checked={item.checked}
                            onChange={(event) =>
                              void patchItem(item.id, {
                                checked: event.target.checked,
                              })
                            }
                            className="h-4 w-4 rounded border-neutral-300 text-amber-600 focus:ring-amber-500 disabled:opacity-50"
                            aria-label={`${item.displayName} abhaken`}
                            disabled={readOnly}
                          />
                          <span
                            className={`min-w-0 flex-1 text-sm ${
                              item.checked
                                ? "text-neutral-400 line-through"
                                : "text-neutral-900"
                            }`}
                          >
                            {formatQuantity(item.quantity) ? (
                              <span className="font-medium tabular-nums">
                                {formatQuantity(item.quantity)}
                                {item.unit ? ` ${item.unit}` : ""}
                              </span>
                            ) : null}{" "}
                            {item.displayName}
                            {item.source && item.source.length > 0 ? (
                              <span className="ml-1 text-xs text-neutral-400">
                                · aus {item.source[0].recipeTitle}
                                {item.source.length > 1
                                  ? ` +${item.source.length - 1}`
                                  : ""}
                              </span>
                            ) : null}
                          </span>
                          <select
                            value={
                              SHOPPING_CATEGORIES.includes(
                                item.category as (typeof SHOPPING_CATEGORIES)[number],
                              )
                                ? item.category
                                : "Sonstiges"
                            }
                            onChange={(event) =>
                              void patchItem(item.id, {
                                category: event.target.value,
                              })
                            }
                            className="rounded border-neutral-200 text-xs text-neutral-600 focus:border-amber-500 focus:ring-amber-500"
                            aria-label={`Kategorie für ${item.displayName}`}
                            disabled={readOnly}
                          >
                            {SHOPPING_CATEGORIES.map((option) => (
                              <option key={option} value={option}>
                                {option}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => void handleDelete(item.id)}
                            className="text-xs text-neutral-400 hover:text-red-600 disabled:opacity-40"
                            aria-label={`${item.displayName} entfernen`}
                            disabled={readOnly}
                          >
                            Entfernen
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}

          <form
            onSubmit={handleAddManual}
            hidden={readOnly}
            className="mt-6 rounded-md border border-dashed border-neutral-300 p-3"
          >
            <h3 className="text-sm font-semibold text-neutral-800">
              Posten hinzufügen
            </h3>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                type="text"
                value={manualName}
                onChange={(event) => setManualName(event.target.value)}
                placeholder="z. B. Küchenrolle"
                required
                maxLength={120}
                className={`${INPUT_CLASS} w-48 flex-1`}
              />
              <input
                type="text"
                value={manualQuantity}
                onChange={(event) => setManualQuantity(event.target.value)}
                placeholder="Menge"
                inputMode="decimal"
                maxLength={10}
                className={`${INPUT_CLASS} w-24`}
              />
              <input
                type="text"
                value={manualUnit}
                onChange={(event) => setManualUnit(event.target.value)}
                placeholder="Einheit"
                maxLength={24}
                className={`${INPUT_CLASS} w-24`}
              />
              <select
                value={manualCategory}
                onChange={(event) => setManualCategory(event.target.value)}
                className={`${INPUT_CLASS} w-48`}
                aria-label="Kategorie"
              >
                {SHOPPING_CATEGORIES.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="rounded-md bg-neutral-800 px-3 py-2 text-sm font-semibold text-white hover:bg-neutral-700"
              >
                Hinzufügen
              </button>
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              Manuelle Posten bleiben beim Neuberechnen erhalten.
            </p>
          </form>
        </section>
      ) : null}
    </div>
  );
}
