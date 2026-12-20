import { describe, expect, it } from "vitest";
import { applyQueueToItems, type ItemLike } from "@/lib/offline/apply";

/**
 * M5 AP5: Offline-Ansicht = Serverstand + offene Queue-Änderungen
 * (reine Funktion, E2E-Grundlage für das Offline-Lesen).
 */

function item(id: string, overrides: Partial<ItemLike> = {}): ItemLike {
  return {
    id,
    kind: "generated",
    checked: false,
    position: 1,
    displayName: `Posten ${id}`,
    quantity: null,
    unit: null,
    category: "Sonstiges",
    rawText: null,
    ...overrides,
  };
}

const change = (
  overrides: Partial<{
    clientChangeId: string;
    itemId: string | null;
    change: string;
    payload: Record<string, unknown> | null;
    pending: boolean;
  }> = {},
) => ({
  clientChangeId: overrides.clientChangeId ?? "c1",
  itemId: overrides.itemId ?? "i1",
  change: overrides.change ?? "checked",
  payload: overrides.payload ?? null,
  pending: overrides.pending ?? true,
});

describe("applyQueueToItems (Offline-Ansicht)", () => {
  it("wendet Abhaken und Aufheben in Übermittlungsreihenfolge an", () => {
    const items = [item("i1"), item("i2")];
    const result = applyQueueToItems(items, [
      change({ clientChangeId: "c1", itemId: "i1", change: "checked" }),
      change({ clientChangeId: "c2", itemId: "i1", change: "unchecked" }),
    ]);
    expect(result.find((entry) => entry.id === "i1")?.checked).toBe(false);
  });

  it("ergänzt offline angelegte manuelle Posten (idempotent)", () => {
    const items = [item("i1")];
    const created = change({
      clientChangeId: "c1",
      itemId: "neu",
      change: "manual-item-created",
      payload: { displayName: "Nachschub", category: "Getränke" },
    });
    const once = applyQueueToItems(items, [created]);
    expect(once).toHaveLength(2);
    expect(once[1].displayName).toBe("Nachschub");
    // Doppelte Übermittlung legt keinen zweiten Posten an:
    const twice = applyQueueToItems(items, [created, created]);
    expect(twice).toHaveLength(2);
  });

  it("wendet Feld-Änderungen und Löschungen an", () => {
    const items = [item("i1"), item("i2", { kind: "manual" })];
    const result = applyQueueToItems(items, [
      change({
        clientChangeId: "c1",
        itemId: "i1",
        change: "manual-item-updated",
        payload: { displayName: "Korrigiert", category: "Gemüse" },
      }),
      change({ clientChangeId: "c2", itemId: "i2", change: "manual-item-deleted" }),
    ]);
    expect(result.find((entry) => entry.id === "i1")?.displayName).toBe(
      "Korrigiert",
    );
    expect(result.find((entry) => entry.id === "i1")?.category).toBe("Gemüse");
    expect(result.some((entry) => entry.id === "i2")).toBe(false);
  });

  it("ignoriert bereits verarbeitete (pending=false) Änderungen", () => {
    const items = [item("i1")];
    const result = applyQueueToItems(items, [
      change({ change: "checked", pending: false }),
    ]);
    expect(result[0].checked).toBe(false);
  });
});
