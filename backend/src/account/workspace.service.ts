import type { Request } from "express";
import { z } from "zod";
import type { AuditService } from "../audit/audit.service.js";
import { parseOrThrow } from "../auth/auth.service.js";
import type { AuthContext } from "../auth/session.service.js";
import type { PlanService } from "../billing/plan.service.js";
import type { Db } from "../db/client.js";
import type { Mailer } from "../email/mailer.js";
import { appLink, asLocale, renderEmail } from "../email/templates.js";
import { AppError, Errors } from "../lib/errors.js";
import type { NotificationService } from "../notifications/notification.service.js";

const INVITE_DAYS = 7;
const nameSchema = z.object({ name: z.string().trim().min(1, "required").min(2, "nameMin").max(120) });
const inviteSchema = z.object({ email: z.string().trim().toLowerCase().min(1, "required").max(254).email("email"), role: z.enum(["ADMIN", "MEMBER"]).default("MEMBER") });
const roleSchema = z.object({ role: z.enum(["OWNER", "ADMIN", "MEMBER"]) });

/** Workspace name, team members and invitations. */
export class WorkspaceService {
  constructor(
    private readonly db: Db,
    private readonly mailer: Mailer,
    private readonly audit: AuditService,
    private readonly plans: PlanService,
    private readonly notifications: NotificationService,
  ) {}

  async get(ctx: AuthContext) {
    const [w, plan, mine] = await Promise.all([
      this.db.workspace.findUniqueOrThrow({
        where: { id: ctx.workspaceId },
        include: { memberships: { orderBy: { createdAt: "asc" }, include: { user: { select: { id: true, name: true, email: true } } } }, invitations: { where: { expiresAt: { gt: new Date() } }, orderBy: { createdAt: "asc" } } },
      }),
      this.plans.plan(ctx.workspaceId),
      this.db.membership.findMany({ where: { userId: ctx.userId }, orderBy: { createdAt: "asc" }, select: { role: true, workspace: { select: { id: true, name: true } } } }),
    ]);
    return {
      id: w.id,
      name: w.name,
      role: ctx.role,
      memberLimit: plan.limits.members,
      members: w.memberships.map((m) => ({ id: m.id, name: m.user.name, email: m.user.email, role: m.role, you: m.userId === ctx.userId })),
      invitations: ctx.role === "MEMBER" ? [] : w.invitations.map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt })),
      workspaces: mine.map((m) => ({ ...m.workspace, role: m.role, current: m.workspace.id === ctx.workspaceId })),
    };
  }

  async rename(ctx: AuthContext, input: unknown, req?: Request) {
    const { name } = parseOrThrow(nameSchema, input);
    await this.db.workspace.update({ where: { id: ctx.workspaceId }, data: { name } });
    await this.audit.record({ action: "workspace.updated", workspaceId: ctx.workspaceId, actorUserId: ctx.userId }, req);
  }

  async switchTo(ctx: AuthContext, workspaceId: unknown) {
    const m = typeof workspaceId === "string" && /^[0-9a-f-]{36}$/i.test(workspaceId) ? await this.db.membership.findUnique({ where: { userId_workspaceId: { userId: ctx.userId, workspaceId } } }) : null;
    if (!m) throw Errors.notFound();
    await this.db.session.update({ where: { id: ctx.sessionId }, data: { workspaceId: m.workspaceId } });
  }

  async invite(ctx: AuthContext, input: unknown, req?: Request) {
    const { email, role } = parseOrThrow(inviteSchema, input);
    if (!this.mailer.enabled) throw new AppError(503, "email.unavailable");
    const [ws, inviter, plan] = await Promise.all([
      this.db.workspace.findUniqueOrThrow({ where: { id: ctx.workspaceId }, include: { memberships: { select: { user: { select: { email: true } } } }, invitations: { where: { expiresAt: { gt: new Date() }, email: { not: email } }, select: { id: true } } } }),
      this.db.user.findUniqueOrThrow({ where: { id: ctx.userId } }),
      this.plans.plan(ctx.workspaceId),
    ]);
    // Invitations are e-mails to strangers: only from confirmed accounts.
    if (!inviter.emailVerifiedAt) throw new AppError(403, "account.email_not_verified");
    if (ws.memberships.some((m) => m.user.email === email)) throw new AppError(409, "member.already");
    if (ws.memberships.length + ws.invitations.length >= plan.limits.members) throw new AppError(402, "plan.member_limit", { limit: plan.limits.members });
    const data = { role, invitedById: ctx.userId, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) };
    const invite = await this.db.invitation.upsert({ where: { workspaceId_email: { workspaceId: ctx.workspaceId, email } }, create: { workspaceId: ctx.workspaceId, email, ...data }, update: data });
    const locale = asLocale(inviter.locale);
    await this.mailer.send({ to: email, ...renderEmail("invite", locale, { inviter: inviter.name, workspace: ws.name }, appLink(locale, "/dashboard/settings")) });
    await this.audit.record({ action: "member.invited", workspaceId: ctx.workspaceId, actorUserId: ctx.userId, targetType: "invitation", targetId: invite.id, metadata: { role } }, req);
  }

  async cancelInvite(ctx: AuthContext, id: string) {
    await this.db.invitation.deleteMany({ where: { id, workspaceId: ctx.workspaceId } });
  }

  /** Invitations for the signed-in user. Shown only once the address is confirmed, so nobody can claim another person's. */
  async myInvitations(ctx: AuthContext) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    if (!user.emailVerifiedAt) return [];
    const rows = await this.db.invitation.findMany({ where: { email: user.email, expiresAt: { gt: new Date() } }, include: { workspace: { select: { name: true } } } });
    return rows.map((r) => ({ id: r.id, workspace: r.workspace.name, role: r.role }));
  }

  async accept(ctx: AuthContext, id: string, req?: Request) {
    const mine = (await this.myInvitations(ctx)).find((i) => i.id === id);
    if (!mine) throw Errors.notFound();
    const user = await this.db.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    const workspaceId = await this.db.$transaction(async (tx) => {
      const inv = await tx.invitation.delete({ where: { id } });
      // Lock the workspace so two acceptances cannot both take the last seat.
      await tx.$queryRaw`SELECT id FROM workspaces WHERE id = ${inv.workspaceId}::uuid FOR UPDATE`;
      const limit = (await this.plans.plan(inv.workspaceId)).limits.members;
      if ((await tx.membership.count({ where: { workspaceId: inv.workspaceId } })) >= limit) throw new AppError(402, "plan.member_limit", { limit });
      await tx.membership.upsert({ where: { userId_workspaceId: { userId: ctx.userId, workspaceId: inv.workspaceId } }, create: { userId: ctx.userId, workspaceId: inv.workspaceId, role: inv.role }, update: {} });
      await tx.session.update({ where: { id: ctx.sessionId }, data: { workspaceId: inv.workspaceId } });
      return inv.workspaceId;
    });
    await this.audit.record({ action: "member.joined", workspaceId, actorUserId: ctx.userId }, req);
    await this.notifications.notify(workspaceId, "member.joined", { name: user.name });
  }

  private async ownersLeft(workspaceId: string, exceptId: string) {
    return this.db.membership.count({ where: { workspaceId, role: "OWNER", id: { not: exceptId } } });
  }

  /** Owners manage everyone; admins manage members. The last owner can neither leave nor be demoted. */
  private async target(ctx: AuthContext, id: string) {
    const m = await this.db.membership.findFirst({ where: { id, workspaceId: ctx.workspaceId } });
    if (!m) throw Errors.notFound();
    return m;
  }

  async setRole(ctx: AuthContext, id: string, input: unknown, req?: Request) {
    const { role } = parseOrThrow(roleSchema, input);
    const m = await this.target(ctx, id);
    if (ctx.role !== "OWNER") throw Errors.forbidden();
    if (m.role === "OWNER" && role !== "OWNER" && !(await this.ownersLeft(ctx.workspaceId, id))) throw new AppError(409, "member.last_owner");
    await this.db.membership.update({ where: { id }, data: { role } });
    await this.audit.record({ action: "member.role_changed", workspaceId: ctx.workspaceId, actorUserId: ctx.userId, targetType: "membership", targetId: id, metadata: { role } }, req);
  }

  async removeMember(ctx: AuthContext, id: string, req?: Request) {
    const m = await this.target(ctx, id);
    const self = m.userId === ctx.userId;
    if (!self && !(ctx.role === "OWNER" || (ctx.role === "ADMIN" && m.role === "MEMBER"))) throw Errors.forbidden();
    if (m.role === "OWNER" && !(await this.ownersLeft(ctx.workspaceId, id))) throw new AppError(409, "member.last_owner");
    await this.db.membership.delete({ where: { id } });
    // Sessions that point at this workspace move to another one of the user's workspaces, if any.
    const other = await this.db.membership.findFirst({ where: { userId: m.userId }, orderBy: { createdAt: "asc" } });
    await this.db.session.updateMany({ where: { userId: m.userId, workspaceId: ctx.workspaceId }, data: other ? { workspaceId: other.workspaceId } : { revokedAt: new Date() } });
    await this.audit.record({ action: "member.removed", workspaceId: ctx.workspaceId, actorUserId: ctx.userId, targetType: "user", targetId: m.userId }, req);
  }
}
