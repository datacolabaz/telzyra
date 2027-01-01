"use client";

import { useState, type FormEvent } from "react";
import { buttonClass } from "@/components/ui/primitives";
import { Alert, input, post } from "./LinkForms";

export interface GoogleLinkLabels {
  info: string;
  submit: string;
  cancel: string;
}

/**
 * Shown after "Continue with Google" when the email already has a password account. The accounts are
 * connected only after the password is confirmed; the API keeps the pending link in an HttpOnly cookie.
 */
export function GoogleLinkForm({
  apiUrl,
  email,
  errors,
  labels,
  dashboardHref,
  onCancel,
}: {
  apiUrl: string;
  email: string;
  errors: Record<string, string>;
  labels: GoogleLinkLabels & { email: string; password: string };
  dashboardHref: string;
  onCancel: () => void;
}) {
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    setState({ busy: true });
    const error = await post(apiUrl, "google/link", { password });
    if (error) setState({ error });
    else window.location.assign(dashboardHref);
  }
  return (
    <form method="post" noValidate className="space-y-4" onSubmit={onSubmit} data-testid="google-link-form">
      <p className="rounded-lg bg-ink-50 p-3 text-sm leading-relaxed text-ink-700">{labels.info}</p>
      {state.error && <Alert code={state.error} errors={errors} />}
      <label className="block text-sm font-medium text-ink-900">
        {labels.email}
        <input name="email" type="email" autoComplete="username" readOnly value={email} className={`${input} bg-ink-50`} />
      </label>
      <label className="block text-sm font-medium text-ink-900">
        {labels.password}
        <input name="password" type="password" autoComplete="current-password" required autoFocus className={input} />
      </label>
      <button disabled={state.busy} className={`${buttonClass("primary", "lg")} w-full`}>{labels.submit}</button>
      <button type="button" onClick={onCancel} className={`${buttonClass("ghost", "lg")} w-full`}>{labels.cancel}</button>
    </form>
  );
}
