import { VerifyEmail } from "@/components/auth/LinkForms";
import { SITE } from "@/config/site";
import { loadNamespace } from "@/i18n/messages";
import { localizedPath } from "@/i18n/routing";
import { buildMetadata } from "@/i18n/seo";
import { getLocale, getTranslations } from "@/i18n/server";

export const generateMetadata = () => buildMetadata("verifyEmail", "/verify-email", { index: false });

export default async function VerifyEmailPage() {
  const locale = await getLocale();
  const t = await getTranslations("auth");
  const errors = (await loadNamespace(locale, "validation")) as Record<string, string>;
  return (
    <>
      <h1 className="mb-6 text-xl font-semibold tracking-[-0.02em] text-ink-950">{t("verify.title")}</h1>
      <VerifyEmail apiUrl={SITE.publicApiUrl} errors={errors} continueHref={localizedPath(locale, "/dashboard")} labels={{ working: t("verify.working"), done: t("verify.done"), continue: t("verify.continue") }} />
    </>
  );
}
