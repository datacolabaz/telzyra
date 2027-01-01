import { createHmac } from "node:crypto";
import type { Request } from "express";
import type { AuditService } from "../audit/audit.service.js";
import type { AuthContext } from "../auth/session.service.js";
import { env } from "../config/env.js";
import type { Db } from "../db/client.js";
import { AppError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { planOf } from "../plans.js";
import { safeEqual } from "../security/crypto.js";
import type { NotificationService } from "../notifications/notification.service.js";

/**
 * Subscriptions through Paddle Billing (merchant of record: Paddle sells, handles card data and VAT).
 *  - checkout(): creates a transaction; its payment link opens our /pay page, where Paddle.js shows the checkout
 *  - webhook(): the only place a workspace's plan changes; signature-verified, idempotent, order-safe
 *  - portal(): Paddle's customer portal (card, invoices, cancellation)
 */
const TOLERANCE_S = 300;
const LIVE = new Set(["active", "trialing", "past_due"]);
type PaidPlan = "starter" | "pro" | "business";
type Interval = "month" | "year";

export function verifyPaddleSignature(header: string | undefined, rawBody: string, secret: string, now = Date.now() / 1000): boolean {
  const parts = (header ?? "").split(";").map((p) => p.split("=") as [string, string | undefined]);
  const ts = parts.find(([k]) => k === "ts")?.[1];
  if (!ts || !/^\d+$/.test(ts) || Math.abs(now - Number(ts)) > TOLERANCE_S) return false;
  const expected = createHmac("sha256", secret).update(`${ts}:${rawBody}`).digest("hex");
  return parts.some(([k, v]) => k === "h1" && !!v && safeEqual(v, expected));
}

interface PaddleSubscription {
  id: string;
  status: string;
  customer_id: string;
  currency_code?: string;
  custom_data?: { workspace_id?: string; sig?: string } | null;
  current_billing_period?: { ends_at?: string } | null;
  scheduled_change?: { action?: string } | null;
  items?: Array<{ price?: { id?: string } }>;
}

export class BillingService {
  private readonly base = env.PADDLE_ENV === "production" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly cfg = { apiKey: env.PADDLE_API_KEY, webhookSecret: env.PADDLE_WEBHOOK_SECRET, prices: env.PADDLE_PRICES },
    /** Set = only these accounts may check out (sandbox on the production server). */
    private readonly testers = env.NODE_ENV === "production" && env.PADDLE_ENV === "sandbox" ? env.BILLING_TEST_EMAILS : null,
  ) {}

  get enabled() {
    return !!this.cfg.apiKey && !!this.cfg.webhookSecret;
  }

  /** Whether this user can start a checkout here. Test accounts need a confirmed address. */
  private async openFor(userId: string) {
    if (!this.enabled || !this.testers) return this.enabled;
    const u = await this.db.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
    return !!u?.emailVerifiedAt && this.testers.includes(u.email);
  }

  private priceId(plan: string, interval: string) {
    return this.cfg.prices[plan as PaidPlan]?.[interval as Interval];
  }

  private planForPrice(priceId: string | undefined) {
    for (const [plan, p] of Object.entries(this.cfg.prices)) {
      if (priceId && p?.month === priceId) return { plan, interval: "month" };
      if (priceId && p?.year === priceId) return { plan, interval: "year" };
    }
    return null;
  }

  /** Binds a checkout to our workspace: custom_data alone could be forged in the browser. */
  private sign(workspaceId: string) {
    return createHmac("sha256", env.CREDENTIALS_KEY).update(`billing:${workspaceId}`).digest("hex");
  }

  private async call<T>(method: string, path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new AppError(502, "billing.provider_unavailable");
    }
    const json = (await res.json().catch(() => ({}))) as { data?: T; error?: { code?: string } };
    if (!res.ok || !json.data) {
      logger.warn({ status: res.status, paddleError: json.error?.code }, "paddle request failed");
      throw new AppError(502, "billing.provider_unavailable");
    }
    return json.data;
  }

  async status(workspaceId: string, userId: string) {
    const [w, b, enabled] = await Promise.all([
      this.db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { plan: true } }),
      this.db.billingAccount.findUnique({ where: { workspaceId } }),
      this.openFor(userId),
    ]);
    return {
      enabled,
      sandbox: env.PADDLE_ENV !== "production",
      plan: planOf(w.plan).id,
      subscription: b && { status: b.status, plan: b.plan, interval: b.interval, currency: b.currency, currentPeriodEnd: b.currentPeriodEnd, cancelAtPeriodEnd: b.cancelAtPeriodEnd },
    };
  }

  /** Starts a checkout, or switches the plan of a running subscription (Paddle prorates the price). */
  async checkout(ctx: AuthContext, plan: unknown, interval: unknown, req?: Request): Promise<{ url?: string; changed?: boolean }> {
    if (!(await this.openFor(ctx.userId))) throw new AppError(503, "billing.not_configured");
    const price = this.priceId(String(plan), String(interval));
    if (!price) throw new AppError(400, "billing.unknown_plan");
    const current = await this.db.billingAccount.findUnique({ where: { workspaceId: ctx.workspaceId } });
    if (current?.subscriptionId && LIVE.has(current.status)) {
      if (current.plan === plan && current.interval === interval) throw new AppError(409, "billing.same_plan");
      await this.call("PATCH", `/subscriptions/${current.subscriptionId}`, { items: [{ price_id: price, quantity: 1 }], proration_billing_mode: "prorated_immediately" });
      await this.audit.record({ action: "billing.plan_change_requested", workspaceId: ctx.workspaceId, actorUserId: ctx.userId, metadata: { plan, interval } }, req);
      return { changed: true }; // the plan itself changes when the webhook arrives
    }
    const tx = await this.call<{ checkout?: { url?: string | null } }>("POST", "/transactions", {
      items: [{ price_id: price, quantity: 1 }],
      ...(current?.customerId ? { customer_id: current.customerId } : {}),
      custom_data: { workspace_id: ctx.workspaceId, sig: this.sign(ctx.workspaceId) },
      checkout: { url: `${env.APP_URL.replace(/\/+$/, "")}/pay` },
    });
    if (!tx.checkout?.url) throw new AppError(502, "billing.provider_unavailable");
    await this.audit.record({ action: "billing.checkout_started", workspaceId: ctx.workspaceId, actorUserId: ctx.userId, metadata: { plan, interval } }, req);
    return { url: tx.checkout.url };
  }

  async portal(ctx: AuthContext) {
    const b = await this.db.billingAccount.findUnique({ where: { workspaceId: ctx.workspaceId } });
    if (!this.enabled || !b?.customerId) throw new AppError(404, "billing.no_subscription");
    const s = await this.call<{ urls: { general: { overview: string } } }>("POST", `/customers/${b.customerId}/portal-sessions`, b.subscriptionId ? { subscription_ids: [b.subscriptionId] } : {});
    return { url: s.urls.general.overview };
  }

  async hasLiveSubscription(workspaceId: string) {
    const b = await this.db.billingAccount.findUnique({ where: { workspaceId } });
    return !!b && LIVE.has(b.status) && !b.cancelAtPeriodEnd;
  }

  async webhook(signature: string | undefined, rawBody: string): Promise<{ status: number; body: Record<string, unknown> }> {
    if (!this.cfg.webhookSecret) return { status: 404, body: { code: "not_found" } };
    if (!verifyPaddleSignature(signature, rawBody, this.cfg.webhookSecret)) return { status: 401, body: { code: "webhook.invalid_signature" } };
    let event: { event_type?: string; occurred_at?: string; data?: PaddleSubscription };
    try {
      event = JSON.parse(rawBody);
    } catch {
      return { status: 400, body: { code: "webhook.invalid_payload" } };
    }
    if (event.event_type?.startsWith("subscription.") && event.data?.id) await this.apply(event.data, new Date(event.occurred_at ?? Date.now()));
    return { status: 200, body: { status: "ok" } };
  }

  private async apply(sub: PaddleSubscription, occurredAt: Date) {
    const known = await this.db.billingAccount.findUnique({ where: { subscriptionId: sub.id } });
    const claimed = sub.custom_data?.workspace_id;
    const workspaceId = known?.workspaceId ?? (claimed && safeEqual(sub.custom_data?.sig ?? "", this.sign(claimed)) ? claimed : undefined);
    const price = this.planForPrice(sub.items?.[0]?.price?.id);
    if (!workspaceId || !price) {
      logger.error({ subscription: sub.id, known: !!known, price: !!price }, "paddle subscription could not be matched");
      return;
    }
    const live = LIVE.has(sub.status);
    const changed = await this.db.$transaction(async (tx) => {
      // Row lock: two deliveries for the same workspace are applied one after the other.
      const [ws] = await tx.$queryRaw<Array<{ plan: string }>>`SELECT plan FROM workspaces WHERE id = ${workspaceId}::uuid FOR UPDATE`;
      if (!ws) return null;
      const cur = await tx.billingAccount.findUnique({ where: { workspaceId } });
      if (cur && cur.subscriptionId === sub.id && cur.lastEventAt > occurredAt) return null; // out of order
      if (cur && cur.subscriptionId !== sub.id && LIVE.has(cur.status) && !live) return null; // an old subscription ended
      const data = {
        provider: "paddle",
        customerId: sub.customer_id,
        subscriptionId: sub.id,
        status: sub.status,
        plan: price.plan,
        interval: price.interval,
        currency: sub.currency_code ?? null,
        currentPeriodEnd: sub.current_billing_period?.ends_at ? new Date(sub.current_billing_period.ends_at) : null,
        cancelAtPeriodEnd: sub.scheduled_change?.action === "cancel",
        lastEventAt: occurredAt,
      };
      await tx.billingAccount.upsert({ where: { workspaceId }, create: { workspaceId, ...data }, update: data });
      const plan = live ? price.plan : "free";
      if (plan !== ws.plan) await tx.workspace.update({ where: { id: workspaceId }, data: { plan } });
      return { plan, planChanged: plan !== ws.plan, becamePastDue: sub.status === "past_due" && cur?.status !== "past_due" };
    });
    if (!changed) return;
    if (changed.planChanged) {
      await this.enforceWorkflowLimit(workspaceId, changed.plan);
      await this.audit.record({ action: "billing.plan_changed", workspaceId, metadata: { plan: changed.plan, status: sub.status } });
      await this.notifications.notify(workspaceId, "billing.updated", { plan: changed.plan });
    }
    if (changed.becamePastDue) await this.notifications.notify(workspaceId, "billing.past_due", { plan: changed.plan });
  }

  /** After a downgrade the newest workflows above the plan's limit are paused (never deleted). */
  private async enforceWorkflowLimit(workspaceId: string, plan: string) {
    const limit = planOf(plan).limits.activeWorkflows;
    if (limit === null) return;
    const extra = await this.db.workflow.findMany({ where: { workspaceId, status: "ACTIVE" }, orderBy: { createdAt: "asc" }, skip: limit, select: { id: true } });
    if (extra.length) await this.db.workflow.updateMany({ where: { id: { in: extra.map((w) => w.id) } }, data: { status: "PAUSED" } });
  }
}
