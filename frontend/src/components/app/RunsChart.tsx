"use client";

import { formatDate, numberFormat } from "@/i18n/format";
import { useState } from "react";

export interface DayStat {
  day: string;
  succeeded: number;
  failed: number;
}

const OK = "#5146e5";
const FAIL = "#b45309";
const H = 160;

/** Round axis maximum with at most four integer steps. */
function axis(max: number) {
  const raw = Math.max(1, Math.ceil(max / 4));
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const top = Math.max(step, Math.ceil(max / step) * step);
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

/** Runs per day as stacked columns (succeeded below, failed on top), with tooltip and keyboard access. */
export function RunsChart({ data, labels, dateLocale }: { data: DayStat[]; labels: { title: string; ok: string; fail: string }; dateLocale: string }) {
  const [active, setActive] = useState<number | null>(null);
  const ticks = axis(Math.max(0, ...data.map((d) => d.succeeded + d.failed)));
  const top = ticks.at(-1)!;
  const num = numberFormat(dateLocale, { notation: top >= 10_000 ? "compact" : "standard" });
  const short = (d: string) => formatDate(d, dateLocale, "day", "UTC");
  const px = (v: number) => (v / top) * H;
  const every = Math.ceil(data.length / 4);
  const cur = active === null ? null : data[active]!;
  return (
    <figure>
      <figcaption className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-semibold text-ink-950">{labels.title}</span>
        <span className="flex gap-4 text-xs text-ink-700">
          {[[OK, labels.ok], [FAIL, labels.fail]].map(([c, l]) => (
            <span key={l} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: c }} aria-hidden />{l}</span>
          ))}
        </span>
      </figcaption>
      <div className="mt-5 flex gap-2">
        <div className="relative w-8 shrink-0 text-right text-[11px] tabular-nums text-ink-500" style={{ height: H }} aria-hidden>
          {ticks.map((v) => <span key={v} className="absolute right-0 translate-y-1/2" style={{ bottom: px(v) }}>{num.format(v)}</span>)}
        </div>
        <div className="relative min-w-0 flex-1" onPointerLeave={() => setActive(null)}>
          <div className="absolute inset-x-0 top-0" style={{ height: H }} aria-hidden>
            {ticks.map((v) => <span key={v} className="absolute inset-x-0 border-t border-ink-100" style={{ bottom: px(v) }} />)}
          </div>
          <div className="relative flex" style={{ height: H }}>
            {data.map((d, i) => {
              const ok = px(d.succeeded);
              const fail = px(d.failed);
              return (
                <button
                  key={d.day}
                  type="button"
                  aria-label={`${short(d.day)}: ${labels.ok} ${d.succeeded}, ${labels.fail} ${d.failed}`}
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className={`flex h-full min-w-0 flex-1 cursor-default flex-col items-center justify-end px-px outline-offset-0 ${active === i ? "bg-ink-50" : ""}`}
                >
                  {d.failed > 0 && <span className="w-full max-w-6 rounded-t" style={{ height: Math.max(3, fail - (d.succeeded ? 2 : 0)), background: FAIL, marginBottom: d.succeeded ? 2 : 0 }} />}
                  {d.succeeded > 0 && <span className={`w-full max-w-6 ${d.failed ? "" : "rounded-t"}`} style={{ height: Math.max(3, ok), background: OK }} />}
                </button>
              );
            })}
          </div>
          {cur && (
            <div
              className="pointer-events-none absolute top-0 z-10 min-w-28 rounded-lg border border-ink-100 bg-white p-2.5 text-xs shadow-[var(--shadow-float)]"
              style={active! < data.length / 2 ? { left: `calc(${((active! + 1) / data.length) * 100}% + 4px)` } : { right: `calc(${(1 - active! / data.length) * 100}% + 4px)` }}
            >
              <p className="text-ink-500">{short(cur.day)}</p>
              {([[OK, labels.ok, cur.succeeded], [FAIL, labels.fail, cur.failed]] as const).map(([c, l, v]) => (
                <p key={l} className="mt-1 flex items-center gap-1.5 whitespace-nowrap"><span className="h-0.5 w-3" style={{ background: c }} /><strong className="text-ink-950">{num.format(v)}</strong><span className="text-ink-500">{l}</span></p>
              ))}
            </div>
          )}
          <div className="relative mt-1.5 flex h-4 text-[11px] text-ink-500" aria-hidden>
            {data.map((d, i) => <span key={d.day} className="relative min-w-0 flex-1">{(data.length - 1 - i) % every === 0 && i > 0 && <span className={`absolute whitespace-nowrap ${i === data.length - 1 ? "right-0" : "left-1/2 -translate-x-1/2"}`}>{short(d.day)}</span>}</span>)}
          </div>
        </div>
      </div>
    </figure>
  );
}
