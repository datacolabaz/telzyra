import { http, HttpResponse } from "msw";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { GOOGLE_LINK_COOKIE, GOOGLE_LOGIN_COOKIE, GoogleLoginService } from "../../src/auth/google-login.js";
import { cipher } from "../../src/db/client.js";
import { prisma, resetDb } from "../helpers/db.js";
import { mockServer } from "../helpers/integrations.js";

/**
 * "Continue with Google" — Google's token endpoint is mocked (msw); everything on the
 * Telzyra side (state cookie, account matching, sessions, redirects) runs for real against Postgres.
 */

let app = createApp({ db: prisma, rateLimitMax: 50 });
const PROFILE = { sub: "google-sub-123", email: "Telman@Gmail.com", email_verified: true, name: "Telman Abdulla" };
let tokenRequests: URLSearchParams[] = [];
/** Nonce of the last /start; Google copies it into the ID token. */
let nonce = "";

const idToken = (claims: Record<string, unknown>) => ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
const claims = (over: Record<string, unknown> = {}) => ({ iss: "https://accounts.google.com", aud: "test-google-client", exp: Math.floor(Date.now() / 1000) + 3600, nonce, ...PROFILE, ...over });

function useGoogle(over: Record<string, unknown> = {}, tokenStatus = 200) {
  mockServer.use(
    http.post("https://oauth2.googleapis.com/token", async ({ request }) => {
      tokenRequests.push(new URLSearchParams(await request.text()));
      return tokenStatus === 200 ? HttpResponse.json({ access_token: "ya29.test", id_token: idToken(claims(over)), expires_in: 3600 }) : HttpResponse.json({ error: "invalid_grant" }, { status: tokenStatus });
    }),
  );
}

const cookies = (res: request.Response) => ([] as string[]).concat(res.headers["set-cookie"] ?? []);
const cookie = (res: request.Response, name: string) => cookies(res).find((c) => c.startsWith(`${name}=`))?.split(";")[0];

/** Runs /start and returns the state Google would echo back plus the browser's state cookie. */
async function start(locale = "az") {
  const res = await request(app).get(`/v1/auth/google/start?locale=${locale}`);
  expect(res.status).toBe(302);
  const url = new URL(res.headers.location);
  nonce = url.searchParams.get("nonce")!;
  return { url, state: url.searchParams.get("state")!, stateCookie: cookie(res, GOOGLE_LOGIN_COOKIE)! };
}

async function callback(params: Record<string, string>, stateCookie?: string) {
  const req = request(app).get(`/v1/auth/google/callback?${new URLSearchParams(params)}`);
  return stateCookie ? req.set("Cookie", stateCookie) : req;
}

const PASSWORD = "correct-horse-1";
/** Registers a password account and returns its id, session cookie and CSRF token. */
async function register(email = "telman@gmail.com") {
  const res = await request(app).post("/v1/auth/register").send({ name: "Telman", email, password: PASSWORD });
  expect(res.status).toBe(201);
  return { id: res.body.user.id as string, session: cookie(res, "tz_session")!, csrf: res.body.csrfToken as string };
}
/** A complete sign-in with Google up to the redirect back to the app. */
async function signIn(locale = "en") {
  const s = await start(locale);
  return callback({ code: "c1", state: s.state }, s.stateCookie);
}
const as = (u: { session: string; csrf: string }, path: string, body: object) => request(app).post(path).set("Cookie", u.session).set("x-csrf-token", u.csrf).send(body);

beforeAll(() => mockServer.listen({ onUnhandledRequest: "error" }));
afterEach(() => mockServer.resetHandlers());
afterAll(() => mockServer.close());
beforeEach(async () => {
  await resetDb();
  app = createApp({ db: prisma, rateLimitMax: 50 });
  tokenRequests = [];
});

describe("GET /v1/auth/providers", () => {
  it("reports Google sign-in as available when the client is configured", async () => {
    const res = await request(app).get("/v1/auth/providers");
    expect(res.body).toEqual({ google: true, email: false });
  });
});

describe("Continue with Google", () => {
  it("start: redirects to Google with PKCE, minimal scopes and an HttpOnly state cookie", async () => {
    const { url, stateCookie } = await start();
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe("https://api.test.telzyra.local/v1/auth/google/callback");
    expect(stateCookie).toBeTruthy();
    expect(stateCookie).not.toContain(url.searchParams.get("state")); // encrypted, not the raw state
  });

  it("new user: creates a verified, password-less account + workspace and signs in", async () => {
    useGoogle();
    const { state, stateCookie } = await start("az");
    const res = await callback({ code: "c1", state }, stateCookie);

    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("http://localhost:3000/az/dashboard");
    expect(cookie(res, "tz_session")).toBeTruthy();
    expect(tokenRequests[0]!.get("code_verifier")).toBeTruthy();

    const user = await prisma.user.findUniqueOrThrow({ where: { email: "telman@gmail.com" }, include: { identities: true } });
    expect(user.passwordHash).toBeNull();
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(user.locale).toBe("az");
    expect(user.identities).toMatchObject([{ provider: "google", subject: "google-sub-123" }]);
    expect(await prisma.membership.count({ where: { userId: user.id, role: "OWNER" } })).toBe(1);

    // The session works for the API, and nothing from Google is stored.
    const me = await request(app).get("/v1/auth/me").set("Cookie", cookie(res, "tz_session")!);
    expect(me.body.user).toMatchObject({ email: "telman@gmail.com", emailVerified: true });
    expect(JSON.stringify(await prisma.user.findMany())).not.toContain("ya29.test");
  });

  it("returning user: the dashboard opens in the language of the login page, the account language stays", async () => {
    useGoogle();
    await signIn("en");
    expect((await signIn("az")).headers.location).toBe("http://localhost:3000/az/dashboard");
    expect((await prisma.user.findFirstOrThrow()).locale).toBe("en");
  });

  it("returning user: signs into the same account, no duplicates", async () => {
    useGoogle();
    let s = await start();
    await callback({ code: "c1", state: s.state }, s.stateCookie);
    s = await start();
    const res = await callback({ code: "c2", state: s.state }, s.stateCookie);
    expect(res.status).toBe(303);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.workspace.count()).toBe(1);
  });

  it.each([true, false])("existing password account (email verified: %s): the same email alone links nothing", async (verified) => {
    const reg = await register();
    if (verified) await prisma.user.update({ where: { id: reg.id }, data: { emailVerifiedAt: new Date() } });
    useGoogle();
    const res = await signIn("az");
    expect(res.headers.location).toBe("http://localhost:3000/az/login?google=link");
    expect(cookie(res, "tz_session")).toBeUndefined();
    expect(cookie(res, GOOGLE_LINK_COOKIE)).toBeTruthy();
    expect(await prisma.userIdentity.count()).toBe(0);
    expect(await prisma.user.count()).toBe(1);
    // The account is untouched: password and sessions still work.
    expect((await request(app).get("/v1/auth/me").set("Cookie", reg.session)).status).toBe(200);
    expect((await request(app).post("/v1/auth/login").send({ email: "telman@gmail.com", password: PASSWORD })).status).toBe(200);
  });

  it("links after the right password, then Google signs in directly and the password keeps working", async () => {
    const reg = await register();
    useGoogle();
    const link = cookie(await signIn(), GOOGLE_LINK_COOKIE)!;
    expect((await request(app).get("/v1/auth/google/link").set("Cookie", link)).body).toEqual({ email: "telman@gmail.com" });

    const wrong = await request(app).post("/v1/auth/google/link").set("Cookie", link).send({ password: "wrong-pass-1" });
    expect(wrong.status).toBe(400);
    expect(wrong.body.fields.password.code).toBe("auth.wrong_password");
    expect(await prisma.userIdentity.count()).toBe(0);

    const ok = await request(app).post("/v1/auth/google/link").set("Cookie", link).send({ password: PASSWORD });
    expect(ok.status).toBe(204);
    const me = await request(app).get("/v1/auth/me").set("Cookie", cookie(ok, "tz_session")!);
    expect(me.body.user).toMatchObject({ id: reg.id, emailVerified: true });

    expect((await signIn()).headers.location).toBe("http://localhost:3000/dashboard");
    expect((await request(app).post("/v1/auth/login").send({ email: "telman@gmail.com", password: PASSWORD })).status).toBe(200);
    expect(await prisma.user.count()).toBe(1);
  });

  it("a link needs the cookie from the Google sign-in; a forged one is refused", async () => {
    await register();
    expect((await request(app).get("/v1/auth/google/link")).status).toBe(404);
    for (const c of ["", `${GOOGLE_LINK_COOKIE}=forged`]) {
      const res = await request(app).post("/v1/auth/google/link").set("Cookie", c).send({ password: PASSWORD });
      expect(res.body.code).toBe("google_invalid_state");
    }
    expect(await prisma.userIdentity.count()).toBe(0);
  });

  it("another Google account with the email of a Google-only account is refused", async () => {
    useGoogle();
    await signIn();
    useGoogle({ sub: "other-google-sub" });
    const res = await signIn();
    expect(res.headers.location).toBe("http://localhost:3000/login?error=google_account_conflict");
    expect(await prisma.userIdentity.count()).toBe(1);
  });

  it("the Google account stays linked when its email address changes", async () => {
    useGoogle();
    await signIn();
    useGoogle({ email: "renamed@gmail.com" });
    expect((await signIn()).headers.location).toBe("http://localhost:3000/dashboard");
    expect(await prisma.user.count()).toBe(1);
  });

  it("two first sign-ins at the same moment create one account", async () => {
    useGoogle();
    const profile = { sub: "google-sub-123", email: "telman@gmail.com", name: "Telman" };
    const service = new GoogleLoginService(prisma, cipher);
    const results = await Promise.all([1, 2, 3].map(() => service.resolveAccount(profile, { locale: "en" })));
    expect(new Set(results.map((r) => ("user" in r ? r.user.id : "pending"))).size).toBe(1);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.workspace.count()).toBe(1);
  });

  it("log out ends the session; signing in again opens a new one", async () => {
    useGoogle();
    const session = cookie(await signIn(), "tz_session")!;
    const me = await request(app).get("/v1/auth/me").set("Cookie", session);
    expect((await as({ session, csrf: me.body.csrfToken }, "/v1/auth/logout", {})).status).toBe(204);
    expect((await request(app).get("/v1/auth/me").set("Cookie", session)).status).toBe(401);
    const again = cookie(await signIn(), "tz_session")!;
    expect(again).not.toBe(session);
    expect((await request(app).get("/v1/auth/me").set("Cookie", again)).status).toBe(200);
  });

  it("password login for a Google-only account fails like a wrong password", async () => {
    useGoogle();
    const s = await start();
    await callback({ code: "c1", state: s.state }, s.stateCookie);
    const res = await request(app).post("/v1/auth/login").send({ email: "telman@gmail.com", password: "anything-123" });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("auth.invalid_credentials");
  });

  it("rejects a callback without the state cookie (CSRF / login injection)", async () => {
    useGoogle();
    const { state } = await start();
    const res = await callback({ code: "c1", state });
    expect(res.headers.location).toBe("http://localhost:3000/login?error=google_invalid_state");
    expect(tokenRequests).toHaveLength(0);
    expect(await prisma.user.count()).toBe(0);
  });

  it("rejects a state that does not match the cookie", async () => {
    useGoogle();
    const { stateCookie } = await start();
    const res = await callback({ code: "c1", state: "forged" }, stateCookie);
    expect(res.headers.location).toContain("error=google_invalid_state");
    expect(tokenRequests).toHaveLength(0);
  });

  it("rejects an email Google has not verified", async () => {
    useGoogle({ email_verified: false });
    const s = await start("en");
    const res = await callback({ code: "c1", state: s.state }, s.stateCookie);
    expect(res.headers.location).toBe("http://localhost:3000/login?error=google_email_unverified");
    expect(await prisma.user.count()).toBe(0);
  });

  it("user cancelled on Google → back to login with google_denied", async () => {
    const s = await start("ru");
    const res = await callback({ error: "access_denied", state: s.state }, s.stateCookie);
    expect(res.headers.location).toBe("http://localhost:3000/ru/login?error=google_denied");
  });

  it("never redirects off-site through the locale parameter (open redirect)", async () => {
    const saved = process.env.GOOGLE_CLIENT_ID;
    const res = await request(app).get("/v1/auth/google/start?locale=%2Fevil.example");
    const target = new URL(res.headers.location);
    expect(["accounts.google.com", "localhost"]).toContain(target.hostname);
    expect(process.env.GOOGLE_CLIENT_ID).toBe(saved);
  });

  it("token exchange failure → google_exchange_failed, no account", async () => {
    useGoogle({}, 400);
    const s = await start("en");
    const res = await callback({ code: "bad", state: s.state }, s.stateCookie);
    expect(res.headers.location).toBe("http://localhost:3000/login?error=google_exchange_failed");
    expect(await prisma.user.count()).toBe(0);
  });

  it.each([
    ["another client", { aud: "someone-else" }],
    ["another issuer", { iss: "https://evil.example" }],
    ["another sign-in (nonce)", { nonce: "replayed" }],
    ["the past", { exp: 1000 }],
  ])("rejects an ID token from %s", async (_name, over) => {
    useGoogle(over);
    expect((await signIn()).headers.location).toBe("http://localhost:3000/login?error=google_exchange_failed");
    expect(await prisma.user.count()).toBe(0);
  });
});

describe("Google in Settings", () => {
  /** Starts "connect" for a signed-in user and returns what the callback needs. */
  async function connect(u: { session: string; csrf: string }, password = PASSWORD) {
    const res = await as(u, "/v1/auth/google/connect", { password, locale: "ru" });
    if (res.status !== 200) return { res };
    const url = new URL(res.body.url);
    nonce = url.searchParams.get("nonce")!;
    return { res, state: url.searchParams.get("state")!, stateCookie: cookie(res, GOOGLE_LOGIN_COOKIE)! };
  }

  it("connects a Google account with a different email after the password", async () => {
    const u = await register("work@company.az");
    expect((await connect(u, "wrong-pass-1")).res.body.fields.password.code).toBe("auth.wrong_password");
    useGoogle();
    const c = await connect(u);
    const res = await callback({ code: "c1", state: c.state! }, `${c.stateCookie}; ${u.session}`);
    expect(res.headers.location).toBe("http://localhost:3000/ru/dashboard/settings?google=connected");
    const account = await request(app).get("/v1/account").set("Cookie", u.session);
    expect(account.body).toMatchObject({ email: "work@company.az", googleEmail: "telman@gmail.com", signInWith: ["google"] });
    expect((await signIn()).headers.location).toBe("http://localhost:3000/dashboard");
    expect(await prisma.user.count()).toBe(1);
  });

  it("needs a session, a CSRF token, and the same session on the way back", async () => {
    const u = await register("work@company.az");
    expect((await request(app).post("/v1/auth/google/connect").send({ password: PASSWORD })).status).toBe(401);
    expect((await as({ ...u, csrf: "x" }, "/v1/auth/google/connect", { password: PASSWORD })).status).toBe(403);
    expect((await as({ ...u, csrf: "x" }, "/v1/auth/google/disconnect", { password: PASSWORD })).status).toBe(403);
    useGoogle();
    const other = await register("other@company.az");
    for (const session of ["", `; ${other.session}`]) {
      const c = await connect(u);
      const res = await callback({ code: "c1", state: c.state! }, `${c.stateCookie}${session}`);
      expect(res.headers.location).toBe("http://localhost:3000/ru/dashboard/settings?error=google_invalid_state");
    }
    expect(await prisma.userIdentity.count()).toBe(0);
  });

  it("refuses a Google account that belongs to another user", async () => {
    useGoogle();
    await signIn();
    const u = await register("work@company.az");
    const c = await connect(u);
    const res = await callback({ code: "c1", state: c.state! }, `${c.stateCookie}; ${u.session}`);
    expect(res.headers.location).toContain("error=google_already_linked");
  });

  it("disconnect: needs the password, ends other sessions, and Google no longer signs in to the account", async () => {
    const u = await register();
    useGoogle();
    const link = cookie(await signIn(), GOOGLE_LINK_COOKIE)!;
    const viaGoogle = cookie(await request(app).post("/v1/auth/google/link").set("Cookie", link).send({ password: PASSWORD }), "tz_session")!;

    expect((await as(u, "/v1/auth/google/disconnect", { password: "wrong-pass-1" })).status).toBe(400);
    expect((await as(u, "/v1/auth/google/disconnect", { password: PASSWORD })).status).toBe(204);
    expect((await request(app).get("/v1/auth/me").set("Cookie", viaGoogle)).status).toBe(401);
    expect((await request(app).get("/v1/auth/me").set("Cookie", u.session)).status).toBe(200);
    expect((await signIn()).headers.location).toBe("http://localhost:3000/login?google=link");
  });

  it("a Google-only account cannot disconnect and lock itself out", async () => {
    useGoogle();
    const session = cookie(await signIn(), "tz_session")!;
    const me = await request(app).get("/v1/auth/me").set("Cookie", session);
    const res = await as({ session, csrf: me.body.csrfToken }, "/v1/auth/google/disconnect", { password: "anything-1" });
    expect(res.body.code).toBe("account.no_password");
    expect(await prisma.userIdentity.count()).toBe(1);
  });
});
