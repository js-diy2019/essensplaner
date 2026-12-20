"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { signOut } from "next-auth/react";
import { clearOfflineData } from "@/lib/offline/storage";

export function LogoutButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          // M5 AP5: lokale Offline-Daten vor dem Abmelden löschen.
          try {
            await clearOfflineData();
          } catch {
            /* best effort – Abmeldung soll immer gelingen */
          }
          await signOut({ callbackUrl: "/login" });
          router.refresh();
        })
      }
      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {pending ? "Abmeldung …" : "Abmelden"}
    </button>
  );
}
