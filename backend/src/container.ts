import type { Db } from "./db/client.js";
import type { CredentialCipher } from "./security/crypto.js";
import { env, webhookBaseUrl } from "./config/env.js";
import { AuditService } from "./audit/audit.service.js";
import { CredentialService } from "./integrations/connections/credential.service.js";
import { ConnectionService } from "./integrations/connections/connection.service.js";
import { ConnectorRuntime } from "./integrations/core/runtime.js";
import { OAuthService } from "./integrations/oauth/oauth.service.js";
import { registerBuiltInConnectors } from "./integrations/providers/index.js";
import { WebhookService } from "./integrations/webhooks/webhook.service.js";
import { QUEUES, type Handlers, type JobQueue } from "./queue/queue.js";
import { WorkflowEngine } from "./workflows/engine.js";
import { TriggerPoller } from "./workflows/poller.js";
import { ScheduleService } from "./workflows/schedule.service.js";
import { BackgroundScheduler } from "./queue/scheduler.js";
import { AiService } from "./ai/ai.service.js";
import { Mailer } from "./email/mailer.js";
import { NotificationService } from "./notifications/notification.service.js";
import { PlanService } from "./billing/plan.service.js";
import { BillingService } from "./billing/paddle.js";
import { AccountService } from "./account/account.service.js";
import { WorkspaceService } from "./account/workspace.service.js";
import { AnalyticsService } from "./workflows/analytics.js";
import { DataService } from "./workflows/data.service.js";
import { RetentionService } from "./maintenance/retention.js";
import type { PgCircuitBreaker } from "./integrations/core/shared-breaker.js";
import { WorkflowService } from "./workflows/workflow.service.js";
import { WorkflowHookService } from "./workflows/hooks.js";
import { MetaDataDeletionService } from "./integrations/meta-data-deletion.js";

export type Services = ReturnType<typeof createServices>;

/** Wires the integration services. One instance per process (and per test). */
export function createServices(db: Db, cipher: CredentialCipher, queue: JobQueue, opts: { http?: ConstructorParameters<typeof ConnectorRuntime>[2]; breaker?: PgCircuitBreaker; mailer?: Mailer; ai?: AiService; billing?: ConstructorParameters<typeof BillingService>[3] } = {}) {
  registerBuiltInConnectors();
  const audit = new AuditService(db);
  const credentials = new CredentialService(db, cipher);
  const mailer = opts.mailer ?? new Mailer();
  const ai = opts.ai ?? new AiService();
  const notifications = new NotificationService(db, mailer);
  const plans = new PlanService(db, notifications);
  const runtime = new ConnectorRuntime(db, credentials, opts.http, { db, ai, mailer }, (workspaceId, connectionId, name) => notifications.notify(workspaceId, "connection.expired", { connectionId, name }, { once: { key: "connectionId" } }));
  const oauth = new OAuthService(db, cipher, credentials, audit);
  const connections = new ConnectionService(db, credentials, runtime, audit);
  const engine = new WorkflowEngine(db, runtime, queue, plans, notifications);
  const hooks = new WorkflowHookService(db, cipher, engine);
  const metaDeletion = new MetaDataDeletionService(db, audit);
  const workflows = new WorkflowService(db, cipher, runtime, engine, audit, webhookBaseUrl(), plans, hooks);
  const poller = new TriggerPoller(db, runtime, engine, queue, notifications);
  const webhooks = new WebhookService(db, cipher, queue, engine, audit);
  const retention = new RetentionService(db, { executionDays: env.EXECUTION_RETENTION_DAYS, webhookEventDays: env.WEBHOOK_EVENT_RETENTION_DAYS });
  const schedules = new ScheduleService(db, engine);
  const billing = new BillingService(db, audit, notifications, opts.billing);
  const account = new AccountService(db, mailer, audit, connections, billing);
  const workspaces = new WorkspaceService(db, mailer, audit, plans, notifications);
  const data = new DataService(db, audit);
  const analytics = new AnalyticsService(db, plans);
  const scheduler = new BackgroundScheduler({
    everyMinute: [() => schedules.tick(), () => poller.tick()],
    everyHour: [() => oauth.purgeExpired(), () => retention.run(), async () => opts.breaker?.prune(), () => engine.recover()],
  });
  return { mailer, notifications, plans, schedules, billing, account, workspaces, data, analytics, scheduler, db, audit, credentials, runtime, oauth, connections, engine, workflows, hooks, metaDeletion, poller, webhooks, retention, breaker: opts.breaker, queue };
}

/** Job handlers for the queue workers. */
export function jobHandlers(s: Services): Handlers {
  const id = (d: Record<string, unknown>, k: string) => String(d[k] ?? "");
  return {
    [QUEUES.webhook]: (d) => s.webhooks.process(id(d, "eventId")),
    [QUEUES.webhookDead]: (d) => s.webhooks.markDead(id(d, "eventId")),
    [QUEUES.execute]: (d) => s.engine.run(id(d, "executionId")),
    [QUEUES.executeDead]: (d) => s.engine.markDead(id(d, "executionId")),
    [QUEUES.poll]: (d) => s.poller.poll(id(d, "workflowId")),
  };
}
