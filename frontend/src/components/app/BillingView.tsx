"use client";

import { formatDate, numberFormat } from "@/i18n/format";
import { useState } from "react";
import { Badge, buttonClass, Card } from "@/components/ui/primitives";
import { BILLING, PLANS, type PlanId } from "@/config/plans";
import { formatPrice } from "@/config/currency";
import { Loading, Note, useApp, useLoad, type AppProps } from "./shared";

interface Billing {
  enabled: boolean;
  sandbox: boolean;
  plan: PlanId;
  subscription: { status: string; interval: string | null; plan: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean } | null;
  limits: { operationsPerMonth: number; aiStepsPerMonth: number };
  usage: { operations: number; aiSteps: number };
}

export function BillingView({ isOwner, planItems, ...app }: AppProps & { isOwner: boolean; planItems: Record<PlanId, { name: string; items: string[] }> }) {
  const { t, api, busy, note, run, errorText } = useApp(app);
  const [load] = useState(() => () => api.get<Billing>("/billing"));
  const { data, error, reload } = useLoad(load);
  const [interval, setInterval] = useState<"month" | "year">("month");
  if (!data) return error ? <Note note={{ ok: false, text: errorText(error) }} /> : <Loading />;
  const sub = data.subscription && data.subscription.status !== "canceled" ? data.subscription : null;
  const date = (d: string) => formatDate(d, app.dateLocale, "long");

  const choose = (plan: PlanId) => {
    if (sub && !window.confirm(t("billing.confirmChange", { plan: planItems[plan].name }))) return;
    void run(plan, async () => {
      const r = await api.send<{ url?: string }>("POST", "/billing/checkout", { plan, interval });
      if (r.url) window.location.assign(r.url);
      else {
        setTimeout(reload, 4000);
        return t("billing.changing");
      }
    });
  };

  return (
    <div className="space-y-6">
      {!data.enabled && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-600">{t("billing.notOpen")}</p>}
      {data.enabled && data.sandbox && <p className="rounded-lg bg-warn-50 p-3 text-sm text-warn-700">{t("billing.sandbox")}</p>}
      {sub?.status === "past_due" && <p role="alert" className="rounded-lg bg-warn-50 p-3 text-sm text-warn-700">{t("billing.pastDue")}</p>}
      <div className="grid gap-6 md:grid-cols-2">
        <Card testId="current-plan">
          <h2 className="text-sm font-semibold text-ink-950">{t("billing.current")}</h2>
          <p className="mt-3 text-2xl font-semibold text-ink-950">{planItems[data.plan].name}</p>
          {sub?.currentPeriodEnd && <p className="mt-1 text-sm text-ink-500">{t(sub.cancelAtPeriodEnd ? "billing.ends" : "billing.renews", { date: date(sub.currentPeriodEnd) })}</p>}
          {sub && isOwner && (
            <button type="button" disabled={!!busy} className={`${buttonClass("secondary")} mt-4`} onClick={() => void run("portal", async () => window.location.assign((await api.send<{ url: string }>("POST", "/billing/portal")).url))}>
              {t("billing.manage")}
            </button>
          )}
        </Card>
        <Card testId="usage">
          <h2 className="text-sm font-semibold text-ink-950">{t("billing.usage")}</h2>
          <Meter label={t("billing.operations")} used={data.usage.operations} limit={data.limits.operationsPerMonth} locale={app.dateLocale} />
          {data.limits.aiStepsPerMonth > 0 && <Meter label={t("billing.aiSteps")} used={data.usage.aiSteps} limit={data.limits.aiStepsPerMonth} locale={app.dateLocale} />}
        </Card>
      </div>
      <Note note={note} />
      <div className="inline-flex rounded-xl bg-white p-1 ring-1 ring-inset ring-ink-100">
        {(["month", "year"] as const).map((i) => (
          <button key={i} type="button" aria-pressed={interval === i} onClick={() => setInterval(i)} className={buttonClass(interval === i ? "primary" : "ghost")}>
            {t(i === "month" ? "billing.monthly" : "billing.yearly")}
          </button>
        ))}
      </div>
      <ul className="grid gap-4 md:grid-cols-3">
        {PLANS.filter((p) => p.id !== "free").map((p) => {
          const isCurrent = data.plan === p.id && (!sub?.interval || sub.interval === interval);
          const price = p.monthlyPrice.USD * (interval === "year" ? BILLING.yearlyMonths : 1);
          return (
            <li key={p.id} className="flex flex-col rounded-2xl border border-ink-100 bg-white p-6">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-ink-950">{planItems[p.id].name}</h3>
                {isCurrent && <Badge tone="go">{t("billing.current")}</Badge>}
              </div>
              <p className="mt-3"><span className="text-2xl font-semibold text-ink-950">{formatPrice(price, "USD", app.dateLocale)}</span> <span className="text-sm text-ink-500">{t(interval === "month" ? "billing.perMonth" : "billing.perYear")}</span></p>
              <ul className="mt-4 flex-1 space-y-1.5 text-sm text-ink-700">{planItems[p.id].items.map((i) => <li key={i}>{i}</li>)}</ul>
              <button type="button" disabled={!data.enabled || !isOwner || isCurrent || !!busy} className={`${buttonClass(p.highlighted ? "primary" : "secondary")} mt-5`} onClick={() => choose(p.id)}>
                {t("billing.choose", { plan: planItems[p.id].name })}
              </button>
            </li>
          );
        })}
      </ul>
      {!isOwner && <p className="text-sm text-ink-500">{t("billing.ownerOnly")}</p>}
    </div>
  );
}

function Meter({ label, used, limit, locale }: { label: string; used: number; limit: number; locale: string }) {
  const n = numberFormat(locale);
  const share = Math.min(1, used / limit);
  const [fill, track] = share >= 0.8 ? ["bg-warn-700", "bg-warn-50"] : ["bg-brand-500", "bg-brand-100"];
  return (
    <div className="mt-4">
      <p className="flex justify-between gap-3 text-sm"><span className="text-ink-700">{label}</span><span className="tabular-nums text-ink-900">{n.format(used)} / {n.format(limit)}</span></p>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} className={`mt-2 h-2 overflow-hidden rounded-full ${track}`}>
        <div className={`h-full rounded-full ${fill}`} style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}
