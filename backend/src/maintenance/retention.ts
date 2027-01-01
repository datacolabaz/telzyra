import type { Db } from "../db/client.js";
import { logger } from "../lib/logger.js";
import { PLANS } from "../plans.js";

/** History period per plan, as shown on the pricing page. */
const PLAN_DAYS = JSON.stringify(Object.fromEntries(PLANS.map((p) => [p.id, p.limits.historyDays])));
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);

export interface RetentionPolicy {
  /** Upper limit in days for plans without their own history period. 0 = keep everything forever. */
  executionDays: number;
  /** Days to keep processed/failed/dead webhook events (raw provider payloads). 0 = keep forever. */
  webhookEventDays: number;
  batchSize?: number;
}

/**
 * Deletes personal-data-bearing operational records after the retention period.
 * Scope is deliberately narrow: finished workflow_executions, settled webhook_events, and expired
 * links, invitations and notifications. Audit logs, connections, credentials, workflows and any billing data are never touched.
 * Deletes run in small batches so no long lock is held on busy tables.
 */
export class RetentionService {
  constructor(
    private readonly db: Db,
    private readonly policy: RetentionPolicy,
  ) {}

  async run(): Promise<{ executions: number; webhookEvents: number }> {
    const batch = this.policy.batchSize ?? 1000;
    let executions = 0;
    let webhookEvents = 0;
    if (this.policy.executionDays > 0) {
      for (;;) {
        const n = await this.db.$executeRaw`
          DELETE FROM workflow_executions WHERE id IN (
            SELECT e.id FROM workflow_executions e
            JOIN workspaces w ON w.id = e."workspaceId"
            LEFT JOIN jsonb_each_text(${PLAN_DAYS}::jsonb) p ON p.key = w.plan
            WHERE e."createdAt" < now() - (COALESCE(p.value::int, ${this.policy.executionDays}) * interval '1 day')
              AND e.status IN ('SUCCEEDED', 'FAILED')
            LIMIT ${batch})`;
        executions += n;
        if (n < batch) break;
      }
    }
    if (this.policy.webhookEventDays > 0) {
      for (;;) {
        const n = await this.db.$executeRaw`
          DELETE FROM webhook_events WHERE id IN (
            SELECT id FROM webhook_events
            WHERE "receivedAt" < now() - (${this.policy.webhookEventDays} * interval '1 day')
              AND status IN ('PROCESSED', 'FAILED', 'DEAD')
            LIMIT ${batch})`;
        webhookEvents += n;
        if (n < batch) break;
      }
    }
    // Short-lived records: used or expired e-mail links, old invitations and notifications.
    await this.db.authToken.deleteMany({ where: { expiresAt: { lt: daysAgo(1) } } });
    await this.db.invitation.deleteMany({ where: { expiresAt: { lt: daysAgo(30) } } });
    await this.db.notification.deleteMany({ where: { createdAt: { lt: daysAgo(90) } } });
    logger.info({ executions, webhookEvents, policy: { executionDays: this.policy.executionDays, webhookEventDays: this.policy.webhookEventDays } }, "retention run");
    return { executions, webhookEvents };
  }
}
