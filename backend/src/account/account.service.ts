import type { Request } from "express";
import { z } from "zod";
import type { AuditService } from "../audit/audit.service.js";
import { LOCALES } from "../auth/locales.js";
import { parseOrThrow } from "../auth/auth.service.js";
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from "../auth/password.js";
import type { AuthContext } from "../auth/session.service.js";
import type { BillingService } from "../billing/paddle.js";
import type { Db } from "../db/client.js";
import { Prisma } from "../generated/prisma/client.js";
import type { Mailer } from "../email/mailer.js";
import { appLink, asLocale, renderEmail } from "../email/templates.js";
import type { ConnectionService } from "../integrations/connections/connection.service.js";
import { AppError, Errors } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { randomToken, sha256 } from "../security/crypto.js";

const LINK = {
  PASSWORD_RESET: { ttlMs: 3600_000, template: "reset", path: "/reset-password" },
  EMAIL_VERIFY: { ttlMs: 24 * 3600_000, template: "verify", path: "/verify-email" },
  EMAIL_CHANGE: { ttlMs: 24 * 3600_000, template: "emailChange", path: "/verify-email" },
} as const;
type Purpose = keyof typeof LINK;
/** Links per account and hour, so that nobody's mailbox can be flooded. */
const MAX_LINKS_PER_HOUR = 5;

const password = z.string().min(1, "required").min(PASSWORD_MIN, "passwordMin").max(PASSWORD_MAX);
/** Language of the page the request came from; anything else falls back to the account's language. */
const pageLocale = z.enum(LOCALES).optional().catch(undefined);
const emailSchema = z.object({ email: z.string().trim().toLowerCase().min(1, "required").max(254).email("email"), locale: pageLocale });
const resetSchema = z.object({ token: z.string().min(20).max(100), password, locale: pageLocale });
const emailChangeSchema = z.object({ email: emailSchema.shape.email, password: z.string().max(PASSWORD_MAX).default("") });
const changeSchema = z.object({ currentPassword: z.string().max(PASSWORD_MAX).default(""), password });
const profileSchema = z.object({
  name: z.string().trim().min(1, "required").min(2, "nameMin").max(120).optional(),
  locale: z.enum(LOCALES).optional(),
  emailNotifications: z.boolean().optional(),
});

/** Password recovery, e-mail confirmation, profile, sessions and account deletion. */
export class AccountService {
  /** Mail being sent in the background; tests wait for it. */
  readonly pending = new Set<Promise<unknown>>();

  constructor(
    private readonly db: Db,
    private readonly mailer: Mailer,
    private readonly audit: AuditService,
    private readonly connections: ConnectionService,
    private readonly billing: BillingService,
  ) {}

  private background(p: Promise<unknown>) {
    const tracked = p.catch((err) => logger.error({ err: err instanceof Error ? err.message : "unknown" }, "account e-mail failed")).finally(() => this.pending.delete(tracked));
    this.pending.add(tracked);
  }

  private async sendLink(user: { id: string; email: string; name: string; locale: string }, purpose: Purpose) {
    const recent = await this.db.authToken.count({ where: { userId: user.id, purpose, createdAt: { gt: new Date(Date.now() - 3600_000) } } });
    if (recent >= MAX_LINKS_PER_HOUR) return;
    const spec = LINK[purpose];
    const token = randomToken(32);
    await this.db.authToken.create({ data: { userId: user.id, purpose, tokenHash: sha256(token), email: user.email, expiresAt: new Date(Date.now() + spec.ttlMs) } });
    // The token is in the URL fragment: browsers never send it to servers, logs or the Referer header.
    await this.mailer.send({ to: user.email, ...renderEmail(spec.template, user.locale, { name: user.name }, `${appLink(asLocale(user.locale), spec.path)}#token=${token}`) });
  }

  /** Redeems a link exactly once. */
  private async redeem(token: unknown, purposes: Purpose[]) {
    const invalid = new AppError(400, "auth.link_invalid");
    if (typeof token !== "string" || token.length < 20 || token.length > 100) throw invalid;
    const row = await this.db.authToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!row || !purposes.includes(row.purpose) || (row.purpose !== "EMAIL_CHANGE" && row.email !== row.user.email)) throw invalid;
    const { count } = await this.db.authToken.updateMany({ where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (!count) throw invalid;
    return { user: row.user, purpose: row.purpose, email: row.email };
  }

  get emailEnabled() {
    return this.mailer.enabled;
  }

  /** Called after sign-up: never delays or fails the registration. */
  welcome(user: { id: string; email: string; name: string; locale: string; emailVerifiedAt: Date | null }) {
    if (this.mailer.enabled && !user.emailVerifiedAt) this.background(this.sendLink(user, "EMAIL_VERIFY"));
  }

  async resendVerification(ctx: AuthContext) {
    if (!this.mailer.enabled) throw new AppError(503, "email.unavailable");
    const user = await this.db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    if (!user.emailVerifiedAt) await this.sendLink(user, "EMAIL_VERIFY");
  }

  async verifyEmail(token: unknown, req?: Request) {
    const { user, purpose, email } = await this.redeem(token, ["EMAIL_VERIFY", "EMAIL_CHANGE"]);
    if (purpose === "EMAIL_CHANGE") return this.applyEmailChange(user, email, req);
    await this.db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: user.emailVerifiedAt ?? new Date() } });
    await this.audit.record({ action: "auth.email_verified", actorUserId: user.id }, req);
  }

  /**
   * Sends a link to the new address; the account keeps the old one until the link is opened. The answer
   * does not reveal whether the new address already has an account.
   */
  async requestEmailChange(ctx: AuthContext, input: unknown, req?: Request) {
    const { email, password: current } = parseOrThrow(emailChangeSchema, input);
    if (!this.mailer.enabled) throw new AppError(503, "email.unavailable");
    const user = await this.db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    if (!user.passwordHash) throw new AppError(409, "account.no_password");
    if (!(await verifyPassword(user.passwordHash, current))) throw Errors.validation({ password: { code: "auth.wrong_password" } });
    if (email === user.email) throw new AppError(409, "account.same_email");
    await this.audit.record({ action: "account.email_change_requested", actorUserId: user.id, workspaceId: ctx.workspaceId }, req);
    const send = async () => {
      if (!(await this.db.user.findUnique({ where: { email }, select: { id: true } }))) await this.sendLink({ ...user, email }, "EMAIL_CHANGE");
    };
    this.background(send());
  }

  private async applyEmailChange(user: { id: string; email: string; name: string; locale: string }, email: string, req?: Request) {
    const now = new Date();
    try {
      await this.db.$transaction([
        this.db.user.update({ where: { id: user.id }, data: { email, emailVerifiedAt: now } }),
        // Links sent to the old address stop working.
        this.db.authToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } }),
      ]);
    } catch (err) {
      // Someone registered the address in the meantime.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new AppError(400, "auth.link_invalid");
      throw err;
    }
    await this.audit.record({ action: "account.email_changed", actorUserId: user.id }, req);
    this.background(this.mailer.send({ to: user.email, ...renderEmail("emailChanged", user.locale, { name: user.name, email }) }));
  }

  /** The answer is the same whether or not the address has an account, and it does not wait for the e-mail. */
  async requestReset(input: unknown, req?: Request) {
    const { email, locale } = parseOrThrow(emailSchema, input);
    if (!this.mailer.enabled) throw new AppError(503, "email.unavailable");
    const send = async () => {
      const user = await this.db.user.findUnique({ where: { email } });
      if (!user) return;
      await this.sendLink({ ...user, locale: locale ?? user.locale }, "PASSWORD_RESET");
      await this.audit.record({ action: "auth.password_reset_requested", actorUserId: user.id }, req);
    };
    this.background(send());
  }

  async resetPassword(input: unknown, req?: Request) {
    const { token, password: next, locale } = parseOrThrow(resetSchema, input);
    const passwordHash = await hashPassword(next);
    const { user } = await this.redeem(token, ["PASSWORD_RESET"]);
    // Receiving the link proves that the address belongs to the user.
    await this.setPassword(user.id, passwordHash, { emailVerifiedAt: user.emailVerifiedAt ?? new Date() });
    await this.audit.record({ action: "auth.password_reset", actorUserId: user.id }, req);
    this.passwordChanged({ ...user, locale: locale ?? user.locale });
  }

  async changePassword(ctx: AuthContext, input: unknown, req?: Request) {
    const { currentPassword, password: next } = parseOrThrow(changeSchema, input);
    const user = await this.db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    // Google-only accounts set their first password through the reset e-mail instead.
    if (!user.passwordHash) throw new AppError(409, "account.no_password");
    if (!(await verifyPassword(user.passwordHash, currentPassword))) throw Errors.validation({ currentPassword: { code: "auth.wrong_password" } });
    await this.setPassword(user.id, await hashPassword(next), {}, ctx.sessionId);
    await this.audit.record({ action: "auth.password_changed", actorUserId: user.id, workspaceId: ctx.workspaceId }, req);
    this.passwordChanged(user);
  }

  /** Changes the password, logs out every other session and cancels open reset links. */
  private async setPassword(userId: string, passwordHash: string, extra: { emailVerifiedAt?: Date }, keepSessionId?: string) {
    const now = new Date();
    await this.db.$transaction([
      this.db.user.update({ where: { id: userId }, data: { passwordHash, ...extra } }),
      this.db.session.updateMany({ where: { userId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) }, data: { revokedAt: now } }),
      this.db.authToken.updateMany({ where: { userId, purpose: "PASSWORD_RESET", usedAt: null }, data: { usedAt: now } }),
    ]);
  }

  private passwordChanged(user: { email: string; name: string; locale: string }) {
    if (this.mailer.enabled) this.background(this.mailer.send({ to: user.email, ...renderEmail("passwordChanged", user.locale, { name: user.name }, appLink(asLocale(user.locale), "/forgot-password")) }));
  }

  async get(ctx: AuthContext) {
    const u = await this.db.user.findUniqueOrThrow({ where: { id: ctx.userId }, include: { identities: { select: { provider: true, email: true } } } });
    return { name: u.name, email: u.email, emailVerified: !!u.emailVerifiedAt, locale: u.locale, emailNotifications: u.emailNotifications, hasPassword: !!u.passwordHash, signInWith: u.identities.map((i) => i.provider), googleEmail: u.identities.find((i) => i.provider === "google")?.email ?? null, emailEnabled: this.mailer.enabled };
  }

  async update(ctx: AuthContext, input: unknown, req?: Request) {
    const data = parseOrThrow(profileSchema, input);
    await this.db.user.update({ where: { id: ctx.userId }, data });
    await this.audit.record({ action: "account.updated", actorUserId: ctx.userId, workspaceId: ctx.workspaceId, metadata: { fields: Object.keys(data) } }, req);
    return this.get(ctx);
  }

  async sessions(ctx: AuthContext) {
    const rows = await this.db.session.findMany({ where: { userId: ctx.userId, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" }, take: 50, select: { id: true, ip: true, userAgent: true, lastSeenAt: true, createdAt: true } });
    return rows.map((r) => ({ ...r, current: r.id === ctx.sessionId }));
  }

  /** Logs out one other device. */
  async revokeSession(ctx: AuthContext, id: string, req?: Request) {
    if (id === ctx.sessionId) throw new AppError(409, "account.current_session");
    const { count } = await this.db.session.updateMany({ where: { id, userId: ctx.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!count) throw Errors.notFound();
    await this.audit.record({ action: "auth.session_revoked", actorUserId: ctx.userId, workspaceId: ctx.workspaceId }, req);
  }

  async revokeOtherSessions(ctx: AuthContext, req?: Request) {
    await this.db.session.updateMany({ where: { userId: ctx.userId, revokedAt: null, id: { not: ctx.sessionId } }, data: { revokedAt: new Date() } });
    await this.audit.record({ action: "auth.sessions_revoked", actorUserId: ctx.userId, workspaceId: ctx.workspaceId }, req);
  }

  /**
   * Deletes the account and every workspace in which the user is alone. Refused while a workspace
   * with other members has no other owner, or while a subscription would keep charging.
   */
  async remove(ctx: AuthContext, input: { confirm?: unknown } | undefined, req?: Request) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: ctx.userId }, include: { memberships: { include: { workspace: { include: { memberships: true } } } } } });
    const confirm = String(input?.confirm ?? "");
    const ok = user.passwordHash ? await verifyPassword(user.passwordHash, confirm) : confirm.trim().toLowerCase() === user.email;
    if (!ok) throw Errors.validation({ confirm: { code: user.passwordHash ? "auth.wrong_password" : "invalid" } });

    const alone = user.memberships.filter((m) => m.workspace.memberships.length === 1);
    for (const m of user.memberships) {
      const others = m.workspace.memberships.filter((x) => x.userId !== user.id);
      if (m.role === "OWNER" && others.length && !others.some((x) => x.role === "OWNER")) throw new AppError(409, "account.only_owner");
    }
    for (const m of alone) if (await this.billing.hasLiveSubscription(m.workspaceId)) throw new AppError(409, "account.active_subscription");

    for (const m of alone) {
      // Removes webhooks and tokens at the providers before our copy disappears.
      const live = await this.db.connection.findMany({ where: { workspaceId: m.workspaceId, status: { not: "REVOKED" } }, select: { id: true } });
      for (const c of live) await this.connections.disconnect({ ...ctx, workspaceId: m.workspaceId }, c.id, req).catch(() => undefined);
    }
    await this.db.$transaction([this.db.workspace.deleteMany({ where: { id: { in: alone.map((m) => m.workspaceId) } } }), this.db.user.delete({ where: { id: user.id } })]);
    await this.audit.record({ action: "account.deleted", targetType: "user", targetId: user.id });
  }
}
