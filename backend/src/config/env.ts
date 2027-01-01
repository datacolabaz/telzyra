import { z } from "zod";

/**
 * All configuration comes from environment variables, validated once at startup.
 * Secrets are never read anywhere else, never logged and never given defaults in production.
 */
const hex32 = z
  .string()
  .regex(/^[0-9a-fA-F]{64}$/, "must be 64 hex characters (32 bytes)");

/** Route of the Google sign-in callback (auth.routes.ts). */
export const GOOGLE_LOGIN_CALLBACK_PATH = "/v1/auth/google/callback";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default("::"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  DATABASE_URL: z.string().url(),

  /** Public origin of the web app, e.g. https://telzyra.com */
  APP_URL: z.string().url().default("http://localhost:3000"),
  /** Browser origins allowed to call the API (CORS + CSRF Origin check). */
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:3000")
    .transform((v) => v.split(",").map((o) => o.trim()).filter(Boolean)),
  /** Cookie domain shared by app and API, e.g. ".telzyra.com". Empty = host-only. */
  COOKIE_DOMAIN: z.string().optional(),

  /** AES-256-GCM key for stored credentials (current version). */
  CREDENTIALS_KEY: hex32,
  CREDENTIALS_KEY_VERSION: z.coerce.number().int().positive().default(1),
  /** Older keys kept only to decrypt during rotation: "1:<hex>,2:<hex>". */
  CREDENTIALS_PREVIOUS_KEYS: z.string().optional(),

  /** Public origin of this API (OAuth redirect URIs, webhook URLs), e.g. https://api.telzyra.com */
  PUBLIC_API_URL: z.string().url().default("http://localhost:4000"),
  /**
   * Public HTTPS origin providers deliver webhooks to. Defaults to PUBLIC_API_URL. Set it separately
   * when the API itself is local (OAuth redirects stay on localhost) but webhooks arrive through an
   * HTTPS tunnel, e.g. https://xyz.trycloudflare.com.
   */
  PUBLIC_WEBHOOK_URL: z.string().url().optional(),
  /** Run queue workers in this process (webhooks, workflow executions, polling). */
  RUN_WORKERS: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),

  // ── Provider apps (all optional: a provider without credentials shows as "not configured") ──
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /**
   * Redirect URI of "Continue with Google", exactly as registered in Google Cloud.
   * Empty = PUBLIC_API_URL + /v1/auth/google/callback.
   */
  GOOGLE_REDIRECT_URI: z
    .string()
    .optional()
    .transform((v) => v || undefined)
    .refine((v) => !v || (URL.canParse(v) && new URL(v).pathname === GOOGLE_LOGIN_CALLBACK_PATH && (v.startsWith("https://") || v.startsWith("http://localhost:"))), {
      message: `must be https://<api domain>${GOOGLE_LOGIN_CALLBACK_PATH}`,
    }),
  /**
   * Google Sheets and Gmail connectors. They share the OAuth client with "Continue with Google" but ask for
   * sensitive scopes, which need Google's verification. Off by default: sign-in alone uses only openid, email
   * and profile. A string (or undefined) because connectors list it in `requiredEnv`.
   */
  GOOGLE_INTEGRATIONS_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => (v === "true" ? v : undefined)),
  SLACK_CLIENT_ID: z.string().optional(),
  SLACK_CLIENT_SECRET: z.string().optional(),
  SLACK_SIGNING_SECRET: z.string().optional(),
  NOTION_CLIENT_ID: z.string().optional(),
  NOTION_CLIENT_SECRET: z.string().optional(),
  /** Token Notion sends once to the webhook endpoint; used to verify X-Notion-Signature. */
  NOTION_WEBHOOK_VERIFICATION_TOKEN: z.string().optional(),
  HUBSPOT_CLIENT_ID: z.string().optional(),
  HUBSPOT_CLIENT_SECRET: z.string().optional(),
  HUBSPOT_APP_ID: z.string().optional(),
  SHOPIFY_CLIENT_ID: z.string().optional(),
  SHOPIFY_CLIENT_SECRET: z.string().optional(),
  /** Meta (Facebook Pages, Instagram) — Meta for Developers app (Facebook Login for Business). */
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  /**
   * Gmail reading (search/read actions + "new email" trigger) needs the restricted gmail.readonly
   * scope, which requires Google verification + a yearly paid CASA assessment for public apps.
   * Off by default: Gmail connects with gmail.send only (sensitive scope, no CASA).
   */
  GMAIL_READ_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v27.0"),
  SHOPIFY_API_VERSION: z.string().default("2026-10"),

  /**
   * Telegram triggers: "webhook" (needs a public HTTPS webhook URL), "polling" (getUpdates; works
   * on localhost) or "auto" = webhook when the webhook URL is public HTTPS, otherwise polling.
   */
  TELEGRAM_TRIGGER_MODE: z.enum(["auto", "webhook", "polling"]).default("auto"),
  /** Default minutes between polls for polling triggers. */
  POLL_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(60).default(5),

  /** Retention (days) for workflow run history and raw webhook payloads. 0 = keep forever. Audit logs are never purged. */
  EXECUTION_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(30),
  WEBHOOK_EVENT_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(30),

  /** Transactional e-mail (Resend). Without both values e-mail features are off. */
  RESEND_API_KEY: z.string().optional(),
  /** Verified sender, e.g. "Telzyra <no-reply@telzyra.com>". */
  EMAIL_FROM: z.string().optional(),

  /** AI steps (Claude API). Without a key AI steps are shown as not configured. */
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default("claude-opus-5-6"),

  /** Paddle Billing. Sandbox is the default: real payments need PADDLE_ENV=production. */
  PADDLE_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
  /**
   * Accounts that may use the sandbox checkout on the production server, comma-separated. Test cards are
   * public, so without this limit anyone could give themselves a paid plan. Ignored with real payments.
   */
  BILLING_TEST_EMAILS: z
    .string()
    .default("")
    .transform((v) => v.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)),
  PADDLE_API_KEY: z.string().optional(),
  PADDLE_WEBHOOK_SECRET: z.string().optional(),
  /** Price ids as JSON: {"starter":{"month":"pri_…","year":"pri_…"},"pro":{…},"business":{…}} */
  PADDLE_PRICES: z
    .string()
    .default("{}")
    .transform((v, ctx) => {
      try {
        return z.partialRecord(z.enum(["starter", "pro", "business"]), z.object({ month: z.string().optional(), year: z.string().optional() })).parse(JSON.parse(v));
      } catch {
        ctx.addIssue({ code: "custom", message: "must be JSON with price ids per plan" });
        return z.NEVER;
      }
    }),

  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  /** Number of reverse proxies in front of the app (Railway edge = 1). */
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
});

export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // Only variable names and messages are printed, never values.
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export const env = load();
export const isProduction = env.NODE_ENV === "production";

/** Origin providers deliver webhooks to (PUBLIC_WEBHOOK_URL, else PUBLIC_API_URL), without trailing slash. */
export const webhookBaseUrl = (e: Pick<Env, "PUBLIC_API_URL" | "PUBLIC_WEBHOOK_URL"> = env) => (e.PUBLIC_WEBHOOK_URL ?? e.PUBLIC_API_URL).replace(/\/+$/, "");
