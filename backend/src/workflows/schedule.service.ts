import type { Db } from "../db/client.js";
import { logger } from "../lib/logger.js";
import { scheduleEvent } from "../integrations/providers/core-steps.js";
import type { WorkflowDefinition } from "./definition.js";
import type { WorkflowEngine } from "./engine.js";
import { nextRun, scheduleConfig } from "./schedule.js";

/** Starts due scheduled workflows. */
export class ScheduleService {
  constructor(
    private readonly db: Db,
    private readonly engine: WorkflowEngine,
  ) {}

  /**
   * The run is created before the schedule moves on, and its event id is the planned time: a crash in
   * between or a second instance can neither lose nor repeat it. After downtime one missed run is
   * made up for, not all of them.
   */
  async tick(now = new Date()): Promise<number> {
    const due = await this.db.triggerState.findMany({ where: { nextRunAt: { lte: now }, workflow: { status: "ACTIVE" } }, select: { workflowId: true, nextRunAt: true, workflow: { select: { workspaceId: true, definition: true } } }, take: 1000 });
    let started = 0;
    for (const d of due) {
      try {
        const def = d.workflow.definition as unknown as WorkflowDefinition;
        const planned = d.nextRunAt!;
        if (def.trigger.connector === "schedule") {
          const config = scheduleConfig.parse(def.trigger.config);
          const exec = await this.engine.createExecution({ workspaceId: d.workflow.workspaceId, workflowId: d.workflowId, source: "schedule", triggerData: scheduleEvent(config, planned), triggerEventId: `schedule:${planned.toISOString()}` });
          if (exec) started++;
          await this.db.triggerState.updateMany({ where: { workflowId: d.workflowId, nextRunAt: planned }, data: { nextRunAt: nextRun(config, now) } });
        } else {
          await this.db.triggerState.updateMany({ where: { workflowId: d.workflowId, nextRunAt: planned }, data: { nextRunAt: null } });
        }
      } catch (err) {
        logger.error({ workflowId: d.workflowId, err: err instanceof Error ? err.message : "unknown" }, "scheduled run failed to start");
      }
    }
    return started;
  }
}
