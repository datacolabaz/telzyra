import { buttonClass, Container } from "@/components/ui/primitives";
import { localizedPath } from "@/i18n/routing";
import { getLocale, getTranslations } from "@/i18n/server";

/** Shown instead of a private page when the API cannot confirm the session (outage or cold start). */
export async function SessionUnavailable({ path }: { path: string }) {
  const t = await getTranslations("app");
  return (
    <Container className="py-20">
      <div role="alert" className="mx-auto max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-[-0.02em] text-ink-950">{t("dashboard.unavailableTitle")}</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-500">{t("dashboard.unavailableBody")}</p>
        {/* Plain link: a full reload repeats the session check. */}
        <a href={localizedPath(await getLocale(), path)} className={`${buttonClass("primary")} mt-6`}>
          {t("dashboard.retry")}
        </a>
      </div>
    </Container>
  );
}
