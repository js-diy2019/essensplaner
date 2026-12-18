import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-4 text-center">
      <p className="text-3xl font-semibold text-slate-900">404</p>
      <p className="mt-2 text-slate-600">
        Diese Seite konnte nicht gefunden werden.
      </p>
      <Link
        href="/recipes"
        className="mt-6 rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
      >
        Zur Rezeptübersicht
      </Link>
    </main>
  );
}
