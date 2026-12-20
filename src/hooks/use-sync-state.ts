"use client";

import { useEffect, useState } from "react";
import {
  getSyncState,
  subscribeSync,
  type SyncState,
} from "@/lib/offline/sync-client";

/** M5 AP5: Abonniert den Sync-Status (Statuszeile ohne Modal). */
export function useSyncState(): SyncState {
  const [state, setState] = useState<SyncState>(getSyncState());

  useEffect(() => subscribeSync(setState), []);

  return state;
}
