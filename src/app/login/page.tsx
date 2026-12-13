import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { getSessionUser } from "@/server/auth/session";

export const metadata: Metadata = {
  title: "Anmelden · Essensplaner",
};

export default async function LoginPage() {
  const user = await getSessionUser();
  if (user) redirect("/recipes");

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <h1 className="text-2xl font-semibold text-slate-900">Anmelden</h1>
        <p className="mt-1 text-sm text-slate-600">
          Melde dich mit deinem Konto an, um deine Rezepte zu verwalten.
        </p>
        <LoginForm />
      </div>
    </main>
  );
}
