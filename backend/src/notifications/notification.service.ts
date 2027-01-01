import type { Db } from "../db/client.js";
import { asLocale, appLink, renderEmail, type TemplateId } from "../email/templates.js";
import type { Mailer } from "../email/mailer.js";
import { Prisma } from "../generated/prisma/client.js";
import { logger } from "../lib/logger.js";

export type NotificationType = "workflow.failed" | "trigger.failed" | "usage.warning" | "usage.limit" | "connection.expired" | "billing.past_due" | "billing.updated" | "member.joined";

const DAY = 86_400_000;

/** In-app notifications for a workspace's owners and admins, with optional e-mail copies. */
export class NotificationService {
  constructor(
    private readonly db: Db,
    private readonly mailer: Mailer,
  ) {}

  /**
   * Notifies every owner and admin. `once` limits repeats: no new notification while one of the same
   * type with the same `once.key` value in its data exists within the period. Never throws:
   * a notification problem must not fail the work that caused it.
   */
  async notify(
    workspaceId: string,
    type: NotificationType,
    data: Record<string, string | number>,
    opts: { once?: { key: string; withinMs?: number }; email?: { template: TemplateId; path: string } } = {},
  ) {
    try {
      if (opts.once) {
        const since = new Date(Date.now() - (opts.once.withinMs ?? DAY));
        const seen = await this.db.notification.findFirst({
          where: { workspaceId, type, createdAt: { gt: since }, data: { path: [opts.once.key], equals: data[opts.once.key] ?? Prisma.AnyNull } },
          select: { id: true },
        });
        if (seen) return;
      }
      const members = await this.db.membership.findMany({
        where: { workspaceId, role: { in: ["OWNER", "ADMIN"] } },
        select: { user: { select: { id: true, email: true, locale: true, emailVerifiedAt: true, emailNotifications: true } } },
      });
      await this.db.notification.createMany({ data: members.map((m) => ({ workspaceId, userId: m.user.id, type, data })) });
      if (!opts.email || !this.mailer.enabled) return;
      const vars = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]));
      for (const { user } of members) {
        if (!user.emailVerifiedAt || !user.emailNotifications) continue;
        const link = appLink(asLocale(user.locale), opts.email.path);
        await this.mailer.send({ to: user.email, ...renderEmail(opts.email.template, user.locale, vars, link) });
      }
    } catch (err) {
      logger.error({ type, err: err instanceof Error ? err.message : "unknown" }, "notification failed");
    }
  }

  async list(userId: string, workspaceId: string) {
    const [items, unread] = await Promise.all([
      this.db.notification.findMany({ where: { userId, workspaceId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, type: true, data: true, readAt: true, createdAt: true } }),
      this.unread(userId, workspaceId),
    ]);
    return { items, unread };
  }

  unread(userId: string, workspaceId: string) {
    return this.db.notification.count({ where: { userId, workspaceId, readAt: null } });
  }

  async markRead(userId: string, workspaceId: string, id?: string) {
    await this.db.notification.updateMany({ where: { userId, workspaceId, readAt: null, ...(id ? { id } : {}) }, data: { readAt: new Date() } });
  }
}
