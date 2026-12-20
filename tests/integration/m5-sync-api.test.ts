import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, truncateAll } from "../helpers/db";
import { registerUser } from "@/server/auth/register";
import { POST as listsPost } from "@/app/api/shopping-lists/route";
import { GET as listGet } from "@/app/api/shopping-lists/[id]/route";
import { POST as itemPost } from "@/app/api/shopping-lists/[id]/items/route";
import { PATCH as itemPatch } from "@/app/api/shopping-lists/[id]/items/[itemId]/route";
import { POST as syncPost } from "@/app/api/shopping-lists/[id]/sync/route";

/**
 * M5 AP4: PATCH mit expectedUpdatedAt (409 inkl. Serverzustand),
 * Idempotenz, Batch-`/sync` (applied|conflict|rejected, Teilresultat,
 * Reihenfolge, Payload-Limit), Rate-Limit und Haushaltsabgrenzung.
 */

const sessionState = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
}));
vi.mock("@/server/auth/session", () => ({
  getSessionUser: async () => sessionState.user,
  requireSessionUser: async () => {
    if (!sessionState.user) throw new Error("UNAUTHORIZED");
    return sessionState.user;
  },
}));

function jsonRequest(method: string, body: unknown, url: string): Request {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

let listId = "";
let itemIdA = "";
let itemIdB = "";

async function registerTestUser(email: string): Promise<{ id: string }> {
  const result = await registerUser({ email, password: "geheim123" });
  if (!result.ok) throw new Error("registration failed");
  sessionState.user = { id: result.userId, email };
  return { id: result.userId };
}

async function addManualItem(displayName: string): Promise<string> {
  const response = await itemPost(
    jsonRequest(
      "POST",
      { displayName },
      `http://test/api/shopping-lists/${listId}/items`,
    ),
    { params: Promise.resolve({ id: listId }) },
  );
  const body = await response.json();
  if (response.status !== 201) {
    throw new Error(`manual item failed: ${response.status}`);
  }
  return body.item.id as string;
}

beforeEach(async () => {
  await truncateAll();
  await registerTestUser(`sync-${Date.now()}-${Math.random()}@example.org`);

  const generated = await listsPost(
    jsonRequest(
      "POST",
      { from: "2026-12-21", to: "2026-12-27" },
      "http://test/api/shopping-lists",
    ),
  );
  const generatedBody = await generated.json();
  listId = generatedBody.list.id as string;
  itemIdA = await addManualItem("Butter");
  itemIdB = await addManualItem("Milch");
});

afterAll(async () => {
  await closeDb();
});

async function getItem(id: string) {
  const response = await listGet(
    new Request(`http://test/api/shopping-lists/${listId}`),
    { params: Promise.resolve({ id: listId }) },
  );
  const body = await response.json();
  return body.list.items.find((item: { id: string }) => item.id === id);
}

describe("M5 AP4: PATCH mit expectedUpdatedAt", () => {
  it("setzt updatedAt in jeder Item-Antwort", async () => {
    const item = await getItem(itemIdA);
    expect(item.updatedAt).toBeTruthy();
  });

  it("korrekter Stand →200 und aktualisiert updatedAt", async () => {
    const before = await getItem(itemIdA);
    const response = await itemPatch(
      jsonRequest(
        "PATCH",
        { checked: true, expectedUpdatedAt: before.updatedAt },
        `http://test/api/shopping-lists/${listId}/items/${itemIdA}`,
      ),
      { params: Promise.resolve({ id: listId, itemId: itemIdA }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.item.checked).toBe(true);
    expect(body.item.updatedAt).not.toBe(before.updatedAt);
  });

  it("veralteter Stand mit Widerspruch →409 inkl. Serverzustand", async () => {
    const before = await getItem(itemIdA);
    // Erste Änderung (validiert) …
    const first = await itemPatch(
      jsonRequest(
        "PATCH",
        { checked: true, expectedUpdatedAt: before.updatedAt },
        `http://test/api/shopping-lists/${listId}/items/${itemIdA}`,
      ),
      { params: Promise.resolve({ id: listId, itemId: itemIdA }) },
    );
    expect(first.status).toBe(200);
    // … dann parallele Änderung mit veraltetem Erwartungswert:
    const stale = await itemPatch(
      jsonRequest(
        "PATCH",
        { checked: false, expectedUpdatedAt: before.updatedAt },
        `http://test/api/shopping-lists/${listId}/items/${itemIdA}`,
      ),
      { params: Promise.resolve({ id: listId, itemId: itemIdA }) },
    );
    expect(stale.status).toBe(409);
    const body = await stale.json();
    expect(body.serverItem.checked).toBe(true); // Serverzustand bleibt
  });

  it("Doppelübermittlung mit veraltetem Stand ist idempotent (200)", async () => {
    const before = await getItem(itemIdA);
    const payload = { checked: true, expectedUpdatedAt: before.updatedAt };
    const first = await itemPatch(
      jsonRequest(
        "PATCH",
        payload,
        `http://test/api/shopping-lists/${listId}/items/${itemIdA}`,
      ),
      { params: Promise.resolve({ id: listId, itemId: itemIdA }) },
    );
    expect(first.status).toBe(200);
    const duplicate = await itemPatch(
      jsonRequest(
        "PATCH",
        payload,
        `http://test/api/shopping-lists/${listId}/items/${itemIdA}`,
      ),
      { params: Promise.resolve({ id: listId, itemId: itemIdA }) },
    );
    expect(duplicate.status).toBe(200);
    const body = await duplicate.json();
    expect(body.item.checked).toBe(true);
  });

  it("ohne expectedUpdatedAt bleibt rückwärtskompatibel (200)", async () => {
    const response = await itemPatch(
      jsonRequest(
        "PATCH",
        { checked: true },
        `http://test/api/shopping-lists/${listId}/items/${itemIdA}`,
      ),
      { params: Promise.resolve({ id: listId, itemId: itemIdA }) },
    );
    expect(response.status).toBe(200);
  });
});

describe("M5 AP4: Batch /sync", () => {
  function change(
    overrides: Partial<{
      clientChangeId: string;
      itemId: string | null;
      change: string;
      payload: Record<string, unknown> | null;
      expectedServerUpdatedAt: string | null;
    }> = {},
  ) {
    return {
      clientChangeId: overrides.clientChangeId ?? crypto.randomUUID(),
      itemId: overrides.itemId ?? itemIdA,
      change: overrides.change ?? "checked",
      payload: overrides.payload ?? null,
      expectedServerUpdatedAt:
        overrides.expectedServerUpdatedAt === undefined
          ? null
          : overrides.expectedServerUpdatedAt,
      localTimestamp: new Date().toISOString(),
    };
  }

  async function sync(changes: unknown[]) {
    return syncPost(
      jsonRequest(
        "POST",
        { changes },
        `http://test/api/shopping-lists/${listId}/sync`,
      ),
      { params: Promise.resolve({ id: listId }) },
    );
  }

  it("wendet Änderungen in Reihenfolge an (applied) und liefert updatedAt", async () => {
    const item = await getItem(itemIdA);
    const response = await sync([
      change({ expectedServerUpdatedAt: item.updatedAt }),
      change({ itemId: itemIdB, expectedServerUpdatedAt: (await getItem(itemIdB)).updatedAt }),
    ]);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.results.map((entry: { result: string }) => entry.result)).toEqual([
      "applied",
      "applied",
    ]);
    expect(body.applied).toBe(2);
    expect(body.results[0].item.updatedAt).toBeTruthy();
    const after = await getItem(itemIdA);
    expect(after.checked).toBe(true);
  });

  it("meldet Konflikte mit Serverzustand, ungültige Einträge als rejected", async () => {
    const item = await getItem(itemIdA);
    const response = await sync([
      change({ expectedServerUpdatedAt: "2020-01-01T00:00:00.000Z" }),
      change({ itemId: crypto.randomUUID() }),
      change({
        change: "manual-item-created",
        itemId: crypto.randomUUID(),
        payload: { displayName: "Offline-Nachschub" },
      }),
    ]);
    const body = await response.json();
    expect(body.results[0].result).toBe("conflict");
    expect(body.results[0].item.id).toBe(itemIdA); // Serverzustand
    expect(body.results[1].result).toBe("rejected");
    expect(body.results[2].result).toBe("applied");
    expect(body.conflicts).toBe(1);
    expect(body.rejected).toBe(1);
    // Der konfligierende Eintrag bleibt unverändert (Server gewinnt):
    const after = await getItem(itemIdA);
    expect(after.checked).toBe(false);
    expect(after.updatedAt).toBe(item.updatedAt);
  });

  it("ist bei Doppelübermittlung idempotent", async () => {
    const createdId = crypto.randomUUID();
    const queue = [
      change({
        change: "manual-item-created",
        itemId: createdId,
        payload: { displayName: "Doppel-Posten" },
      }),
    ];
    const first = await sync(queue);
    const second = await sync(queue);
    expect((await first.json()).applied).toBe(1);
    expect((await second.json()).applied).toBe(1); // keine Duplikate
    const list = await listGet(
      new Request(`http://test/api/shopping-lists/${listId}`),
      { params: Promise.resolve({ id: listId }) },
    );
    const items = (await list.json()).list.items as Array<{ displayName: string }>;
    expect(
      items.filter((entry) => entry.displayName === "Doppel-Posten"),
    ).toHaveLength(1);
  });

  it("leere und überzählige Payloads werden abgelehnt", async () => {
    expect((await sync([])).status).toBe(422);
    const tooMany = Array.from({ length: 201 }, () => change());
    expect((await sync(tooMany)).status).toBe(422);
  });

  it("fremde Haushalte erhalten einheitlich404", async () => {
    await registerTestUser(`other-${Date.now()}@example.org`);
    const response = await sync([change()]);
    expect(response.status).toBe(404);
  });

  it("manuelle Einträge sind über die Queue löschbar", async () => {
    const tempId = await addManualItem("Temporär");
    const response = await sync([
      change({ itemId: tempId, change: "manual-item-deleted" }),
    ]);
    expect((await response.json()).applied).toBe(1);
    const list = await listGet(
      new Request(`http://test/api/shopping-lists/${listId}`),
      { params: Promise.resolve({ id: listId }) },
    );
    const items = (await list.json()).list.items as Array<{ id: string }>;
    expect(items.some((entry) => entry.id === tempId)).toBe(false);
  });
});
