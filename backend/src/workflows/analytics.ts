import type { PlanService } from "../billing/plan.service.js";
import type { Db } from "../db/client.js";

/** Run statistics of one workspace. Test runs are left out. */
export class AnalyticsService {
  constructor(
    private readonly db: Db,
    private readonly plans: PlanService,
  ) {}

  async summary(workspaceId: string, daysInput: number) {
    const days = [7, 30, 90].includes(daysInput) ? daysInput : 30;
    const since = new Date(Date.now() - (days - 1) * 86_400_000);
    since.setUTCHours(0, 0, 0, 0);
    const [daily, totals, workflows, plan, usage, activeWorkflows] = await Promise.all([
      this.db.$queryRaw<Array<{ day: string; succeeded: number; failed: number }>>`
        SELECT to_char(d, 'YYYY-MM-DD') AS day,
               count(e.id) FILTER (WHERE e.status = 'SUCCEEDED')::int AS succeeded,
               count(e.id) FILTER (WHERE e.status = 'FAILED')::int AS failed
        FROM generate_series(${since}::timestamp, now() AT TIME ZONE 'UTC', interval '1 day') d
        LEFT JOIN workflow_executions e ON e."workspaceId" = ${workspaceId}::uuid AND e.source <> 'test' AND e."createdAt" >= d AND e."createdAt" < d + interval '1 day'
        GROUP BY d ORDER BY d`,
      this.db.$queryRaw<Array<{ succeeded: number; failed: number; avgMs: number | null }>>`
        SELECT count(*) FILTER (WHERE status = 'SUCCEEDED')::int AS succeeded,
               count(*) FILTER (WHERE status = 'FAILED')::int AS failed,
               round(avg(extract(epoch FROM "finishedAt" - "startedAt") * 1000) FILTER (WHERE status = 'SUCCEEDED'))::int AS "avgMs"
        FROM workflow_executions WHERE "workspaceId" = ${workspaceId}::uuid AND source <> 'test' AND "createdAt" >= ${since}`,
      this.db.$queryRaw<Array<{ id: string; name: string; succeeded: number; failed: number }>>`
        SELECT w.id, w.name, count(*) FILTER (WHERE e.status = 'SUCCEEDED')::int AS succeeded, count(*) FILTER (WHERE e.status = 'FAILED')::int AS failed
        FROM workflow_executions e JOIN workflows w ON w.id = e."workflowId"
        WHERE e."workspaceId" = ${workspaceId}::uuid AND e.source <> 'test' AND e."createdAt" >= ${since}
        GROUP BY w.id, w.name ORDER BY count(*) DESC LIMIT 5`,
      this.plans.plan(workspaceId),
      this.plans.usage(workspaceId),
      this.db.workflow.count({ where: { workspaceId, status: "ACTIVE" } }),
    ]);
    return { days, daily, totals: totals[0]!, workflows, plan: plan.id, limits: plan.limits, usage, activeWorkflows };
  }
}
