import { AppPage } from "@/components/app/AppPage";
import { DataView } from "@/components/app/DataView";
import { buildMetadata } from "@/i18n/seo";

export const generateMetadata = () => buildMetadata("dashboard", "/dashboard/data", { index: false });

export default function DataPage() {
  return <AppPage path="/dashboard/data" section="data" render={(p) => <DataView {...p} />} />;
}
