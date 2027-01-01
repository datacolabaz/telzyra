import request from "supertest";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BillingService } from "../../src/billing/paddle.js";
import { describeConnector, getConnector } from "../../src/integrations/core/registry.js";
import { csvCell } from "../../src/workflows/data.service.js";
import { prisma, resetDb } from "../helpers/db.js";
import { harness, mockServer, signUp, TestMailer, type Agent, type Harness } from "../helpers/integrations.js";

let h: Harness;
let mailer: TestMailer;
let a: Agent;
const settle = async () => void (await Promise.all([...h.services.account.pending]));
const emailOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).email;
const PASSWORD = "correct-horse-1";

beforeAll(() => mockServer.listen({ onUnhandledRequest: (r, print) => (new URL(r.url).hostname === "127.0.0.1" ? undefined : print.error()) }));
afterEach(async () => {
  mockServer.resetHandlers();
  await settle();
});
afterAll(() => mockServer.close());
beforeEach(async () => {
  await resetDb();
  mailer = new TestMailer();
  h = harness({ mailer });
  a = await signUp(h.app);
  await settle();
});

describe("changing the e-mail address", () => {
  const verify = (token: string) => request(h.app).post("/v1/auth/verify-email").send({ token });

  it("needs the password, takes effect only after the link, tells the old address", async () => {
    const old = await emailOf(a.userId);
    expect((await a.post("/v1/account/email", { email: "new@example.com", password: "wrong" })).body.fields.password.code).toBe("auth.wrong_password");
    expect((await a.post("/v1/account/email", { email: old, password: PASSWORD })).body.code).toBe("account.same_email");
    expect((await a.post("/v1/account/email", { email: "New@Example.com", password: PASSWORD })).status).toBe(204);
    await settle();
    expect(await emailOf(a.userId)).toBe(old);
    // A reset link for the old address is open at the same time.
    await request(h.app).post("/v1/auth/forgot-password").send({ email: old });
    await settle();
    const token = mailer.token("new@example.com");
    expect((await verify(token)).status).toBe(204);
    await settle();
    expect((await a.get("/v1/account")).body).toMatchObject({ email: "new@example.com", emailVerified: true });
    expect(mailer.sent.at(-1)).toMatchObject({ to: old, subject: "Your Telzyra email address was changed" });
    expect((await verify(token)).status).toBe(400);
    expect((await request(h.app).post("/v1/auth/reset-password").send({ token: mailer.token(old), password: "another-pass-77" })).status).toBe(400);
  });

  it("a link for the new address cannot reset the password", async () => {
    await a.post("/v1/account/email", { email: "new@example.com", password: PASSWORD });
    await settle();
    expect((await request(h.app).post("/v1/auth/reset-password").send({ token: mailer.token("new@example.com"), password: "another-pass-77" })).status).toBe(400);
  });

  it("does not reveal or take over an address that has an account", async () => {
    const b = await signUp(h.app);
    await settle();
    const taken = await emailOf(b.userId);
    const before = mailer.sent.length;
    expect((await a.post("/v1/account/email", { email: taken, password: PASSWORD })).status).toBe(204);
    await settle();
    expect(mailer.sent.length).toBe(before);
    // Registered between request and click.
    await a.post("/v1/account/email", { email: "late@example.com", password: PASSWORD });
    await settle();
    await prisma.user.update({ where: { id: b.userId }, data: { email: "late@example.com" } });
    expect((await verify(mailer.token("late@example.com"))).body.code).toBe("auth.link_invalid");
    expect(await emailOf(a.userId)).not.toBe("late@example.com");
  });
});

it("logs out one device; not the current one and not someone else's", async () => {
  await request(h.app).post("/v1/auth/login").send({ email: await emailOf(a.userId), password: PASSWORD });
  const b = await signUp(h.app);
  const rows = (await a.get("/v1/account/sessions")).body as Array<{ id: string; current: boolean }>;
  const other = rows.find((r) => !r.current)!.id;
  expect((await b.del(`/v1/account/sessions/${other}`)).status).toBe(404);
  expect((await a.del(`/v1/account/sessions/${rows.find((r) => r.current)!.id}`)).body.code).toBe("account.current_session");
  expect((await a.del(`/v1/account/sessions/${other}`)).status).toBe(204);
  expect((await a.get("/v1/account/sessions")).body).toHaveLength(1);
});

describe("data page", () => {
  const add = (workspaceId: string, key: string, value: object | string, collection = "leads") => prisma.dataRecord.create({ data: { workspaceId, collection, key, value } });

  it("lists, filters and deletes only the workspace's own records", async () => {
    const b = await signUp(h.app);
    await add(a.workspaceId, "Order-1", { amount: 5 });
    await add(a.workspaceId, "x", "y", "other");
    const foreign = await add(b.workspaceId, "secret", "s");
    const all = (await a.get("/v1/data")).body;
    expect(all.collections).toEqual([{ name: "leads", count: 1 }, { name: "other", count: 1 }]);
    expect(all.total).toBe(2);
    const found = (await a.get("/v1/data?collection=leads&search=order")).body;
    expect(found.items.map((i: { key: string }) => i.key)).toEqual(["Order-1"]);
    expect((await a.del(`/v1/data/${foreign.id}`)).status).toBe(404);
    expect((await a.del(`/v1/data/${found.items[0].id}`)).status).toBe(204);
    expect((await a.get("/v1/data")).body.total).toBe(1);
    expect((await request(h.app).get("/v1/data")).status).toBe(401);
  });

  it("exports CSV that a spreadsheet cannot run as a formula", async () => {
    await add(a.workspaceId, "k", '=HYPERLINK("http://x")');
    const res = await a.get("/v1/data/export");
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.text).toContain(`"leads","k","'=HYPERLINK(""http://x"")"`);
    expect([csvCell("-5"), csvCell("+994501234567"), csvCell("-1+cmd")]).toEqual(['"-5"', '"+994501234567"', `"'-1+cmd"`]);
  });
});

describe("token connections for OAuth apps", () => {
  const connect = (connector: string, secret: string) => a.post("/v1/connections", { connector, secret });

  it("Notion: works with the customer's own token, offers only triggers that can work", async () => {
    const info = describeConnector(getConnector("notion")!);
    expect(info).toMatchObject({ configured: true, auth: { type: "api_key", label: "Notion API token" } });
    expect(info.triggers.map((t) => t.key)).toEqual(["updated_pages_polling"]);
    let auth: string | null = null;
    mockServer.use(http.get("https://api.notion.com/v1/users/me", ({ request: r }) => { auth = r.headers.get("authorization"); return HttpResponse.json({ id: "bot-1", bot: { workspace_name: "Acme" } }); }));
    const first = await connect("notion", "ntn_secret_value");
    expect(first.body).toMatchObject({ displayName: "Acme", authType: "API_KEY", status: "ACTIVE" });
    expect(auth).toBe("Bearer ntn_secret_value");
    expect(JSON.stringify(first.body)).not.toContain("ntn_secret_value");
    expect((await connect("notion", "ntn_rotated")).body.id).toBe(first.body.id); // same account: updated, not duplicated
    expect((await a.post(`/v1/connections/${first.body.id}/disconnect`)).status).toBe(200);
  });

  it("HubSpot: checks the CRM permission and survives a missing account endpoint", async () => {
    mockServer.use(http.get("https://api.hubapi.com/crm/v3/objects/contacts", () => HttpResponse.json({ results: [] })), http.get("https://api.hubapi.com/account-info/v3/details", () => HttpResponse.json({}, { status: 404 })));
    expect((await connect("hubspot", "pat-eu1-x")).body).toMatchObject({ displayName: "HubSpot", authType: "API_KEY" });
    mockServer.use(http.get("https://api.hubapi.com/crm/v3/objects/contacts", () => HttpResponse.json({ category: "MISSING_SCOPES" }, { status: 403 })));
    expect((await connect("hubspot", "pat-eu1-y")).body).toMatchObject({ code: "connection.invalid_credentials", providerCode: "PERMISSION_DENIED" });
  });

  it("Slack: an event trigger cannot be activated with a token", async () => {
    mockServer.use(http.post("https://slack.com/api/auth.test", () => HttpResponse.json({ ok: true, team_id: "T1", team: "Acme" })));
    const conn = (await connect("slack", "xoxb-1")).body;
    const wf = await a.post("/v1/workflows", { name: "W", definition: { trigger: { connector: "slack", trigger: "new_message", connectionId: conn.id, config: {} }, steps: [{ id: "s", connector: "data_store", action: "set", input: { key: "k", value: "v" } }] } });
    expect((await a.post(`/v1/workflows/${wf.body.id}/activate`)).body.code).toBe("workflow.trigger_needs_oauth");
  });
});

it("a polling trigger that keeps failing is shown and reported once; it clears when it works again", async () => {
  await prisma.user.updateMany({ data: { emailVerifiedAt: new Date() } });
  const me = http.get("https://api.notion.com/v1/users/me", () => HttpResponse.json({ id: "bot-1", bot: { workspace_name: "Acme" } }));
  mockServer.use(me);
  const conn = (await a.post("/v1/connections", { connector: "notion", secret: "ntn_x" })).body;
  const wf = (await a.post("/v1/workflows", { name: "Notion watch", definition: { trigger: { connector: "notion", trigger: "updated_pages_polling", connectionId: conn.id, config: {} }, steps: [{ id: "s", connector: "data_store", action: "set", input: { key: "k", value: "v" } }] } })).body;
  expect((await a.post(`/v1/workflows/${wf.id}/activate`)).status).toBe(200);
  const detail = async () => (await a.get(`/v1/workflows/${wf.id}`)).body;
  mailer.sent.length = 0;
  mockServer.use(http.all("https://api.notion.com/*", () => HttpResponse.json({ code: "validation_error", message: "bad" }, { status: 400 })));
  await h.services.poller.poll(wf.id);
  expect((await detail()).triggerError).toBe("VALIDATION");
  expect(await prisma.notification.count()).toBe(0); // one failure may be a hiccup
  await h.services.poller.poll(wf.id);
  await h.services.poller.poll(wf.id);
  expect((await prisma.notification.findMany()).map((n) => [n.type, n.data])).toEqual([["trigger.failed", { workflowId: wf.id, workflow: "Notion watch", app: "Notion", code: "VALIDATION" }]]);
  expect(mailer.sent.map((m) => m.subject)).toEqual(["Workflow cannot check for new events: Notion watch"]);
  expect((await a.get("/v1/workflows")).body[0].triggerError).toBe("VALIDATION");
  mockServer.resetHandlers();
  mockServer.use(http.all("https://api.notion.com/*", () => HttpResponse.json({ results: [], next_cursor: null, has_more: false })));
  await h.services.poller.poll(wf.id);
  expect((await detail()).triggerError).toBeNull();
});

it("an active schedule shows its next run; a paused one does not", async () => {
  const wf = (await a.post("/v1/workflows", { name: "S", definition: { trigger: { connector: "schedule", trigger: "on_schedule", config: { frequency: "daily" } }, steps: [{ id: "s", connector: "data_store", action: "set", input: { key: "k", value: "v" } }] } })).body;
  await a.post(`/v1/workflows/${wf.id}/activate`);
  expect(Date.parse((await a.get(`/v1/workflows/${wf.id}`)).body.nextRunAt)).toBeGreaterThan(Date.now());
  await a.post(`/v1/workflows/${wf.id}/pause`);
  expect((await a.get(`/v1/workflows/${wf.id}`)).body.nextRunAt).toBeNull();
});

it("Telegram: commands can be ignored", () => {
  const t = getConnector("telegram")!.triggers.new_message!;
  const event = (text: string) => ({ trigger: "new_message", id: "1", data: { text, chat: { id: 1 } } });
  expect(t.matches!(event("/start"), {})).toBe(true);
  expect(t.matches!(event("/start"), { ignore_commands: true })).toBe(false);
  expect(t.matches!(event("salam"), { ignore_commands: true })).toBe(true);
});

it("sandbox payments on the production server are open only to confirmed test accounts", async () => {
  const cfg = { apiKey: "k", webhookSecret: "s", prices: { starter: { month: "pri_1" } } };
  const email = await emailOf(a.userId);
  const ctx = { userId: a.userId, workspaceId: a.workspaceId, role: "OWNER", sessionId: "x" } as never;
  const billing = (testers: string[] | null) => new BillingService(prisma, h.services.audit, h.services.notifications, cfg, testers);
  expect((await billing([]).status(a.workspaceId, a.userId)).enabled).toBe(false);
  await expect(billing([]).checkout(ctx, "starter", "month")).rejects.toMatchObject({ code: "billing.not_configured" });
  expect((await billing([email]).status(a.workspaceId, a.userId)).enabled).toBe(false); // address not confirmed
  await prisma.user.updateMany({ data: { emailVerifiedAt: new Date() } });
  expect((await billing([email]).status(a.workspaceId, a.userId)).enabled).toBe(true);
  expect((await billing(null).status(a.workspaceId, a.userId)).enabled).toBe(true);
});
