"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  flattenZodIssues,
  registerSchema,
} from "@/lib/validation/auth";

type ApiErrorBody = {
  error?: {
    code?: string;
    message?: string;
    fields?: Record<string, string[]>;
  };
};

export function RegisterForm() {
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

    const parsed = registerSchema.safeParse({ email, password });
    if (!parsed.success) {
      setFieldErrors(flattenZodIssues(parsed.error));
      return;
    }

    startTransition(async () => {
      try {
        const response = await fetch("/api/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        });
        const data = (await response.json().catch(() => null)) as
          | ApiErrorBody
          | null;

        if (response.ok) {
          router.push("/login");
          router.refresh();
          return;
        }

        if (response.status === 422 && data?.error?.fields) {
          setFieldErrors(data.error.fields);
          setFormError(data.error.message ?? "Bitte prüfe die Eingaben.");
          return;
        }

        setFormError(
          data?.error?.message ??
            "Registrierung konnte nicht abgeschlossen werden.",
        );
      } catch {
        setFormError(
          "Registrierung derzeit nicht möglich. Bitte erneut versuchen.",
        );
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
          htmlFor="register-email"
          className="block text-sm font-medium text-slate-700"
        >
          E-Mail-Adresse
        </label>
        <input
          id="register-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={fieldErrors.email ? true : undefined}
          aria-describedby={
            fieldErrors.email ? "register-email-error" : undefined
          }
          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        {fieldErrors.email?.map((msg) => (
          <p
            key={msg}
            id="register-email-error"
            className="mt-1 text-sm text-red-700"
          >
            {msg}
          </p>
        ))}
      </div>

      <div>
        <label
          htmlFor="register-password"
          className="block text-sm font-medium text-slate-700"
        >
          Passwort
        </label>
        <input
          id="register-password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={fieldErrors.password ? true : undefined}
          aria-describedby={
            fieldErrors.password ? "register-password-error" : undefined
          }
          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        {fieldErrors.password?.map((msg) => (
          <p
            key={msg}
            id="register-password-error"
            className="mt-1 text-sm text-red-700"
          >
            {msg}
          </p>
        ))}
        <p className="mt-1 text-xs text-slate-500">
          Mindestens 8 Zeichen.
        </p>
      </div>

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Konto wird erstellt …" : "Konto erstellen"}
      </button>
    </form>
  );
}
