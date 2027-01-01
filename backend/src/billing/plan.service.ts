import type { Db } from "../db/client.js";
import { AppError } from "../lib/errors.js";
import { planOf, type Plan } from "../plans.js";
import { ConnectorError } from "../integrations/core/errors.js";
import type { NotificationService } from "../notifications/notification.service.js";
import type { WorkflowDefinition } from "../workflows/definition.js";
import { intervalMinutes, scheduleConfig } from "../workflows/schedule.js";

export const usagePeriod = (d = new Date()) => d.toISOString().slice(0, 7);
const WARN_AT = 0.8;

/** Plan limits: what a workspace may activate, and how much it may run per month. */
export class PlanService {
  constructor(
    private readonly db: Db,
    private readonly notifications: NotificationService,
  ) {}

  async plan(workspaceId: string): Promise<Plan> {
    const w = await this.db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } });
    return planOf(w.plan);
  }

  async usage(workspaceId: string) {
    const row = await this.db.usageCounter.findUnique({ where: { workspaceId_period: { workspaceId, period: usagePeriod() } } });
    return { period: usagePeriod(), operations: row?.operations ?? 0, aiSteps: row?.aiSteps ?? 0 };
  }

  /** Throws when the plan does not allow this workflow to be active. */
  async assertCanActivate(workspaceId: string, workflowId: string, def: WorkflowDefinition) {
    const plan = await this.plan(workspaceId);
    const need = (feature: Plan["features"][number], used: boolean) => {
      if (used && !plan.features.includes(feature)) throw new AppError(402, "plan.feature_required", { feature });
    };
    need("conditionalLogic", def.steps.some((s) => s.connector === "logic"));
    need("aiSteps", def.steps.some((s) => s.connector === "ai"));
    if (def.trigger.connector === "schedule") {
      const minutes = intervalMinutes(scheduleConfig.parse(def.trigger.config));
      if (minutes < plan.limits.minScheduleMinutes) throw new AppError(402, "plan.schedule_too_often", { minutes: plan.limits.minScheduleMinutes });
    }
    if (plan.limits.activeWorkflows !== null) {
      const active = await this.db.workflow.count({ where: { workspaceId, status: "ACTIVE", id: { not: workflowId } } });
      if (active >= plan.limits.activeWorkflows) throw new AppError(402, "plan.workflow_limit", { limit: plan.limits.activeWorkflows });
    }
  }

  /**
   * Counts one step before it runs. The check and the increment are one atomic statement, so parallel
   * runs cannot exceed the limit. Throws PLAN_LIMIT when the month's allowance is used up.
   */
  async consume(workspaceId: string, connector: string) {
    const plan = await this.plan(workspaceId);
    const ai = connector === "ai" ? 1 : 0;
    if (connector === "logic" && !plan.features.includes("conditionalLogic")) throw new ConnectorError("PLAN_LIMIT", "Conditional logic is not included in this plan");
    if (ai && !plan.features.includes("aiSteps")) throw new ConnectorError("PLAN_LIMIT", "AI steps are not included in this plan");
    const period = usagePeriod();
    const { operationsPerMonth: limit, aiStepsPerMonth: aiLimit } = plan.limits;
    const rows = await this.db.$queryRaw<Array<{ operations: number }>>`
      INSERT INTO usage_counters AS u ("workspaceId", period, operations, "aiSteps")
      VALUES (${workspaceId}::uuid, ${period}, 1, ${ai})
      ON CONFLICT ("workspaceId", period) DO UPDATE
        SET operations = u.operations + 1, "aiSteps" = u."aiSteps" + ${ai}
        WHERE u.operations < ${limit} AND (${ai} = 0 OR u."aiSteps" < ${aiLimit})
      RETURNING operations`;
    const used = rows[0]?.operations;
    if (used === undefined) {
      const now = await this.usage(workspaceId);
      if (now.operations < limit) throw new ConnectorError("PLAN_LIMIT", "Monthly AI step limit reached");
      await this.notifyUsage(workspaceId, "usage.limit", limit, period);
      throw new ConnectorError("PLAN_LIMIT", "Monthly operation limit reached");
    }
    if (used === Math.ceil(limit * WARN_AT)) await this.notifyUsage(workspaceId, "usage.warning", limit, period);
  }

  private async notifyUsage(workspaceId: string, type: "usage.limit" | "usage.warning", limit: number, period: string) {
    const w = await this.db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true } });
    await this.notifications.notify(
      workspaceId,
      type,
      { limit, period, workspace: w.name },
      { once: { key: "period", withinMs: 32 * 86_400_000 }, ...(type === "usage.limit" ? { email: { template: "usageLimit" as const, path: "/dashboard/billing" } } : {}) },
    );
  }
}
