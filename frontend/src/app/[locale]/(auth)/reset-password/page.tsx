import { ResetForm } from "@/components/auth/LinkForms";
import { SITE } from "@/config/site";
import { loadNamespace } from "@/i18n/messages";
import { localizedPath } from "@/i18n/routing";
import { buildMetadata } from "@/i18n/seo";
import { getLocale, getTranslations } from "@/i18n/server";

export const generateMetadata = () => buildMetadata("resetPassword", "/reset-password", { index: false });

export default async function ResetPasswordPage() {
  const locale = await getLocale();
  const t = await getTranslations("auth");
  const errors = (await loadNamespace(locale, "validation")) as Record<string, string>;
  return (
    <>
      <h1 className="text-xl font-semibold tracking-[-0.02em] text-ink-950">{t("reset.title")}</h1>
      <p className="mb-6 mt-1.5 text-sm text-ink-500">{t("reset.description")}</p>
      <ResetForm
        apiUrl={SITE.publicApiUrl}
        locale={locale}
        errors={errors}
        loginHref={localizedPath(locale, "/login")}
        forgotHref={localizedPath(locale, "/forgot-password")}
        labels={{ password: t("fields.password"), hint: t("fields.passwordHint"), submit: t("reset.submit"), done: t("reset.done"), login: t("login.submit"), again: t("reset.again") }}
      />
    </>
  );
}
