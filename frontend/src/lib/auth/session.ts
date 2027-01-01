import { cookies } from "next/headers";
import { SITE } from "@/config/site";

export const SESSION_COOKIE = "tz_session";

export interface CurrentSession {
  user: { id: string; email: string; name: string; locale: string; emailVerified: boolean };
  workspace: { id: string; name: string; slug: string };
  role: "OWNER" | "ADMIN" | "MEMBER";
  csrfToken: string;
}

export type SessionResult =
  | { status: "signed-in"; session: CurrentSession }
  | { status: "signed-out" }
  | { status: "unavailable" };

/** Longer than an API cold start (up to about 4 s). */
const TIMEOUT_MS = 10_000;

/**
 * Server-side session lookup: forwards the visitor's session cookie to the Platform API.
 * An unreachable API is reported separately from "signed out", so a visitor with a valid session is
 * never sent to the login page because of an outage or a cold start.
 * Request-time data: call it inside a <Suspense> boundary.
 */
export async function getCurrentSession(): Promise<SessionResult> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return { status: "signed-out" };
  if (!SITE.apiUrl) return { status: "unavailable" };
  try {
    const res = await fetch(`${SITE.apiUrl}/v1/auth/me`, {
      headers: { Cookie: `${SESSION_COOKIE}=${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 401) return { status: "signed-out" };
    if (!res.ok) return { status: "unavailable" };
    return { status: "signed-in", session: (await res.json()) as CurrentSession };
  } catch {
    return { status: "unavailable" };
  }
}
