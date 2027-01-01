import { expect, type Page } from "@playwright/test";

export const CONTROL = process.env.E2E_CONTROL_URL ?? "http://localhost:4999";
export const API = process.env.E2E_API_URL ?? "http://localhost:4000";
/** Fake bot token in the real format; accepted only by the E2E fake Telegram API. */
export const BOT_TOKEN = "7000001234:AAE2e-fake-token-for-tests-only_x";
export const SHEET_ID = "1E2eSheetLeads000000";

export async function control<T = Record<string, unknown>>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${CONTROL}${path}`, { method: body === undefined && path === "/state" ? "GET" : "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return (await res.json()) as T;
}

export async function registerUser(page: Page, label: string) {
  const email = `${label}.${Date.now()}@example.com`;
  await page.goto("/register");
  await page.getByLabel("Full name").fill(`E2E ${label}`);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery-1");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  return email;
}

/** Google consent cannot be automated (and must not be bypassed for real accounts). In E2E the
 * provider is fake: the consent page is replaced by an immediate redirect back with a one-time code. */
export type GoogleAccount = { sub: string; email: string; name: string };
export async function fakeGoogleConsent(page: Page, account: GoogleAccount | "cancel" = { sub: "e2e-google-sub", email: "sheets.e2e@example.com", name: "E2E" }) {
  const answer = async (authorizeUrl: string) => {
    const url = new URL(authorizeUrl);
    const back = new URL(url.searchParams.get("redirect_uri")!);
    back.searchParams.set("state", url.searchParams.get("state")!);
    if (account === "cancel") back.searchParams.set("error", "access_denied");
    else {
      const { code } = await control<{ code: string }>("/google/code", { ...account, nonce: url.searchParams.get("nonce") });
      back.searchParams.set("code", code);
      back.searchParams.set("scope", url.searchParams.get("scope")!);
    }
    return back.toString();
  };
  const START = "**/v1/auth/google/start**";
  await page.unroute("https://accounts.google.com/**");
  await page.unroute(START);
  // Opened by the page itself (connections, Settings).
  await page.route("https://accounts.google.com/**", async (route) => route.fulfill({ status: 302, headers: { Location: await answer(route.request().url()) } }));
  // Sign-in reaches Google through a redirect of the API, which page.route cannot intercept: replace its target.
  await page.route(START, async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    await route.fulfill({ response, headers: { ...response.headers(), location: await answer(response.headers().location!) } });
  });
}

/** Buys a plan through the app: fake Paddle checkout, then the signed webhook. */
export async function buyPlan(page: Page, plan: string) {
  await page.route("https://cdn.paddle.com/**", (r) =>
    r.fulfill({ contentType: "text/javascript", body: "window.Paddle={Environment:{set(){}},Initialize(o){setTimeout(()=>o.eventCallback({name:'checkout.completed'}),300)}}" }));
  await page.goto("/dashboard/billing");
  await expect(page.getByTestId("current-plan")).toContainText("Free");
  await page.getByRole("button", { name: `Choose ${plan}` }).click();
  await expect(page).toHaveURL(/\/pay\?_ptxn=txn_/);
  const id = new URL(page.url()).searchParams.get("_ptxn");
  await expect(page).toHaveURL(/\/dashboard\/billing$/);
  await expect(page.getByTestId("current-plan")).toContainText("Free"); // nothing changes before the webhook
  expect(await control("/paddle/complete", { id })).toEqual({ status: 200 });
  await page.reload();
  await expect(page.getByTestId("current-plan")).toContainText(plan);
}
