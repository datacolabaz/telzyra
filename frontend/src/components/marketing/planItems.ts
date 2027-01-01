import type { Plan } from "@/config/plans";
import { getFormatters, getTranslations } from "@/i18n/server";

/** What a plan includes, as localized lines. Used on the pricing page and in the app. */
export async function planItems(p: Plan): Promise<string[]> {
  const t = await getTranslations("pricing");
  const fmt = await getFormatters();
  const l = p.limits;
  return [
    t("limits.operations", { count: fmt.number(l.operationsPerMonth) }),
    l.activeWorkflows === null ? t("limits.workflowsUnlimited") : t("limits.workflows", { count: fmt.number(l.activeWorkflows) }),
    t("limits.schedule", { count: l.minScheduleMinutes }),
    t("limits.history", { count: l.historyDays }),
    l.members === 1 ? t("limits.member") : t("limits.members", { count: l.members }),
    ...p.features.map((f) => (f === "aiSteps" ? t("limits.aiSteps", { count: fmt.number(l.aiStepsPerMonth) }) : t(`features.${f}`))),
  ];
}
