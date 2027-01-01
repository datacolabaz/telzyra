import { redirect } from "next/navigation";
import { localizedPath } from "@/i18n/routing";
import { getLocale } from "@/i18n/server";
import { getCurrentSession } from "@/lib/auth/session";

/**
 * Sends visitors who already have a valid session from login/register to the dashboard.
 * Streams inside <Suspense>, so the form is shown immediately; visitors without a session
 * cookie cause no API request. The session is checked with the API (not just the cookie),
 * otherwise a stale cookie would loop between /login and /dashboard.
 */
export async function RedirectIfSignedIn() {
  const result = await getCurrentSession();
  if (result.status === "signed-in") redirect(localizedPath(await getLocale(), "/dashboard"));
  return null;
}
