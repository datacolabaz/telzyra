import Link from "next/link";
import { PaddleCheckout } from "@/components/app/PaddleCheckout";
import { localizedPath } from "@/i18n/routing";
import { buildMetadata } from "@/i18n/seo";
import { getLocale, getTranslations } from "@/i18n/server";

export const generateMetadata = () => buildMetadata("pay", "/pay", { index: false });

export default async function PayPage() {
  const locale = await getLocale();
  const t = await getTranslations("auth");
  const back = localizedPath(locale, "/dashboard/billing");
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold tracking-[-0.02em] text-ink-950">{t("pay.title")}</h1>
      <PaddleCheckout token={process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN ?? ""} sandbox={process.env.NEXT_PUBLIC_PADDLE_ENV !== "production"} returnTo={back} labels={{ opening: t("pay.opening"), failed: t("pay.failed") }} />
      <p className="mt-6 text-sm"><Link href={back} className="text-ink-500 hover:text-ink-950 hover:underline">{t("pay.back")}</Link></p>
    </>
  );
}
