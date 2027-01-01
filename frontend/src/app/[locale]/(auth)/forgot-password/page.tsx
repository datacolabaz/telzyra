import Link from "next/link";
import { ForgotForm } from "@/components/auth/LinkForms";
import { SITE } from "@/config/site";
import { loadNamespace } from "@/i18n/messages";
import { localizedPath } from "@/i18n/routing";
import { buildMetadata } from "@/i18n/seo";
import { getLocale, getTranslations } from "@/i18n/server";

export const generateMetadata = () => buildMetadata("forgotPassword", "/forgot-password", { index: false });

export default async function ForgotPasswordPage() {
  const locale = await getLocale();
  const t = await getTranslations("auth");
  const errors = (await loadNamespace(locale, "validation")) as Record<string, string>;
  return (
    <>
      <h1 className="text-xl font-semibold tracking-[-0.02em] text-ink-950">{t("forgot.title")}</h1>
      <p className="mb-6 mt-1.5 text-sm text-ink-500">{t("forgot.description")}</p>
      <ForgotForm apiUrl={SITE.publicApiUrl} locale={locale} errors={errors} labels={{ email: t("fields.email"), submit: t("forgot.submit"), sent: t("forgot.sent") }} />
      <p className="mt-6 flex justify-center gap-6 text-sm text-ink-500">
        <Link href={localizedPath(locale, "/login")} className="hover:text-ink-950 hover:underline">{t("forgot.back")}</Link>
        <a href={`mailto:${SITE.contactEmail}`} className="hover:text-ink-950 hover:underline">{t("forgot.contact")}</a>
      </p>
    </>
  );
}
