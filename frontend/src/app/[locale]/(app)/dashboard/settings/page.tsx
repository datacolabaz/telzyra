import { AppPage } from "@/components/app/AppPage";
import { SettingsView } from "@/components/app/SettingsView";
import { ACTIVE_LOCALES, LOCALES } from "@/i18n/config";
import { localizedPath } from "@/i18n/routing";
import { buildMetadata } from "@/i18n/seo";

export const generateMetadata = () => buildMetadata("dashboard", "/dashboard/settings", { index: false });

export default function SettingsPage() {
  const languages = ACTIVE_LOCALES.map((code) => ({ code, nativeName: LOCALES[code].nativeName }));
  return <AppPage path="/dashboard/settings" section="settings" render={(p, _s, locale) => <SettingsView {...p} languages={languages} loginHref={localizedPath(locale, "/login")} pageLocale={locale} />} />;
}
