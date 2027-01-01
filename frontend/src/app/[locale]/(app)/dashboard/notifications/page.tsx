import { AppPage } from "@/components/app/AppPage";
import { NotificationsView } from "@/components/app/NotificationsView";
import { localizedPath } from "@/i18n/routing";
import { buildMetadata } from "@/i18n/seo";

export const generateMetadata = () => buildMetadata("dashboard", "/dashboard/notifications", { index: false });

export default function NotificationsPage() {
  return (
    <AppPage
      path="/dashboard/notifications"
      section="notifications"
      render={(p, _s, locale) => {
        const to = (page: string) => localizedPath(locale, `/dashboard/${page}`);
        return <NotificationsView {...p} hrefs={{ workflows: to("workflows"), integrations: to("integrations"), billing: to("billing"), settings: to("settings") }} />;
      }}
    />
  );
}
