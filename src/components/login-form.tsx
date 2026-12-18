"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { signIn } from "next-auth/react";
import {
  flattenZodIssues,
  loginSchema,
} from "@/lib/validation/auth";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);
    setFieldErrors({});

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setFieldErrors(flattenZodIssues(parsed.error));
      return;
    }

    startTransition(async () => {
      try {
        const result = await signIn("credentials", {
          email: parsed.data.email,
          password: parsed.data.password,
          redirect: false,
        });
        if (result?.error) {
          // Generische Meldung – verrät nicht, ob die E-Mail existiert.
          setFormError("E-Mail-Adresse oder Passwort ist falsch.");
          return;
        }
        router.push("/recipes");
        router.refresh();
      } catch {
        setFormError("Anmeldung derzeit nicht möglich. Bitte erneut versuchen.");
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
      {formError ? (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-sm font-medium text-red-800 ring-1 ring-red-200"
        >
          {formError}
        </p>
      ) : null}

      <div>
        <label
          htmlFor="login-email"
          className="block text-sm font-medium text-slate-700"
        >
          E-Mail-Adresse
        </label>
        <input
          id="login-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={fieldErrors.email ? true : undefined}
          aria-describedby={fieldErrors.email ? "login-email-error" : undefined}
          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        {fieldErrors.email?.map((msg) => (
          <p
            key={msg}
            id="login-email-error"
            className="mt-1 text-sm text-red-700"
          >
            {msg}
          </p>
        ))}
      </div>

      <div>
        <label
          htmlFor="login-password"
          className="block text-sm font-medium text-slate-700"
        >
          Passwort
        </label>
        <input
          id="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={fieldErrors.password ? true : undefined}
          aria-describedby={
            fieldErrors.password ? "login-password-error" : undefined
          }
          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        {fieldErrors.password?.map((msg) => (
          <p
            key={msg}
            id="login-password-error"
            className="mt-1 text-sm text-red-700"
          >
            {msg}
          </p>
        ))}
      </div>

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Anmeldung läuft …" : "Anmelden"}
      </button>

      <p className="text-sm text-slate-600">
        Noch kein Konto?{" "}
        <Link
          href="/register"
          className="font-medium text-indigo-600 hover:text-indigo-500"
        >
          Registrieren
        </Link>
      </p>
    </form>
  );
}
