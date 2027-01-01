import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { AppError } from "./lib/errors.js";
import type { Db } from "./db/client.js";
import { AuditService } from "./audit/audit.service.js";
import { SessionService } from "./auth/session.service.js";
import { loadSession, originGuard } from "./auth/middleware.js";
import { authRouter } from "./auth/auth.routes.js";
import { accountRouter } from "./account/account.routes.js";
import { PLANS } from "./plans.js";
import { createServices, type Services } from "./container.js";
import { cipher as defaultCipher } from "./db/client.js";
import { InlineQueue } from "./queue/queue.js";
import { integrationsRouter, webhooksRouter } from "./integrations/integrations.routes.js";

export interface AppDeps {
  db: Db;
  /** Lower limits in tests. */
  rateLimitMax?: number;
  /** Integration services (queue-backed in production; tests pass their own). */
  services?: Services;
}

/** Never log query strings (OAuth code/state) or webhook endpoint tokens. */
export function safeLogUrl(url: string | undefined) {
  return (url ?? "").split("?")[0]!.replace(/^\/webhooks\/([^/]+)\/[^/]+/, "/webhooks/$1/[token]");
}

export function createApp({ db, rateLimitMax, services }: AppDeps) {
  const app = express();
  const sessions = new SessionService(db);
  const audit = new AuditService(db);
  const s = services ?? createServices(db, defaultCipher, new InlineQueue());

  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);

  app.use(helmet());
  app.use(
    pinoHttp({
      logger,
      // Never log bodies; headers are redacted by the logger's redact list.
      autoLogging: { ignore: (req) => req.url === "/health" },
      serializers: {
        req: (req: { id?: unknown; method?: string; url?: string }) => ({ id: req.id, method: req.method, url: safeLogUrl(req.url) }),
        // Only the status and the redirect target without its query (OAuth state/code, PKCE challenge).
        res: (res: { statusCode?: number; headers?: Record<string, unknown> }) => {
          const location = res.headers?.location;
          return { statusCode: res.statusCode, ...(typeof location === "string" ? { location: location.split("?")[0] } : {}) };
        },
      },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
    }),
  );

  // Health is public and dependency-aware: Railway only routes traffic when the DB is reachable.
  app.get("/", (_req, res) => res.json({ name: "telzyra-api", status: "ok" }));
  app.get("/health", async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.json({ status: "ok", db: "ok", version: process.env.RAILWAY_GIT_COMMIT_SHA ?? "dev" });
    } catch {
      res.status(503).json({ status: "degraded", db: "unreachable" });
    }
  });

  // ── /v1: JSON API for the web app ─────────────────────────────────────────
  const v1 = express.Router();
  v1.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));
  // Public and static: answered before the session lookup, so it never touches the database.
  v1.get("/plans", (_req, res) => {
    res.set("Cache-Control", "public, max-age=300").json(PLANS);
  });
  v1.use(express.json({ limit: "1mb" }));
  v1.use(cookieParser());
  v1.use(originGuard);
  v1.use(loadSession(sessions));

  v1.use("/auth", authRouter({ db, sessions, audit, cipher: defaultCipher, rateLimitMax, account: s.account }));
  v1.use(accountRouter(s, sessions, rateLimitMax));
  v1.use(integrationsRouter(s));

  app.use("/v1", v1);
  // Webhook receivers: raw body for signature verification, no session/CORS.
  app.use("/webhooks", webhooksRouter(s));

  app.use((_req, res) => res.status(404).json({ code: "not_found" }));

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ code: err.code, ...(err.details ?? {}) });
    }
    if (err instanceof SyntaxError && "body" in err) {
      return res.status(400).json({ code: "invalid_json" });
    }
    req.log?.error({ err }, "unhandled error");
    res.status(500).json({ code: "unknown" });
  });

  return app;
}
