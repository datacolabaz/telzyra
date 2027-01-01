"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { createTranslator } from "@/i18n/translator";
import type { Messages } from "@/i18n/messages";
import { ApiError, createApi } from "@/lib/api/client";

export interface AppProps {
  apiUrl: string;
  csrfToken: string;
  messages: Messages["app"];
  dateLocale: string;
}

/** Translator, API client, error texts and a "busy + message" helper shared by the private pages. */
export function useApp({ apiUrl, csrfToken, messages }: AppProps) {
  const t = useMemo(() => createTranslator(messages, "app"), [messages]);
  const api = useMemo(() => createApi(apiUrl, csrfToken), [apiUrl, csrfToken]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const errorText = useCallback(
    (err: unknown) => {
      if (!(err instanceof ApiError)) return t("errors.generic");
      const field = err.code === "validation" ? Object.values((err.body.fields ?? {}) as Record<string, { code: string }>)[0]?.code : undefined;
      const code = field ?? err.code;
      // Codes such as "plan.member_limit" are literal keys in the messages file.
      const key = code in messages.errors ? code : "generic";
      return t(`errors.${key}` as never, err.body as Record<string, string>);
    },
    [t, messages],
  );

  const run = useCallback(
    async (key: string, fn: () => Promise<string | void>) => {
      setBusy(key);
      setNote(null);
      try {
        const text = await fn();
        if (text) setNote({ ok: true, text });
      } catch (err) {
        setNote({ ok: false, text: errorText(err) });
      } finally {
        setBusy(null);
      }
    },
    [errorText],
  );
  return { t, api, busy, note, setNote, run, errorText };
}

/** Loads data once and again on `reload()`. Keeps the previous data while reloading. */
export function useLoad<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data?: T; error?: unknown }>({});
  const [n, setN] = useState(0);
  useEffect(() => {
    let active = true;
    load().then(
      (data) => active && setState({ data }),
      (error: unknown) => active && setState((s) => ({ ...s, error })),
    );
    return () => {
      active = false;
    };
  }, [load, n]);
  return { ...state, reload: useCallback(() => setN((x) => x + 1), []) };
}

export function Note({ note }: { note: { ok: boolean; text: string } | null }) {
  if (!note) return null;
  return (
    <p role={note.ok ? "status" : "alert"} className={`flex items-start gap-2 text-sm ${note.ok ? "text-go-600" : "text-warn-700"}`}>
      {note.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{note.text}</span>
    </p>
  );
}

export function Loading() {
  return <Loader2 className="size-5 animate-spin text-ink-400" aria-label="…" />;
}

export const inputClass = "mt-1.5 block h-11 w-full rounded-lg border border-ink-200 bg-white px-3 text-base text-ink-950 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 sm:h-10 sm:text-sm";

export function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-ink-900">{label}</span>
      {children}
    </label>
  );
}
