/**
 * M5 AP5: Wendet offene Queue-Änderungen auf den gespeicherten
 * Serverstand an (rein, testbar) – so entsteht der Offline-Ansichts-
 * zustand: Serverstand + noch nicht synchronisierte Änderungen.
 */

export type QueueLike = {
  clientChangeId: string;
  itemId: string | null;
  change: string;
  payload: Record<string, unknown> | null;
  pending: boolean;
};

export type ItemLike = {
  id: string;
  checked: boolean;
  kind: string;
  position: number;
  displayName: string;
  quantity: string | null;
  unit: string | null;
  category: string;
  rawText?: string | null;
};

export function applyQueueToItems<T extends ItemLike>(
  items: T[],
  changes: QueueLike[],
): T[] {
  // Reihenfolge wie übergeben: die Queue ist bereits FIFO-geordnet
  // (Auto-Increment-ID der Änderungsprotokolle).
  let result = [...items];
  const ordered = changes.filter((change) => change.pending);

  for (const change of ordered) {
    switch (change.change) {
      case "checked":
      case "unchecked": {
        if (!change.itemId) break;
        result = result.map((item) =>
          item.id === change.itemId
            ? { ...item, checked: change.change === "checked" }
            : item,
        );
        break;
      }
      case "manual-item-created": {
        if (!change.itemId || result.some((item) => item.id === change.itemId))
          break;
        const payload = change.payload ?? {};
        result.push({
          ...(payload as Partial<T>),
          id: change.itemId,
          kind: "manual",
          checked: false,
          displayName: String(payload.displayName ?? "Neuer Posten"),
          rawText: (payload.rawText as string | null) ?? null,
          quantity: (payload.quantity as string | null) ?? null,
          unit: (payload.unit as string | null) ?? null,
          category: String(payload.category ?? "Sonstiges"),
          position: Number(
            payload.position ?? Math.max(0, ...result.map((item) => item.position)) + 1,
          ),
        } as T);
        break;
      }
      case "manual-item-updated": {
        if (!change.itemId || !change.payload) break;
        result = result.map((item) =>
          item.id === change.itemId
            ? {
                ...item,
                displayName:
                  (change.payload!.displayName as string | undefined) ??
                  item.displayName,
                quantity:
                  (change.payload!.quantity as string | undefined) ??
                  item.quantity,
                unit: (change.payload!.unit as string | undefined) ?? item.unit,
                category:
                  (change.payload!.category as string | undefined) ??
                  item.category,
              }
            : item,
        );
        break;
      }
      case "manual-item-deleted": {
        if (!change.itemId) break;
        result = result.filter((item) => item.id !== change.itemId);
        break;
      }
    }
  }
  return result;
}
