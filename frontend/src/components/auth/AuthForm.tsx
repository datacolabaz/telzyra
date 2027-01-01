"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, Eye, EyeOff } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { GoogleLinkForm, type GoogleLinkLabels } from "./GoogleLinkForm";
import { googleButtonClass, GoogleMark } from "./GoogleButton";
import { interpolate } from "@/i18n/translator";
import { localizedPath } from "@/i18n/routing";
import type { Locale } from "@/i18n/config";

export interface AuthFormLabels {
  submit: string;
  submitting: string;
  name: string;
  email: string;
  password: string;
  passwordHint: string;
  showPassword: string;
  hidePassword: string;
  google: string;
  or: string;
}

type Field = "name" | "email" | "password";
interface FieldError {
  code: string;
  params?: Record<string, number>;
}

/** Same rules as registerSchema/loginSchema in the API, which stays the authority. */
const PASSWORD_MIN = 8;
const NAME_MIN = 2;

function validate(mode: "login" | "register", data: Record<string, string>) {
  const errors: Partial<Record<Field, FieldError>> = {};
  const name = (data.name ?? "").trim();
  const email = (data.email ?? "").trim();
  const password = data.password ?? "";
  if (mode === "register") {
    if (!name) errors.name = { code: "required" };
    else if (name.length < NAME_MIN) errors.name = { code: "nameMin", params: { min: NAME_MIN } };
  }
  if (!email) errors.email = { code: "required" };
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = { code: "email" };
  if (!password) errors.password = { code: "required" };
  else if (mode === "register" && password.length < PASSWORD_MIN) errors.password = { code: "passwordMin", params: { min: PASSWORD_MIN } };
  return errors;
}

/**
 * Sends credentials straight from the browser to the Platform API (credentials: "include").
 * The API sets the HttpOnly session cookie for the shared domain, sees the real client IP
 * for rate limiting and audit, and checks the Origin header against CSRF.
 * Error codes from the API are shown in the page language via validation.json.
 */
export function AuthForm({
  mode,
  locale,
  apiUrl,
  labels,
  linkLabels,
  errors,
}: {
  mode: "login" | "register";
  locale: Locale;
  apiUrl: string;
  labels: AuthFormLabels;
  /** Login page only: texts of the step that links Google to an existing account. */
  linkLabels?: GoogleLinkLabels;
  /** validation.json for the current locale, keyed by error code. */
  errors: Record<string, string>;
}) {
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, FieldError>>>({});
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [google, setGoogle] = useState(!!apiUrl);
  const [linkEmail, setLinkEmail] = useState<string>();

  // The Google button is hidden when the API has no Google client or cannot be reached. Google round
  // trips come back as ?error=google_<code>, or as ?google=link when the email already has an account.
  useEffect(() => {
    let active = true;
    (async () => {
      const params = new URLSearchParams(window.location.search);
      const err = params.get("error");
      if (err && /^google_[a-z_]{1,40}$/.test(err)) setFormError(err);
      if (!apiUrl) return;
      try {
        if (params.get("google") === "link") {
          const pending = await fetch(`${apiUrl}/v1/auth/google/link`, { credentials: "include" });
          if (active && pending.ok) setLinkEmail(((await pending.json()) as { email: string }).email);
          else if (active) setFormError("google_invalid_state");
        }
        const res = await fetch(`${apiUrl}/v1/auth/providers`, { credentials: "include" });
        const p = (res.ok ? await res.json() : {}) as { google?: boolean };
        if (active) setGoogle(!!p.google);
      } catch {
        if (active) setGoogle(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [apiUrl]);

  const message = (e?: FieldError | string) => {
    if (!e) return undefined;
    const err = typeof e === "string" ? { code: e } : e;
    return interpolate(errors[err.code] ?? errors.unknown ?? err.code, err.params);
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFormError(undefined);
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const invalid = validate(mode, data);
    setFieldErrors(invalid);
    const first = (["name", "email", "password"] as const).find((f) => invalid[f]);
    if (first) {
      form.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setPending(true);

    const body = mode === "register" ? { name: data.name, email: data.email, password: data.password, locale } : { email: data.email, password: data.password };

    try {
      if (!apiUrl) throw new Error("API not configured");
      const res = await fetch(`${apiUrl}/v1/auth/${mode}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        window.location.assign(localizedPath(locale, "/dashboard"));
        return;
      }
      const payload = (await res.json().catch(() => ({}))) as { code?: string; fields?: Partial<Record<Field, FieldError>> };
      if (payload.code === "validation" && payload.fields) setFieldErrors(payload.fields);
      else setFormError(payload.code === "rate_limited" ? "rate_limited" : (payload.code ?? "unknown"));
    } catch {
      setFormError("service.unavailable");
    }
    setPending(false);
  }

  const field = (name: Field, type: string, autoComplete: string, hint?: string) => {
    const error = message(fieldErrors[name]);
    const describedBy = [hint && `${name}-hint`, error && `${name}-error`].filter(Boolean).join(" ") || undefined;
    return (
      <div>
        <label htmlFor={name} className="block text-sm font-medium text-ink-900">
          {labels[name]}
        </label>
        <div className="relative mt-1.5">
          <input
            id={name}
            name={name}
            type={type === "password" && passwordVisible ? "text" : type}
            autoComplete={autoComplete}
            required
            aria-invalid={!!error}
            aria-describedby={describedBy}
            className={`block h-11 w-full rounded-lg border bg-white px-3 text-base sm:h-10 sm:text-sm text-ink-950 outline-none transition-colors placeholder:text-ink-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 ${
              error ? "border-red-400" : "border-ink-200"
            } ${type === "password" ? "pr-11" : ""}`}
          />
          {type === "password" && (
            <button
              type="button"
              onClick={() => setPasswordVisible((v) => !v)}
              aria-label={passwordVisible ? labels.hidePassword : labels.showPassword}
              aria-controls={name}
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-ink-400 hover:text-ink-900"
            >
              {passwordVisible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            </button>
          )}
        </div>
        {hint && !error && (
          <p id={`${name}-hint`} className="mt-1.5 text-xs text-ink-400">{hint}</p>
        )}
        {error && (
          <p id={`${name}-error`} className="mt-1.5 text-xs text-red-600">{error}</p>
        )}
      </div>
    );
  };

  if (linkEmail && linkLabels) {
    return <GoogleLinkForm apiUrl={apiUrl} email={linkEmail} errors={errors} labels={{ ...linkLabels, email: labels.email, password: labels.password }} dashboardHref={localizedPath(locale, "/dashboard")} onCancel={() => setLinkEmail(undefined)} />;
  }

  // method="post": if the form is submitted before hydration, the password must never end up in the URL.
  return (
    <form method="post" onSubmit={onSubmit} noValidate className="space-y-4">
      {formError && (
        <p role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {message(formError)}
        </p>
      )}

      {google && (
        <>
          <a
            href={`${apiUrl}/v1/auth/google/start?locale=${encodeURIComponent(locale)}`}
            className={`${googleButtonClass} w-full`}
          >
            <GoogleMark />
            {labels.google}
          </a>
          <div className="flex items-center gap-3 text-xs uppercase tracking-wide text-ink-400" aria-hidden>
            <span className="h-px flex-1 bg-ink-200" />
            {labels.or}
            <span className="h-px flex-1 bg-ink-200" />
          </div>
        </>
      )}

      {mode === "register" && field("name", "text", "name")}
      {field("email", "email", "email")}
      {field("password", "password", mode === "register" ? "new-password" : "current-password", mode === "register" ? labels.passwordHint : undefined)}

      <button type="submit" disabled={pending} className={`${buttonClass("primary", "lg")} w-full`}>
        {pending ? labels.submitting : labels.submit}
      </button>
    </form>
  );
}
