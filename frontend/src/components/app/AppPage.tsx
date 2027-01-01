import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { SITE } from "@/config/site";
import { LOCALES, type Locale } from "@/i18n/config";
import { loadNamespace } from "@/i18n/messages";
import { localizedPath } from "@/i18n/routing";
import { getLocale } from "@/i18n/server";
import { Container } from "@/components/ui/primitives";
import { getCurrentSession, type CurrentSession } from "@/lib/auth/session";
import type { AppProps } from "./shared";
import { SessionUnavailable } from "./SessionUnavailable";

type Section = "settings" | "activity" | "billing" | "notifications" | "data";

async function Content({ path, section, render }: { path: string; section: Section; render: (p: AppProps, s: CurrentSession, locale: Locale) => ReactNode }) {
  const locale = await getLocale();
  const result = await getCurrentSession();
  if (result.status === "signed-out") redirect(localizedPath(locale, "/login"));
  if (result.status === "unavailable") return <SessionUnavailable path={path} />;
  const messages = await loadNamespace(locale, "app");
  const text = messages[section] as { title: string; subtitle?: string };
  return (
    <Container className="py-10 sm:py-12">
      <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink-950">{text.title}</h1>
      {text.subtitle && <p className="mt-1.5 text-sm text-ink-500">{text.subtitle}</p>}
      <div className="mt-8">
        {render({ apiUrl: SITE.publicApiUrl, csrfToken: result.session.csrfToken, messages, dateLocale: LOCALES[locale].intl }, result.session, locale)}
      </div>
    </Container>
  );
}

/** Private page: checks the session, loads the texts and renders the view. */
export function AppPage(props: Parameters<typeof Content>[0]) {
  return (
    <Suspense fallback={<Container className="py-12"><div className="h-7 w-48 animate-pulse rounded-md bg-ink-100" /></Container>}>
      <Content {...props} />
    </Suspense>
  );
}
