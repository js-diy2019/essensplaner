"use client";

import { useState } from "react";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { useSyncState } from "@/hooks/use-sync-state";
import { syncNow } from "@/lib/offline/sync-client";
import { syncStatusLabel } from "@/lib/offline/sync";

const TONE_CLASSES: Record<string, string> = {
  ok: "text-green-600",
  pending: "text-amber-600",
  offline: "text-muted",
  error: "text-destructive",
};

/**
 * M5 AP5: Dezenter Sync-Statusindikator (synchron/ausstehend/offline +
 * Anzahl) mit manuellem „Erneut synchronisieren" – ohne Modal-Dialog.
 */
export function SyncStatus() {
  const online = useOnlineStatus();
  const sync = useSyncState();
  const [busy, setBusy] = useState(false);

  const label = syncStatusLabel(
    { ...sync.stats, syncing: sync.syncing || busy },
    online,
  );
  const hasWork = sync.stats.pending > 0 || sync.stats.failed > 0;

  return (
    <div
      className="flex items-center gap-2 text-sm"
      role="status"
      aria-live="polite"
      data-testid="sync-status"
    >
      <span className={TONE_CLASSES[label.tone] ?? "text-muted"}>
        {label.text}
      </span>
      {sync.conflicts > 0 && (
        <span className="text-muted" data-testid="sync-conflicts">
          · {sync.conflicts} Konflikt(e): Serverstand übernommen
        </span>
      )}
      {online && hasWork && (
        <button
          type="button"
          className="rounded border border-input bg-transparent px-2 py-0.5 text-xs hover:bg-muted"
          disabled={sync.syncing || busy}
          onClick={() => {
            setBusy(true);
            void syncNow({ force: true }).finally(() => setBusy(false));
          }}
          data-testid="sync-retry"
        >
          Erneut synchronisieren
        </button>
      )}
    </div>
  );
}
