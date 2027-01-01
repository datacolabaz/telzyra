"use client";

import { formatDate, numberFormat } from "@/i18n/format";
import { useCallback, useState } from "react";
import { Download, Search, Trash2 } from "lucide-react";
import { buttonClass, Card } from "@/components/ui/primitives";
import { Loading, Note, useApp, useLoad, type AppProps } from "./shared";

interface Data {
  collections: Array<{ name: string; count: number }>;
  items: Array<{ id: string; collection: string; key: string; value: unknown; updatedAt: string }>;
  total: number;
  page: number;
  pages: number;
}

/** Records that workflows saved with the Data Store step. */
export function DataView(app: AppProps) {
  const { t, api, busy, note, run, errorText } = useApp(app);
  const [collection, setCollection] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const load = useCallback(() => api.get<Data>(`/data?${new URLSearchParams({ collection, search, page: String(page) })}`), [api, collection, search, page]);
  const { data, error, reload } = useLoad(load);
  if (!data) return error ? <Note note={{ ok: false, text: errorText(error) }} /> : <Loading />;
  if (data.collections.length === 0) return <Card><p className="text-sm text-ink-500">{t("data.empty")}</p></Card>;
  const n = numberFormat(app.dateLocale);
  const control = "h-10 rounded-lg border border-ink-200 bg-white px-3 text-sm outline-none focus:border-ink-400";
  return (
    <Card testId="data-card">
      <div className="flex flex-wrap items-center gap-3">
        <select aria-label={t("data.collection")} value={collection} onChange={(e) => { setCollection(e.target.value); setPage(1); }} className={`${control} max-w-full`}>
          <option value="">{t("data.all")}</option>
          {data.collections.map((c) => <option key={c.name} value={c.name}>{c.name} ({n.format(c.count)})</option>)}
        </select>
        <form className="flex min-w-0 flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(String(new FormData(e.currentTarget).get("q") ?? "").trim()); setPage(1); }}>
          <input name="q" type="search" aria-label={t("data.search")} placeholder={t("data.search")} maxLength={100} className={`${control} w-full min-w-0 max-w-xs`} />
          <button className={buttonClass("secondary")} aria-label={t("data.search")}><Search className="size-4" aria-hidden /></button>
        </form>
        <a href={`${app.apiUrl}/v1/data/export${collection ? `?collection=${encodeURIComponent(collection)}` : ""}`} className={buttonClass("secondary")}>
          <Download className="size-4" aria-hidden />
          {t("data.export")}
        </a>
      </div>
      <div className="mt-3"><Note note={error ? { ok: false, text: errorText(error) } : note} /></div>
      {data.items.length === 0 ? <p className="mt-4 text-sm text-ink-500">{t("data.noMatch")}</p> : (
        <ul className="mt-2 divide-y divide-ink-100">
          {data.items.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink-950 [overflow-wrap:anywhere]">{r.key}</p>
                <p className="mt-0.5 text-xs text-ink-500">{r.collection} · {formatDate(r.updatedAt, app.dateLocale, "dateTime")}</p>
                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-ink-50 p-2.5 text-xs text-ink-800 [overflow-wrap:anywhere]">{typeof r.value === "string" ? r.value : JSON.stringify(r.value, null, 2)}</pre>
              </div>
              <button type="button" disabled={!!busy} aria-label={`${t("data.delete")}: ${r.key}`} className={buttonClass("ghost")} onClick={() => window.confirm(t("data.confirmDelete", { key: r.key })) && void run("delete", async () => { await api.send("DELETE", `/data/${r.id}`); reload(); })}>
                <Trash2 className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {data.pages > 1 && (
        <div className="mt-4 flex items-center gap-3 text-sm text-ink-700">
          <button type="button" disabled={page <= 1} className={buttonClass("secondary")} onClick={() => setPage(page - 1)}>{t("data.previous")}</button>
          <span className="tabular-nums">{n.format(data.page)} / {n.format(data.pages)}</span>
          <button type="button" disabled={page >= data.pages} className={buttonClass("secondary")} onClick={() => setPage(page + 1)}>{t("data.next")}</button>
        </div>
      )}
    </Card>
  );
}
