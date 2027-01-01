import { Router, type NextFunction, type Request, type Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { requireAuth, requireRole } from "../auth/middleware.js";
import type { SessionService } from "../auth/session.service.js";
import type { Services } from "../container.js";
import { Errors } from "../lib/errors.js";

const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => void fn(req, res).catch(next);
const done = (res: Response) => res.status(204).end();
const owner = requireRole("OWNER");
const manage = requireRole("OWNER", "ADMIN");
const q = (v: unknown) => (typeof v === "string" ? v.slice(0, 100) : undefined);

/** Account, team, notifications, statistics and billing. */
export function accountRouter(s: Services, sessions: SessionService, rateLimitMax?: number) {
  const r = Router();
  const limiter = (name: string, limit = 10) =>
    rateLimit({ windowMs: 15 * 60_000, limit: rateLimitMax ?? limit, standardHeaders: "draft-8", legacyHeaders: false, keyGenerator: (req) => `${name}:${ipKeyGenerator(req.ip ?? "unknown")}`, handler: (_req, _res, next) => next(Errors.rateLimited()) });
  const id = (req: Request) => {
    const v = String(req.params.id);
    if (!/^[0-9a-f-]{36}$/i.test(v)) throw Errors.notFound();
    return v;
  };

  // ── Public: links from e-mails ─────────────────────────────────────────────
  r.post("/auth/forgot-password", limiter("forgot"), h(async (req, res) => { await s.account.requestReset(req.body, req); done(res); }));
  r.post("/auth/reset-password", limiter("reset"), h(async (req, res) => { await s.account.resetPassword(req.body, req); sessions.clearCookie(res); done(res); }));
  r.post("/auth/verify-email", limiter("verify", 30), h(async (req, res) => { await s.account.verifyEmail(req.body?.token, req); done(res); }));

  // ── Account ────────────────────────────────────────────────────────────────
  r.use(["/account", "/workspace", "/invitations", "/notifications", "/analytics", "/billing", "/data"], requireAuth, (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  r.get("/account", h(async (req, res) => res.json(await s.account.get(req.auth!))));
  r.patch("/account", h(async (req, res) => res.json(await s.account.update(req.auth!, req.body, req))));
  r.post("/account/password", limiter("password"), h(async (req, res) => { await s.account.changePassword(req.auth!, req.body, req); done(res); }));
  r.post("/account/email", limiter("email-change"), h(async (req, res) => { await s.account.requestEmailChange(req.auth!, req.body, req); done(res); }));
  r.post("/account/verify-email", limiter("resend", 5), h(async (req, res) => { await s.account.resendVerification(req.auth!); done(res); }));
  r.get("/account/sessions", h(async (req, res) => res.json(await s.account.sessions(req.auth!))));
  r.post("/account/sessions/revoke-others", h(async (req, res) => { await s.account.revokeOtherSessions(req.auth!, req); done(res); }));
  r.delete("/account/sessions/:id", h(async (req, res) => { await s.account.revokeSession(req.auth!, id(req), req); done(res); }));
  r.post("/account/delete", limiter("delete"), h(async (req, res) => { await s.account.remove(req.auth!, req.body, req); sessions.clearCookie(res); done(res); }));

  // ── Workspace and team ─────────────────────────────────────────────────────
  r.get("/workspace", h(async (req, res) => res.json(await s.workspaces.get(req.auth!))));
  r.patch("/workspace", manage, h(async (req, res) => { await s.workspaces.rename(req.auth!, req.body, req); done(res); }));
  r.post("/workspace/switch", h(async (req, res) => { await s.workspaces.switchTo(req.auth!, req.body?.workspaceId); done(res); }));
  r.post("/workspace/invitations", manage, limiter("invite", 20), h(async (req, res) => { await s.workspaces.invite(req.auth!, req.body, req); done(res); }));
  r.delete("/workspace/invitations/:id", manage, h(async (req, res) => { await s.workspaces.cancelInvite(req.auth!, id(req)); done(res); }));
  r.patch("/workspace/members/:id", owner, h(async (req, res) => { await s.workspaces.setRole(req.auth!, id(req), req.body, req); done(res); }));
  r.delete("/workspace/members/:id", h(async (req, res) => { await s.workspaces.removeMember(req.auth!, id(req), req); done(res); }));
  r.get("/invitations", h(async (req, res) => res.json(await s.workspaces.myInvitations(req.auth!))));
  r.post("/invitations/:id/accept", h(async (req, res) => { await s.workspaces.accept(req.auth!, id(req), req); done(res); }));

  // ── Notifications, statistics ──────────────────────────────────────────────
  r.get("/notifications", h(async (req, res) => res.json(await s.notifications.list(req.auth!.userId, req.auth!.workspaceId))));
  r.get("/notifications/unread", h(async (req, res) => res.json({ unread: await s.notifications.unread(req.auth!.userId, req.auth!.workspaceId) })));
  r.post("/notifications/read", h(async (req, res) => { await s.notifications.markRead(req.auth!.userId, req.auth!.workspaceId); done(res); }));
  r.get("/analytics", h(async (req, res) => res.json(await s.analytics.summary(req.auth!.workspaceId, Number(q(req.query.days) ?? 30)))));

  // ── Data store (records written by workflows) ──────────────────────────────
  r.get("/data", h(async (req, res) => res.json(await s.data.list(req.auth!, { collection: q(req.query.collection), search: q(req.query.search), page: Number(q(req.query.page) ?? 1) }))));
  r.get("/data/export", h(async (req, res) => {
    res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="telzyra-data.csv"' });
    res.send(await s.data.csv(req.auth!, q(req.query.collection)));
  }));
  r.delete("/data/:id", h(async (req, res) => { await s.data.remove(req.auth!, id(req)); done(res); }));

  // ── Billing ────────────────────────────────────────────────────────────────
  r.get("/billing", h(async (req, res) => {
    const { workspaceId } = req.auth!;
    const [status, plan, usage] = await Promise.all([s.billing.status(workspaceId, req.auth!.userId), s.plans.plan(workspaceId), s.plans.usage(workspaceId)]);
    res.json({ ...status, limits: plan.limits, usage });
  }));
  r.post("/billing/checkout", owner, h(async (req, res) => res.json(await s.billing.checkout(req.auth!, req.body?.plan, req.body?.interval, req))));
  r.post("/billing/portal", owner, h(async (req, res) => res.json(await s.billing.portal(req.auth!))));
  return r;
}
