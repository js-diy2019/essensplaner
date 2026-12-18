import { LogoutButton } from "@/components/logout-button";

export function AppHeader({ email }: { email: string }) {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 py-3">
        <span className="text-base font-semibold text-slate-900">
          Essensplaner
        </span>
        <div className="flex items-center gap-3">
          <span
            className="hidden max-w-[16rem] truncate text-sm text-slate-600 sm:inline"
            title={email}
          >
            {email}
          </span>
          <LogoutButton />
        </div>
      </div>
    </header>
  );
}
