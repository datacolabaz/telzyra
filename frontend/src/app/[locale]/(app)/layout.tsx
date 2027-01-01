import Link from "next/link";
import { Logo } from "@/components/brand/Logo";
import { NotificationBell } from "@/components/app/NotificationsView";
import { SITE } from "@/config/site";
import { LanguageSwitcher } from "@/components/i18n/LanguageSwitcher";
import { Container } from "@/components/ui/primitives";
import { ACTIVE_LOCALES, LOCALES } from "@/i18n/config";
import { localizedPath } from "@/i18n/routing";
import { getLocale, getTranslations } from "@/i18n/server";

/** Authenticated app shell. Pages under it are private (noindex) and rendered per request. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const c = await getTranslations("common");
  const a = await getTranslations("app");
  const nav = [
    { href: "/dashboard", label: a("nav.dashboard") },
    { href: "/dashboard/workflows", label: a("nav.workflows") },
    { href: "/dashboard/integrations", label: a("nav.integrations") },
    { href: "/dashboard/data", label: a("nav.data") },
    { href: "/dashboard/activity", label: a("nav.activity") },
    { href: "/dashboard/billing", label: a("nav.billing") },
    { href: "/dashboard/settings", label: a("nav.settings") },
  ];
  const languages = ACTIVE_LOCALES.map((code) => ({ code, nativeName: LOCALES[code].nativeName }));
  return (
    <div className="min-h-dvh bg-ink-50/60">
      <header className="border-b border-ink-100 bg-white">
        <Container className="flex min-h-16 flex-wrap items-center justify-between gap-x-6">
          <Link href={localizedPath(locale, "/dashboard")} aria-label="Telzyra" className="flex h-16 items-center">
            <Logo />
          </Link>
          <nav aria-label="App" className="order-last -mx-2 flex w-full flex-wrap items-center gap-x-1 pb-2 lg:order-none lg:mx-0 lg:mr-auto lg:w-auto lg:pb-0">
            {nav.map((n) => (
              <Link key={n.href} href={localizedPath(locale, n.href)} className="rounded-md px-2.5 py-2 text-sm font-medium text-ink-600 hover:bg-ink-50 hover:text-ink-950">
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-1">
            <NotificationBell apiUrl={SITE.publicApiUrl} href={localizedPath(locale, "/dashboard/notifications")} label={a("nav.notifications")} />
            <LanguageSwitcher current={locale} options={languages} label={c("language.label")} />
          </div>
        </Container>
      </header>
      <main id="main">{children}</main>
    </div>
  );
}
