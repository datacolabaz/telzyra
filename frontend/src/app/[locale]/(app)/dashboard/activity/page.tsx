import { AppPage } from "@/components/app/AppPage";
import { ActivityView } from "@/components/app/ActivityView";
import { localizedPath } from "@/i18n/routing";
import { buildMetadata } from "@/i18n/seo";

export const generateMetadata = () => buildMetadata("dashboard", "/dashboard/activity", { index: false });

export default function ActivityPage() {
  return <AppPage path="/dashboard/activity" section="activity" render={(p, _s, locale) => <ActivityView {...p} workflowsHref={localizedPath(locale, "/dashboard/workflows")} />} />;
}
