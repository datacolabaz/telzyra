"use client";

import { formatDate, numberFormat } from "@/i18n/format";
import { useCallback, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Badge, buttonClass, Card } from "@/components/ui/primitives";
import { Loading, Note, useApp, useLoad, type AppProps } from "./shared";
import { RunsChart, type DayStat } from "./RunsChart";

interface Stats {
  daily: DayStat[];
  totals: { succeeded: number; failed: number; avgMs: number | null };
  workflows: Array<{ id: string; name: string; succeeded: number; failed: number }>;
  limits: { operationsPerMonth: number };
  usage: { operations: number };
}
type Status = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
interface Run {
  id: string;
  workflowId: string;
  workflowName: string;
  status: Status;
  source: "manual" | "test" | "webhook" | "poll" | "schedule" | "retry";
  createdAt: string;
}
interface RunDetail {
  triggerData: unknown;
  steps: Array<{ stepId: string; status: "succeeded" | "failed" | "skipped"; output?: unknown; error?: unknown; durationMs: number }>;
}
const TONE = { QUEUED: "neutral", RUNNING: "brand", SUCCEEDED: "go", FAILED: "warn" } as const;

export function ActivityView({ workflowsHref, ...app }: AppProps & { workflowsHref: string }) {
  const { t, api, errorText } = useApp(app);
  const [days, setDays] = useState(30);
  const load = useCallback(() => api.get<Stats>(`/analytics?days=${days}`), [api, days]);
  const { data, error } = useLoad(load);
  const n = numberFormat(app.dateLocale);
  const total = data ? data.totals.succeeded + data.totals.failed : 0;
  const seconds = (ms: number) => ms < 1000 ? `${Math.round(ms)} ms` : `${numberFormat(app.dateLocale, { maximumFractionDigits: 1 }).format(ms / 1000)} s`;

  return (
    <div className="space-y-6">
      <label className="flex items-center gap-2 text-sm text-ink-700">
        {t("activity.period")}
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-9 rounded-lg border border-ink-200 bg-white px-2.5 text-sm">
          {[7, 30, 90].map((d) => <option key={d} value={d}>{t("activity.days", { count: d })}</option>)}
        </select>
      </label>
      {!data ? (
        error ? <Note note={{ ok: false, text: errorText(error) }} /> : <Loading />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              [t("activity.runs"), n.format(total)],
              [t("activity.successRate"), total ? numberFormat(app.dateLocale, { style: "percent", maximumFractionDigits: 1 }).format(data.totals.succeeded / total) : "—"],
              [t("activity.avgTime"), data.totals.avgMs === null ? "—" : seconds(data.totals.avgMs)],
              [t("activity.operations"), n.format(data.usage.operations), t("activity.ofLimit", { limit: n.format(data.limits.operationsPerMonth) })],
            ].map(([label, value, sub]) => (
              <Card key={label} className="!p-4 sm:!p-5">
                <dt className="text-xs text-ink-500">{label}</dt>
                <dd className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] text-ink-950">{value}</dd>
                {sub && <dd className="mt-0.5 text-xs text-ink-500">{sub}</dd>}
              </Card>
            ))}
          </dl>
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Card testId="runs-chart">
              <RunsChart data={data.daily} dateLocale={app.dateLocale} labels={{ title: t("activity.chart"), ok: t("workflows.runs.status.SUCCEEDED"), fail: t("workflows.runs.status.FAILED") }} />
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer text-ink-500 hover:text-ink-900">{t("activity.table")}</summary>
                <div className="mt-3 max-h-64 overflow-auto">
                  <table className="w-full text-left text-sm tabular-nums">
                    <thead className="text-xs text-ink-500"><tr><th className="py-1.5 font-medium">{t("activity.day")}</th><th className="font-medium">{t("workflows.runs.status.SUCCEEDED")}</th><th className="font-medium">{t("workflows.runs.status.FAILED")}</th></tr></thead>
                    <tbody>{data.daily.map((d) => <tr key={d.day} className="border-t border-ink-100"><td className="py-1.5">{formatDate(d.day, app.dateLocale, "day", "UTC")}</td><td>{n.format(d.succeeded)}</td><td>{n.format(d.failed)}</td></tr>)}</tbody>
                  </table>
                </div>
              </details>
            </Card>
            <Card>
              <h2 className="text-sm font-semibold text-ink-950">{t("activity.top")}</h2>
              {data.workflows.length === 0 ? <p className="mt-3 text-sm text-ink-500">{t("activity.empty")}</p> : (
                <ul className="mt-2 divide-y divide-ink-100">
                  {data.workflows.map((w) => (
                    <li key={w.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <a href={`${workflowsHref}?id=${w.id}`} className="min-w-0 truncate font-medium text-ink-900 hover:underline">{w.name}</a>
                      <span className="shrink-0 tabular-nums text-ink-500">{n.format(w.succeeded + w.failed)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
      <History {...app} workflowsHref={workflowsHref} />
    </div>
  );
}

function History({ workflowsHref, ...app }: AppProps & { workflowsHref: string }) {
  const { t, api, busy, note, run, errorText } = useApp(app);
  const [failed, setFailed] = useState(false);
  const [older, setOlder] = useState<{ items: Run[]; more: boolean } | null>(null);
  const query = failed ? "status=FAILED&" : "";
  const load = useCallback(() => api.get<{ items: Run[]; more: boolean }>(`/executions?${query}`), [api, query]);
  const { data, error, reload } = useLoad(load);
  const items = [...(data?.items ?? []), ...(older?.items ?? [])];
  const more = older ? older.more : data?.more;
  return (
    <Card testId="history-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink-950">{t("activity.history")}</h2>
        <div className="flex gap-1">
          {[false, true].map((f) => (
            <button key={String(f)} type="button" aria-pressed={failed === f} className={buttonClass(failed === f ? "secondary" : "ghost")} onClick={() => { setFailed(f); setOlder(null); }}>
              {f ? t("activity.failedOnly") : t("activity.all")}
            </button>
          ))}
        </div>
      </div>
      <Note note={note} />
      {!data ? (error ? <Note note={{ ok: false, text: errorText(error) }} /> : <Loading />) : items.length === 0 ? <p className="mt-3 text-sm text-ink-500">{t("activity.empty")}</p> : (
        <ul className="mt-3 divide-y divide-ink-100">
          {items.map((r) => (
            <li key={r.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge tone={TONE[r.status]}>{t(`workflows.runs.status.${r.status}`)}</Badge>
                  <a href={`${workflowsHref}?id=${r.workflowId}`} className="min-w-0 font-medium text-ink-900 [overflow-wrap:anywhere] hover:underline">{r.workflowName}</a>
                  <span className="text-xs text-ink-500">{t(`workflows.runs.source.${r.source}`)}</span>
                </span>
                <span className="text-xs tabular-nums text-ink-500">{formatDate(r.createdAt, app.dateLocale, "dateTimeSeconds")}</span>
              </div>
              <Details {...app} id={r.id} />
              {r.status === "FAILED" && (
                <button type="button" disabled={!!busy} className={`${buttonClass("secondary")} mt-2`} onClick={() => void run(r.id, async () => { await api.send("POST", `/executions/${r.id}/retry`); setOlder(null); reload(); return t("activity.retried"); })}>
                  <RotateCcw className="size-4" aria-hidden />
                  {t("activity.retry")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {more && (
        <button type="button" disabled={!!busy} className={`${buttonClass("secondary")} mt-3`} onClick={() => void run("more", async () => {
          const next = await api.get<{ items: Run[]; more: boolean }>(`/executions?${query}before=${encodeURIComponent(items.at(-1)!.createdAt)}`);
          setOlder((o) => ({ items: [...(o?.items ?? []), ...next.items], more: next.more }));
        })}>
          {t("common.loadMore")}
        </button>
      )}
    </Card>
  );
}

/** Trigger data and the result or error of every step; loaded when opened. */
function Details({ id, ...app }: AppProps & { id: string }) {
  const { t, api, errorText } = useApp(app);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <details className="mt-1.5 text-xs" onToggle={(e) => { if (e.currentTarget.open && !detail) api.get<RunDetail>(`/executions/${id}`).then(setDetail, (err) => setError(errorText(err))); }}>
      <summary className="cursor-pointer text-ink-500 hover:text-ink-900">{t("activity.details")}</summary>
      {error && <p className="mt-2 text-warn-700">{error}</p>}
      {detail && (
        <div className="mt-2 space-y-2">
          <p className="font-medium text-ink-700">{t("workflows.runs.input")}</p>
          <pre className="max-h-40 overflow-auto rounded bg-ink-50 p-2 text-ink-800">{JSON.stringify(detail.triggerData, null, 2)}</pre>
          {detail.steps.map((s) => (
            <div key={s.stepId}>
              <p className="flex justify-between font-medium text-ink-700"><span>{s.stepId}</span><span className="text-ink-500">{s.status === "skipped" ? t("workflows.runs.skipped") : t("workflows.runs.duration", { ms: s.durationMs })}</span></p>
              {s.status !== "skipped" && <pre className={`mt-1 max-h-40 overflow-auto rounded p-2 ${s.status === "failed" ? "bg-warn-50 text-warn-700" : "bg-ink-50 text-ink-800"}`}>{JSON.stringify(s.status === "failed" ? s.error : s.output, null, 2)}</pre>}
            </div>
          ))}
        </div>
      )}
    </details>
  );
}
