"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/primitives";
import { interpolate } from "@/i18n/translator";

interface Common {
  apiUrl: string;
  /** Language of the page, so that the e-mails match it. */
  locale?: string;
  /** validation.json for the current locale, keyed by error code. */
  errors: Record<string, string>;
}

export async function post(apiUrl: string, path: string, body: unknown): Promise<string | null> {
  try {
    const res = await fetch(`${apiUrl}/v1/auth/${path}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const p = (await res.json().catch(() => ({}))) as { code?: string; fields?: Record<string, { code: string }> };
    return (p.code === "validation" && Object.values(p.fields ?? {})[0]?.code) || p.code || "unknown";
  } catch {
    return "service.unavailable";
  }
}

/** One-time token from the link's fragment (#token=…): fragments never reach servers or logs. */
function takeToken() {
  const token = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
  if (token) window.history.replaceState(null, "", window.location.pathname);
  return token;
}

export function Alert({ code, errors }: { code: string; errors: Record<string, string> }) {
  return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{interpolate(errors[code] ?? errors.unknown!, { min: 8 })}</p>;
}

export const input = "mt-1.5 block h-11 w-full rounded-lg border border-ink-200 bg-white px-3 text-base text-ink-950 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 sm:h-10 sm:text-sm";

export function ForgotForm({ apiUrl, locale, errors, labels }: Common & { labels: { email: string; submit: string; sent: string } }) {
  const [state, setState] = useState<{ busy?: boolean; sent?: boolean; error?: string }>({});
  if (state.sent) return <p role="status" className="rounded-lg bg-go-50 p-3 text-sm leading-relaxed text-ink-900">{labels.sent}</p>;
  return (
    <form method="post" noValidate className="space-y-4" onSubmit={async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const email = String(new FormData(e.currentTarget).get("email") ?? "");
      setState({ busy: true });
      const error = await post(apiUrl, "forgot-password", { email, locale });
      setState(error ? { error } : { sent: true });
    }}>
      {state.error && <Alert code={state.error} errors={errors} />}
      <label className="block text-sm font-medium text-ink-900">{labels.email}<input name="email" type="email" autoComplete="email" required className={input} /></label>
      <button disabled={state.busy} className={`${buttonClass("primary", "lg")} w-full`}>{labels.submit}</button>
    </form>
  );
}

export function ResetForm({ apiUrl, locale, errors, loginHref, forgotHref, labels }: Common & { loginHref: string; forgotHref: string; labels: { password: string; hint: string; submit: string; done: string; login: string; again: string } }) {
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<{ busy?: boolean; done?: boolean; error?: string }>({});
  useEffect(() => {
    const timer = setTimeout(() => setToken((t) => t ?? takeToken()), 0);
    return () => clearTimeout(timer);
  }, []);
  if (state.done) {
    return (
      <div className="space-y-4">
        <p role="status" className="rounded-lg bg-go-50 p-3 text-sm text-ink-900">{labels.done}</p>
        <Link href={loginHref} className={`${buttonClass("primary", "lg")} w-full`}>{labels.login}</Link>
      </div>
    );
  }
  const dead = token === "" || state.error === "auth.link_invalid";
  if (dead) {
    return (
      <div className="space-y-4">
        <Alert code="auth.link_invalid" errors={errors} />
        <Link href={forgotHref} className={`${buttonClass("primary", "lg")} w-full`}>{labels.again}</Link>
      </div>
    );
  }
  return (
    <form method="post" noValidate className="space-y-4" onSubmit={async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const password = String(new FormData(e.currentTarget).get("password") ?? "");
      setState({ busy: true });
      const error = await post(apiUrl, "reset-password", { token, password, locale });
      setState(error ? { error } : { done: true });
    }}>
      {state.error && <Alert code={state.error} errors={errors} />}
      <label className="block text-sm font-medium text-ink-900">{labels.password}<input name="password" type="password" autoComplete="new-password" required className={input} /></label>
      <p className="text-xs text-ink-500">{labels.hint}</p>
      <button disabled={state.busy || token === null} className={`${buttonClass("primary", "lg")} w-full`}>{labels.submit}</button>
    </form>
  );
}

export function VerifyEmail({ apiUrl, errors, continueHref, labels }: Common & { continueHref: string; labels: { working: string; done: string; continue: string } }) {
  const [result, setResult] = useState<{ error: string | null } | null>(null);
  useEffect(() => {
    // The timer keeps the single-use token from being sent twice when React re-runs effects in development.
    const timer = setTimeout(() => {
      const token = takeToken();
      if (!token) setResult({ error: "auth.link_invalid" });
      else void post(apiUrl, "verify-email", { token }).then((error) => setResult({ error }));
    }, 0);
    return () => clearTimeout(timer);
  }, [apiUrl]);
  if (!result) return <p role="status" className="text-sm text-ink-500">{labels.working}</p>;
  return (
    <div className="space-y-4">
      {result.error ? <Alert code={result.error} errors={errors} /> : <p role="status" className="rounded-lg bg-go-50 p-3 text-sm text-ink-900">{labels.done}</p>}
      <Link href={continueHref} className={`${buttonClass("primary", "lg")} w-full`}>{labels.continue}</Link>
    </div>
  );
}
