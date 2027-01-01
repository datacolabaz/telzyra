import { AppPage } from "@/components/app/AppPage";
import { BillingView } from "@/components/app/BillingView";
import { PLANS, type PlanId } from "@/config/plans";
import { buildMetadata } from "@/i18n/seo";
import { planItems } from "@/components/marketing/planItems";
import { getTranslations } from "@/i18n/server";

export const generateMetadata = () => buildMetadata("dashboard", "/dashboard/billing", { index: false });

export default async function BillingPage() {
  const t = await getTranslations("pricing");
  const items = Object.fromEntries(await Promise.all(PLANS.map(async (p) => [p.id, { name: t(`plans.${p.id}.name`), items: await planItems(p) }] as const))) as Record<PlanId, { name: string; items: string[] }>;
  return <AppPage path="/dashboard/billing" section="billing" render={(p, s) => <BillingView {...p} isOwner={s.role === "OWNER"} planItems={items} />} />;
}
