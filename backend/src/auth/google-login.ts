import { createHash } from "node:crypto";
import { env, GOOGLE_LOGIN_CALLBACK_PATH } from "../config/env.js";
import type { Db } from "../db/client.js";
import { Prisma, type User, type Workspace } from "../generated/prisma/client.js";
import { HttpClient } from "../integrations/core/http.js";
import { AppError, Errors } from "../lib/errors.js";
import type { CredentialCipher } from "../security/crypto.js";
import { randomToken, safeEqual } from "../security/crypto.js";
import { AuthService, LOCALES, type Locale } from "./auth.service.js";
import { verifyPassword } from "./password.js";
import type { AuthContext } from "./session.service.js";

/**
 * "Continue with Google" sign-in (OpenID Connect, authorization code + PKCE, confidential client).
 * https://developers.google.com/identity/openid-connect/openid-connect
 *
 * Flow:
 *   GET /v1/auth/google/start?locale=az  → sets an encrypted, short-lived state cookie, 302 to Google
 *   GET /v1/auth/google/callback         → checks state against the cookie, exchanges the code
 *                                          server-side, checks the ID token, signs in.
 *
 * Account matching:
 *   1. A linked identity (provider "google", subject = Google `sub`) → that user.
 *   2. Otherwise an account with the same email → NOT linked on the email alone. The browser gets an
 *      encrypted "pending link" cookie and the login page asks for the account's password
 *      (POST /v1/auth/google/link). This also protects against pre-registered addresses.
 *   3. Otherwise a new account + workspace is created (no password, email verified).
 *
 * Signed-in users connect or disconnect Google in Settings; both need the account password.
 * Google's tokens are only used to read the ID token once and are never stored.
 */

export const GOOGLE_LOGIN_COOKIE = "tz_google_login";
export const GOOGLE_LINK_COOKIE = "tz_google_link";
export const GOOGLE_FLOW_TTL_MS = 10 * 60 * 1000;
const PROVIDER = "google";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const CLOCK_SKEW_S = 60;

export type GoogleErrorCode =
  | "unavailable"
  | "invalid_state"
  | "denied"
  | "exchange_failed"
  | "email_unverified"
  | "no_workspace"
  /** The address belongs to an account that cannot be linked with a password (none set, or other Google account). */
  | "account_conflict"
  /** This Google account already signs in to a different Telzyra account. */
  | "already_linked";

export class GoogleLoginError extends Error {
  constructor(
    readonly code: GoogleErrorCode,
    /** What the flow was started with, when known: decides the language and page that shows the error. */
    readonly flow?: GoogleFlow,
  ) {
    super(code);
  }
}

export interface GoogleFlow {
  locale: Locale;
  /** Set when a signed-in user connects Google in Settings: the session that started it. */
  connectSessionId?: string;
}
interface StateCookie extends GoogleFlow {
  state: string;
  nonce: string;
  verifier: string;
  exp: number;
}
interface PendingLink {
  userId: string;
  sub: string;
  email: string;
  exp: number;
}

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
}

type ResolvedAccount = { user: User; workspace: Workspace; created: boolean; pendingLink?: undefined } | { pendingLink: string };

export const googleLoginEnabled = () => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
export const googleLoginRedirectUri = () => env.GOOGLE_REDIRECT_URI ?? `${env.PUBLIC_API_URL.replace(/\/+$/, "")}${GOOGLE_LOGIN_CALLBACK_PATH}`;

export const toLocale = (v: unknown): Locale => (LOCALES as readonly string[]).includes(String(v)) ? (v as Locale) : "en";

/**
 * Reads the profile from an ID token. The token comes straight from Google's token endpoint over TLS, so
 * its signature needs no separate check (OpenID Connect Core 3.1.3.7, step 6); the claims always do.
 */
export function readIdToken(idToken: unknown, nonce: string, now = Date.now()): GoogleProfile & { emailVerified: boolean } {
  const c = JSON.parse(Buffer.from(String(idToken).split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  const valid =
    ISSUERS.includes(String(c.iss)) &&
    c.aud === env.GOOGLE_CLIENT_ID &&
    typeof c.exp === "number" &&
    c.exp + CLOCK_SKEW_S > now / 1000 &&
    typeof c.nonce === "string" &&
    safeEqual(c.nonce, nonce) &&
    typeof c.sub === "string" &&
    !!c.sub &&
    typeof c.email === "string" &&
    !!c.email;
  if (!valid) throw new Error("invalid id_token claims");
  const email = (c.email as string).trim().toLowerCase();
  return {
    sub: c.sub as string,
    email,
    emailVerified: c.email_verified === true || c.email_verified === "true",
    name: String(c.name || c.given_name || email.split("@")[0]).slice(0, 120),
  };
}

export class GoogleLoginService {
  private readonly auth: AuthService;
  constructor(
    private readonly db: Db,
    private readonly cipher: CredentialCipher,
    private readonly http = new HttpClient({ provider: "google-login", breakerKey: "google-oauth" }),
  ) {
    this.auth = new AuthService(db);
  }

  /** Returns the Google authorization URL and the encrypted cookie value that binds the flow to this browser. */
  start(flow: GoogleFlow): { url: string; cookie: string } {
    if (!googleLoginEnabled()) throw new GoogleLoginError("unavailable");
    const payload: StateCookie = { ...flow, state: randomToken(32), nonce: randomToken(32), verifier: randomToken(48), exp: Date.now() + GOOGLE_FLOW_TTL_MS };
    const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    u.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID!,
      redirect_uri: googleLoginRedirectUri(),
      response_type: "code",
      scope: "openid email profile",
      state: payload.state,
      nonce: payload.nonce,
      code_challenge: createHash("sha256").update(payload.verifier).digest("base64url"),
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
    return { url: u.toString(), cookie: this.cipher.encryptJson(payload, "google-login-state") };
  }

  /** Validates the callback and returns the profile Google verified. */
  async verifyCallback(query: Record<string, string>, cookie: string | undefined): Promise<{ profile: GoogleProfile; flow: GoogleFlow }> {
    if (!googleLoginEnabled()) throw new GoogleLoginError("unavailable");
    let saved: StateCookie;
    try {
      saved = this.cipher.decryptJson<StateCookie>(cookie ?? "", "google-login-state");
    } catch {
      throw new GoogleLoginError("invalid_state");
    }
    const flow: GoogleFlow = { locale: toLocale(saved.locale), connectSessionId: saved.connectSessionId };
    if (!query.state || !safeEqual(query.state, saved.state) || saved.exp < Date.now()) throw new GoogleLoginError("invalid_state", flow);
    if (query.error) throw new GoogleLoginError("denied", flow);
    if (!query.code) throw new GoogleLoginError("invalid_state", flow);

    let claims: ReturnType<typeof readIdToken>;
    try {
      const res = await this.http.request<{ id_token?: string }>({
        method: "POST",
        url: "https://oauth2.googleapis.com/token",
        form: {
          code: query.code,
          client_id: env.GOOGLE_CLIENT_ID!,
          client_secret: env.GOOGLE_CLIENT_SECRET!,
          redirect_uri: googleLoginRedirectUri(),
          grant_type: "authorization_code",
          code_verifier: saved.verifier,
        },
      });
      claims = readIdToken(res.data.id_token, saved.nonce);
    } catch {
      throw new GoogleLoginError("exchange_failed", flow);
    }
    const { emailVerified, ...profile } = claims;
    if (!emailVerified) throw new GoogleLoginError("email_unverified", flow);
    return { profile, flow };
  }

  /**
   * Finds or creates the account for a verified Google profile. An existing, unlinked account with the
   * same email is never signed in to: `pendingLink` is returned instead (cookie value for the password step).
   */
  async resolveAccount(profile: GoogleProfile, flow: GoogleFlow, retry = true): Promise<ResolvedAccount> {
    const linked = await this.db.userIdentity.findUnique({ where: { provider_subject: { provider: PROVIDER, subject: profile.sub } }, include: { user: true } });
    if (linked) {
      const workspace = await this.auth.defaultWorkspace(linked.userId);
      if (!workspace) throw new GoogleLoginError("no_workspace", flow);
      return { user: linked.user, workspace, created: false };
    }

    const existing = await this.db.user.findUnique({ where: { email: profile.email }, include: { identities: { where: { provider: PROVIDER } } } });
    if (existing) {
      if (!existing.passwordHash || existing.identities.length) throw new GoogleLoginError("account_conflict", flow);
      const pending: PendingLink = { userId: existing.id, sub: profile.sub, email: profile.email, exp: Date.now() + GOOGLE_FLOW_TTL_MS };
      return { pendingLink: this.cipher.encryptJson(pending, "google-login-link") };
    }

    try {
      const { user, workspace } = await this.auth.createAccount({
        email: profile.email,
        name: profile.name,
        locale: flow.locale,
        passwordHash: null,
        emailVerifiedAt: new Date(),
        identity: { provider: PROVIDER, subject: profile.sub },
      });
      return { user, workspace, created: true };
    } catch (err) {
      // Two first sign-ins at the same moment: the other one created the account, so look again once.
      if (retry && err instanceof AppError && err.code === "auth.email_taken") return this.resolveAccount(profile, flow, false);
      throw err;
    }
  }

  /** The link waiting for a password in this browser, or null. */
  pendingLink(cookie: string | undefined): PendingLink | null {
    try {
      const p = this.cipher.decryptJson<PendingLink>(cookie ?? "", "google-login-link");
      return p.exp > Date.now() ? p : null;
    } catch {
      return null;
    }
  }

  /** Completes a pending link: the password proves that the account belongs to the same person. */
  async confirmLink(cookie: string | undefined, password: unknown) {
    const pending = this.pendingLink(cookie);
    if (!pending) throw new AppError(400, "google_invalid_state");
    const user = await this.checkPassword(pending.userId, password);
    if (user.email !== pending.email) throw new AppError(400, "google_invalid_state");
    await this.link(user.id, pending);
    // Google verified this address and the password proved the account.
    if (!user.emailVerifiedAt) await this.db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    const workspace = await this.auth.defaultWorkspace(user.id);
    if (!workspace) throw new AppError(409, "google_no_workspace");
    return { user, workspace };
  }

  /** Settings → connect Google, step 1. The password keeps a stolen session from adding a way in. */
  async startConnect(ctx: AuthContext, password: unknown, locale: unknown) {
    if (!googleLoginEnabled()) throw new AppError(503, "google_unavailable");
    await this.checkPassword(ctx.userId, password);
    return this.start({ locale: toLocale(locale), connectSessionId: ctx.sessionId });
  }

  /** Settings → connect Google, step 2: only in the session that started it. */
  async finishConnect(ctx: AuthContext | undefined, profile: GoogleProfile, flow: GoogleFlow) {
    if (!ctx || ctx.sessionId !== flow.connectSessionId) throw new GoogleLoginError("invalid_state", flow);
    try {
      await this.link(ctx.userId, profile);
    } catch (err) {
      if (err instanceof AppError) throw new GoogleLoginError(err.code === "google_already_linked" ? "already_linked" : "account_conflict", flow);
      throw err;
    }
  }

  /**
   * Settings → disconnect Google. Needs a password, so nobody locks themselves out. Other sessions end,
   * because they may have been opened with the Google account that is being removed.
   */
  async disconnect(ctx: AuthContext, password: unknown) {
    await this.checkPassword(ctx.userId, password);
    await this.db.$transaction([
      this.db.userIdentity.deleteMany({ where: { userId: ctx.userId, provider: PROVIDER } }),
      this.db.session.updateMany({ where: { userId: ctx.userId, revokedAt: null, id: { not: ctx.sessionId } }, data: { revokedAt: new Date() } }),
    ]);
  }

  private async checkPassword(userId: string, password: unknown) {
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (!user?.passwordHash) throw new AppError(409, "account.no_password");
    if (typeof password !== "string" || !password) throw Errors.validation({ password: { code: "required" } });
    if (password.length > 200 || !(await verifyPassword(user.passwordHash, password))) throw Errors.validation({ password: { code: "auth.wrong_password" } });
    return user;
  }

  /** Idempotent. Unique indexes decide when two requests race. */
  private async link(userId: string, profile: { sub: string; email: string }) {
    try {
      await this.db.userIdentity.create({ data: { userId, provider: PROVIDER, subject: profile.sub, email: profile.email } });
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
      const owner = await this.db.userIdentity.findUnique({ where: { provider_subject: { provider: PROVIDER, subject: profile.sub } } });
      if (owner?.userId === userId) return;
      throw new AppError(409, owner ? "google_already_linked" : "google_account_conflict");
    }
  }
}
