import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db.js";
import { harness, signUp, TestMailer, type Harness } from "../helpers/integrations.js";

let h: Harness;
let mailer: TestMailer;
const settle = () => Promise.all([...h.services.account.pending]);
const emailOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).email;
const login = (email: string, password: string) => request(h.app).post("/v1/auth/login").send({ email, password });

afterEach(settle);
beforeEach(async () => {
  await resetDb();
  mailer = new TestMailer();
  h = harness({ mailer });
});

describe("email verification", () => {
  it("sends a link after sign-up; the link works once", async () => {
    const a = await signUp(h.app);
    await settle();
    const token = mailer.token(await emailOf(a.userId));
    expect((await a.get("/v1/account")).body.emailVerified).toBe(false);
    expect((await request(h.app).post("/v1/auth/verify-email").send({ token })).status).toBe(204);
    expect((await a.get("/v1/account")).body.emailVerified).toBe(true);
    const again = await request(h.app).post("/v1/auth/verify-email").send({ token });
    expect([again.status, again.body.code]).toEqual([400, "auth.link_invalid"]);
  });

  it("stores only a hash of the token", async () => {
    const a = await signUp(h.app);
    await settle();
    const token = mailer.token(await emailOf(a.userId));
    expect(JSON.stringify(await prisma.authToken.findMany())).not.toContain(token);
  });
});

describe("password reset", () => {
  it("changes the password, logs out every session and cannot be replayed", async () => {
    const a = await signUp(h.app);
    const email = await emailOf(a.userId);
    expect((await request(h.app).post("/v1/auth/forgot-password").send({ email })).status).toBe(204);
    await settle();
    const token = mailer.token(email);
    const reset = (password: string) => request(h.app).post("/v1/auth/reset-password").send({ token, password });
    expect((await reset("short")).status).toBe(400); // a rejected password does not use up the link
    expect((await reset("brand-new-pass-9")).status).toBe(204);
    expect((await a.get("/v1/account")).status).toBe(401);
    expect((await login(email, "correct-horse-1")).status).toBe(401);
    expect((await login(email, "brand-new-pass-9")).status).toBe(200);
    expect((await reset("another-pass-10")).status).toBe(400);
  });

  it("writes in the language of the page; an unknown language falls back to the account's", async () => {
    const a = await signUp(h.app);
    const email = await emailOf(a.userId);
    const forgot = async (locale?: string) => {
      expect((await request(h.app).post("/v1/auth/forgot-password").send({ email, locale })).status).toBe(204);
      await settle();
      return mailer.sent.at(-1)!;
    };
    expect((await forgot("xx")).subject).toBe("Reset your Telzyra password");
    const mail = await forgot("az");
    expect(mail.subject).toBe("Telzyra şifrənizi bərpa edin");
    expect(mail.text).toContain("/az/reset-password#token=");
    expect((await request(h.app).post("/v1/auth/reset-password").send({ token: mailer.token(email), password: "brand-new-pass-9", locale: "az" })).status).toBe(204);
    await settle();
    expect(mailer.sent.at(-1)!.subject).toBe("Telzyra şifrəniz dəyişdirildi");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: a.userId } })).locale).toBe("en");
  });

  it("answers the same for unknown addresses and sends nothing", async () => {
    const res = await request(h.app).post("/v1/auth/forgot-password").send({ email: "nobody@example.com" });
    await settle();
    expect(res.status).toBe(204);
    expect(mailer.sent).toHaveLength(0);
  });

  it("rejects expired links and links of the other kind", async () => {
    const a = await signUp(h.app);
    const email = await emailOf(a.userId);
    await settle();
    expect((await request(h.app).post("/v1/auth/reset-password").send({ token: mailer.token(email), password: "brand-new-pass-9" })).status).toBe(400);
    await request(h.app).post("/v1/auth/forgot-password").send({ email });
    await settle();
    await prisma.authToken.updateMany({ data: { expiresAt: new Date(0) } });
    expect((await request(h.app).post("/v1/auth/reset-password").send({ token: mailer.token(email), password: "brand-new-pass-9" })).status).toBe(400);
  });

  it("limits the number of links per account", async () => {
    const a = await signUp(h.app);
    const email = await emailOf(a.userId);
    for (let i = 0; i < 8; i++) {
      await request(h.app).post("/v1/auth/forgot-password").send({ email });
      await settle();
    }
    expect(await prisma.authToken.count({ where: { purpose: "PASSWORD_RESET" } })).toBe(5);
  });

  it("says so when e-mail is not configured", async () => {
    h = harness();
    expect((await request(h.app).post("/v1/auth/forgot-password").send({ email: "a@example.com" })).status).toBe(503);
  });
});

describe("account settings", () => {
  it("updates the profile and ignores unknown fields", async () => {
    const a = await signUp(h.app);
    const res = await a.patch("/v1/account", { name: "Yeni Ad", locale: "az", emailNotifications: false, emailVerifiedAt: "2020-01-01", email: "x@y.z" });
    expect(res.body).toMatchObject({ name: "Yeni Ad", locale: "az", emailNotifications: false, emailVerified: false, email: await emailOf(a.userId) });
  });

  it("changes the password only with the current one and keeps this session", async () => {
    const a = await signUp(h.app);
    const email = await emailOf(a.userId);
    const other = await login(email, "correct-horse-1");
    expect(other.status).toBe(200);
    expect((await a.post("/v1/account/password", { currentPassword: "wrong", password: "brand-new-pass-9" })).status).toBe(400);
    expect((await a.post("/v1/account/password", { currentPassword: "correct-horse-1", password: "brand-new-pass-9" })).status).toBe(204);
    const sessions = (await a.get("/v1/account/sessions")).body;
    expect(sessions).toHaveLength(1);
    expect(sessions[0].current).toBe(true);
  });

  it("needs the CSRF header", async () => {
    const a = await signUp(h.app);
    expect((await request(h.app).patch("/v1/account").set("Cookie", a.cookie).send({ name: "Hacker" })).status).toBe(403);
  });

  it("deletes the account together with its own workspace only", async () => {
    const a = await signUp(h.app);
    const b = await signUp(h.app);
    expect((await a.post("/v1/account/delete", { confirm: "wrong" })).status).toBe(400);
    expect((await a.post("/v1/account/delete", { confirm: "correct-horse-1" })).status).toBe(204);
    expect(await prisma.user.count()).toBe(1);
    expect((await prisma.workspace.findMany()).map((w) => w.id)).toEqual([b.workspaceId]);
  });
});

describe("team", () => {
  async function team() {
    const a = await signUp(h.app, "owner");
    const b = await signUp(h.app, "member");
    await prisma.user.updateMany({ data: { emailVerifiedAt: new Date() } });
    await prisma.workspace.update({ where: { id: a.workspaceId }, data: { plan: "pro" } }); // 3 members
    return { a, b, bEmail: await emailOf(b.userId) };
  }

  it("invites, accepts, changes roles and removes", async () => {
    const { a, b, bEmail } = await team();
    expect((await a.post("/v1/workspace/invitations", { email: bEmail, role: "MEMBER" })).status).toBe(204);
    expect(mailer.sent.at(-1)!.to).toBe(bEmail);
    const [inv] = (await b.get("/v1/invitations")).body;
    expect((await b.post(`/v1/invitations/${inv.id}/accept`)).status).toBe(204);
    const ws = (await b.get("/v1/workspace")).body;
    expect([ws.id, ws.role, ws.invitations]).toEqual([a.workspaceId, "MEMBER", []]);
    const members = (await a.get("/v1/workspace")).body.members as Array<{ id: string; you: boolean }>;
    const bRow = members.find((m) => !m.you)!.id;
    const aRow = members.find((m) => m.you)!.id;
    expect((await b.patch("/v1/workspace", { name: "Mine now" })).status).toBe(403);
    expect((await b.del(`/v1/workspace/members/${aRow}`)).status).toBe(403);
    expect((await b.post("/v1/billing/checkout", { plan: "pro", interval: "month" })).status).toBe(403);
    expect((await a.del(`/v1/workspace/members/${aRow}`)).body.code).toBe("member.last_owner");
    expect((await a.post("/v1/account/delete", { confirm: "correct-horse-1" })).body.code).toBe("account.only_owner");
    expect((await a.patch(`/v1/workspace/members/${bRow}`, { role: "ADMIN" })).status).toBe(204);
    expect((await a.del(`/v1/workspace/members/${bRow}`)).status).toBe(204);
    expect((await b.get("/v1/workspace")).body.id).toBe(b.workspaceId); // moved back to their own
  });

  it("an invitation cannot be used by another user or an unconfirmed address", async () => {
    const { a, b, bEmail } = await team();
    const c = await signUp(h.app, "stranger");
    await a.post("/v1/workspace/invitations", { email: bEmail });
    const { id } = await prisma.invitation.findFirstOrThrow();
    expect((await c.post(`/v1/invitations/${id}/accept`)).status).toBe(404);
    await prisma.user.update({ where: { id: b.userId }, data: { emailVerifiedAt: null } });
    expect((await b.post(`/v1/invitations/${id}/accept`)).status).toBe(404);
  });

  it("respects the plan's member limit", async () => {
    const { a, bEmail } = await team();
    await prisma.workspace.update({ where: { id: a.workspaceId }, data: { plan: "free" } });
    const res = await a.post("/v1/workspace/invitations", { email: bEmail });
    expect([res.status, res.body.code]).toEqual([402, "plan.member_limit"]);
  });

  it("does not switch to a workspace of someone else", async () => {
    const { a, b } = await team();
    expect((await b.post("/v1/workspace/switch", { workspaceId: a.workspaceId })).status).toBe(404);
  });
});
