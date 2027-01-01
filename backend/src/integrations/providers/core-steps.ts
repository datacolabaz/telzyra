import { z } from "zod";
import { renderEmail } from "../../email/templates.js";
import { nextRun, scheduleConfig } from "../../workflows/schedule.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { ConnectorError } from "../core/errors.js";
import type { ConnectorContext, ConnectorDefinition, CoreServices } from "../core/types.js";

/** Built-in building blocks: schedule, logic, AI, data store and team e-mail. No connection needed. */

const NO_LIMIT = { note: "Counts towards the plan's monthly operations." };
const builtIn = { category: "core" as const, auth: { type: "none" as const }, rateLimit: NO_LIMIT };

const core = (ctx: ConnectorContext): CoreServices => {
  if (!ctx.core) throw new ConnectorError("NOT_CONFIGURED", "Not available on this server");
  return ctx.core;
};

/** Accepts any template result (number, object, null) and turns it into text. */
const toText = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
const text = (max: number, min = 0) => z.preprocess(toText, z.string().min(min, min ? "required" : undefined).max(max));

// ── Schedule ─────────────────────────────────────────────────────────────────
export const schedule: ConnectorDefinition = {
  ...builtIn,
  id: "schedule",
  name: "Schedule",
  description: "Start a workflow at a fixed interval or time.",
  test: async () => ({ accountName: "Schedule" }),
  actions: {},
  triggers: {
    on_schedule: {
      key: "on_schedule",
      name: "On a schedule",
      description: "Runs every N minutes, daily, weekly or monthly in the chosen time zone.",
      mode: "schedule",
      config: scheduleConfig,
      sample: { scheduled_at: "2027-01-04T05:00:00.000Z", date: "2027-01-04", time: "09:00", timezone: "Asia/Baku" },
    },
  },
};

export function scheduleEvent(c: z.infer<typeof scheduleConfig>, at: Date) {
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-CA", { timeZone: c.timezone, hourCycle: "h23", ...o }).format(at);
  return { scheduled_at: at.toISOString(), date: fmt({ year: "numeric", month: "2-digit", day: "2-digit" }), time: fmt({ hour: "2-digit", minute: "2-digit" }), timezone: c.timezone };
}
export { nextRun };

// ── Logic ────────────────────────────────────────────────────────────────────
const OPERATORS = ["equals", "not_equals", "contains", "not_contains", "starts_with", "greater_than", "less_than", "is_empty", "is_not_empty"] as const;
const comparison = z.object({ value: text(100_000), operator: z.enum(OPERATORS).default("equals"), compare_to: text(10_000).default("") });

export function compare({ value, operator, compare_to }: z.infer<typeof comparison>): boolean {
  const a = value.trim();
  const b = compare_to.trim();
  const numeric = a !== "" && b !== "" && Number.isFinite(Number(a)) && Number.isFinite(Number(b));
  const lower = (s: string) => s.toLocaleLowerCase();
  switch (operator) {
    case "equals":
      return numeric ? Number(a) === Number(b) : lower(a) === lower(b);
    case "not_equals":
      return numeric ? Number(a) !== Number(b) : lower(a) !== lower(b);
    case "contains":
      return lower(a).includes(lower(b));
    case "not_contains":
      return !lower(a).includes(lower(b));
    case "starts_with":
      return lower(a).startsWith(lower(b));
    case "greater_than":
    case "less_than": {
      const date = (s: string) => (/^\d{4}-\d{2}-\d{2}/.test(s) ? Date.parse(s) : NaN);
      const [x, y] = numeric ? [Number(a), Number(b)] : [date(a), date(b)];
      if (Number.isNaN(x) || Number.isNaN(y)) throw new ConnectorError("VALIDATION", "greater_than and less_than need two numbers or two dates");
      return operator === "greater_than" ? x > y : x < y;
    }
    case "is_empty":
      return a === "";
    case "is_not_empty":
      return a !== "";
  }
}

export const logic: ConnectorDefinition = {
  ...builtIn,
  id: "logic",
  name: "Logic",
  description: "Filter runs and choose which steps run next.",
  test: async () => ({ accountName: "Logic" }),
  triggers: {},
  actions: {
    condition: { key: "condition", name: "Condition", description: "Checks a rule. Later steps can run only when the result is true or only when it is false.", input: comparison, run: async (_ctx, i) => ({ result: compare(i) }) },
    filter: { key: "filter", name: "Filter", description: "Continues only when the rule matches; otherwise the run ends here without an error.", input: comparison, run: async (_ctx, i) => ({ passed: compare(i) }) },
  },
};

// ── AI ───────────────────────────────────────────────────────────────────────
const AI_INPUT = text(20_000, 1);
const list = z.union([z.array(z.string()), z.string()]).transform((v) => (Array.isArray(v) ? v : v.split(",")).map((s) => s.trim()).filter(Boolean));

export const ai: ConnectorDefinition = {
  ...builtIn,
  id: "ai",
  name: "AI",
  description: "Extract data, classify, summarize or write text with AI.",
  requiredEnv: ["ANTHROPIC_API_KEY"],
  test: async () => ({ accountName: "AI" }),
  triggers: {},
  actions: {
    extract: {
      key: "extract",
      name: "Extract fields",
      description: "Pulls the named fields out of text. Missing fields are returned empty.",
      input: z.object({ text: AI_INPUT, fields: list.pipe(z.array(z.string().max(60)).min(1).max(20)).describe("name, email, amount") }),
      async run(ctx, i) {
        const keys = i.fields as string[];
        const schema = { type: "object", additionalProperties: false, required: keys, properties: Object.fromEntries(keys.map((k) => [k, { type: ["string", "null"] }])) };
        const out = z.record(z.string(), z.string().nullable()).safeParse(await core(ctx).ai.json(`Extract these fields: ${keys.join(", ")}. Use null for a field that is not in the text. Do not guess.`, i.text, schema));
        if (!out.success) throw new ConnectorError("PROVIDER_UNAVAILABLE", "The AI answer could not be read. Try again.");
        return Object.fromEntries(keys.map((k) => [k, out.data[k] ?? ""]));
      },
    },
    classify: {
      key: "classify",
      name: "Classify",
      description: "Chooses the best matching category.",
      input: z.object({ text: AI_INPUT, categories: list.pipe(z.array(z.string().max(100)).min(2).max(30)).describe("sales, support, spam") }),
      async run(ctx, i) {
        const schema = { type: "object", additionalProperties: false, required: ["category"], properties: { category: { type: "string", enum: i.categories } } };
        const out = (await core(ctx).ai.json(`Choose the category that fits best: ${i.categories.join(", ")}.`, i.text, schema)) as { category?: string };
        if (!i.categories.includes(out.category ?? "")) throw new ConnectorError("PROVIDER_UNAVAILABLE", "The AI answer could not be read. Try again.");
        return { category: out.category };
      },
    },
    summarize: {
      key: "summarize",
      name: "Summarize",
      description: "Shortens text to its main points, in the language of the text unless you name another.",
      input: z.object({ text: AI_INPUT, max_sentences: z.number().int().min(1).max(20).default(3), language: z.string().max(40).optional() }),
      run: async (ctx, i) => ({ summary: await core(ctx).ai.text(`Summarize the text in at most ${i.max_sentences} sentences. Language: ${i.language || "the same as the text"}.`, i.text) }),
    },
    generate: {
      key: "generate",
      name: "Write text",
      description: "Writes text from your instructions and the given data.",
      input: z.object({ instructions: z.string().min(1).max(4000), text: text(20_000).default("") }),
      run: async (ctx, i) => ({ text: await core(ctx).ai.text(i.instructions, i.text) }),
    },
  },
};

// ── Data store ───────────────────────────────────────────────────────────────
const MAX_RECORDS = 10_000;
const MAX_VALUE = 32_768;
const collection = z.string().trim().min(1).max(60).default("default");
const key = text(200, 1);

export const dataStore: ConnectorDefinition = {
  ...builtIn,
  id: "data_store",
  name: "Data Store",
  description: "Save and read records inside your workspace.",
  test: async () => ({ accountName: "Data Store" }),
  triggers: {},
  actions: {
    set: {
      key: "set",
      name: "Save record",
      description: "Creates the record or replaces its value.",
      input: z.object({ collection, key, value: text(MAX_VALUE) }),
      async run(ctx, i) {
        const db = core(ctx).db;
        const workspaceId = ctx.connection.workspaceId;
        const where = { workspaceId_collection_key: { workspaceId, collection: i.collection, key: i.key } };
        const exists = await db.dataRecord.findUnique({ where, select: { id: true } });
        if (!exists && (await db.dataRecord.count({ where: { workspaceId } })) >= MAX_RECORDS) throw new ConnectorError("VALIDATION", `The data store holds at most ${MAX_RECORDS} records`);
        let value: Prisma.InputJsonValue = i.value;
        try {
          const parsed = JSON.parse(i.value);
          if (parsed && typeof parsed === "object") value = parsed;
        } catch {
          /* plain text */
        }
        await db.dataRecord.upsert({ where, create: { workspaceId, collection: i.collection, key: i.key, value }, update: { value } });
        return { key: i.key, created: !exists };
      },
    },
    get: {
      key: "get",
      name: "Read record",
      description: "Returns the value, or found = false.",
      input: z.object({ collection, key }),
      async run(ctx, i) {
        const r = await core(ctx).db.dataRecord.findUnique({ where: { workspaceId_collection_key: { workspaceId: ctx.connection.workspaceId, collection: i.collection, key: i.key } } });
        return { found: !!r, value: r?.value ?? null, updated_at: r?.updatedAt.toISOString() ?? null };
      },
    },
    list: {
      key: "list",
      name: "List records",
      description: "Returns the newest records of a collection.",
      input: z.object({ collection, limit: z.number().int().min(1).max(200).default(50) }),
      async run(ctx, i) {
        const rows = await core(ctx).db.dataRecord.findMany({ where: { workspaceId: ctx.connection.workspaceId, collection: i.collection }, orderBy: { updatedAt: "desc" }, take: i.limit });
        return { count: rows.length, records: rows.map((r) => ({ key: r.key, value: r.value, updated_at: r.updatedAt.toISOString() })) };
      },
    },
    delete: {
      key: "delete",
      name: "Delete record",
      description: "Removes the record if it exists.",
      input: z.object({ collection, key }),
      run: async (ctx, i) => ({ deleted: (await core(ctx).db.dataRecord.deleteMany({ where: { workspaceId: ctx.connection.workspaceId, collection: i.collection, key: i.key } })).count > 0 }),
    },
  },
};

// ── E-mail to the team ───────────────────────────────────────────────────────
/** Only to verified members of the workspace: Telzyra's own domain must not be usable for spam. */
export const teamEmail: ConnectorDefinition = {
  ...builtIn,
  id: "email",
  name: "Email",
  description: "Send an email to your workspace members.",
  requiredEnv: ["RESEND_API_KEY", "EMAIL_FROM"],
  test: async () => ({ accountName: "Email" }),
  triggers: {},
  actions: {
    send_to_team: {
      key: "send_to_team",
      name: "Email the team",
      description: "Sends to members with a verified address. To write to customers, use Gmail.",
      input: z.object({ subject: text(200, 1), text: text(20_000, 1), to: z.string().max(254).optional().describe("member@example.com") }),
      async run(ctx, i) {
        const { db, mailer } = core(ctx);
        if (!mailer.enabled) throw new ConnectorError("NOT_CONFIGURED", "E-mail is not configured on this server");
        const ws = await db.workspace.findUniqueOrThrow({ where: { id: ctx.connection.workspaceId }, select: { name: true, memberships: { select: { user: { select: { id: true, email: true, locale: true, emailVerifiedAt: true } } } } } });
        const to = i.to?.trim().toLowerCase();
        const users = ws.memberships.map((m) => m.user).filter((u) => u.emailVerifiedAt && (!to || u.email === to));
        if (!users.length) throw new ConnectorError("VALIDATION", "No workspace member with this verified address");
        let sent = 0;
        for (const u of users) {
          const ok = await mailer.send({ to: u.email, ...renderEmail("message", u.locale, { subject: i.subject, text: i.text, workspace: ws.name }), ...(ctx.idempotencyKey ? { idempotencyKey: `${ctx.idempotencyKey}-${u.id}` } : {}) });
          if (ok) sent++;
        }
        if (!sent) throw new ConnectorError("PROVIDER_UNAVAILABLE", "The e-mail service did not accept the message");
        return { sent };
      },
    },
  },
};
