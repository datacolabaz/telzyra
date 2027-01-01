import { expect, test, type Page } from "@playwright/test";
import { fakeGoogleConsent, registerUser } from "./helpers";

/** "Continue with Google" in the browser: sign-up, sign-in, linking, cancelling, disconnecting, phones. */
test.describe.configure({ mode: "serial" });

const run = Date.now();
const PASSWORD = "correct-horse-battery-1"; // registerUser
const BUTTON = { en: "Continue with Google", az: "Google ilə davam et", ru: "Продолжить с Google", tr: "Google ile devam et" };
const newUser = { sub: `new-${run}`, email: `google.new.${run}@example.com`, name: "Aygün Əliyeva" };

let page: Page;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});
test.afterAll(async () => page.close());

const logout = async () => {
  await page.context().clearCookies({ name: "TELZYRA_LOCALE" });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Log out" }).first().click();
  await expect(page).toHaveURL(/\/login|\/$/);
};
const useGoogle = (path: string, name: string) => page.goto(path).then(() => page.getByRole("link", { name }).click());

test("new user signs up from /az/register and lands on the dashboard", async () => {
  await fakeGoogleConsent(page, newUser);
  await useGoogle("/az/register", BUTTON.az);
  await expect(page).toHaveURL(/\/az\/dashboard$/);
  await page.goto("/az/dashboard/settings");
  await expect(page.getByTestId("profile-card").getByLabel("Ad", { exact: true })).toHaveValue(newUser.name);
  await expect(page.getByTestId("google-card")).toContainText(newUser.email);
  await expect(page.getByTestId("google-card")).toContainText("yalnız Google ilə");
});

test("log out, then sign in again with Google: same account", async () => {
  await logout();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
  await useGoogle("/login", BUTTON.en);
  await expect(page).toHaveURL(/localhost:3000\/dashboard$/); // the language of the login page, not the account's (az)
  await page.goto("/dashboard/settings");
  await expect(page.getByTestId("profile-card")).toContainText(newUser.email);
  await logout();
});

test("cancelling on Google returns to the login page with a message", async () => {
  await fakeGoogleConsent(page, "cancel");
  await useGoogle("/ru/login", BUTTON.ru);
  await expect(page).toHaveURL(/\/ru\/login\?error=google_denied/);
  await expect(page.getByRole("alert").filter({ hasText: "Вход через Google отменён." })).toBeVisible();
});

test("existing password account: linked only after the password", async () => {
  const email = await registerUser(page, "google.existing");
  await logout();
  await fakeGoogleConsent(page, { sub: `existing-${run}`, email, name: "Existing" });
  await useGoogle("/login", BUTTON.en);
  await expect(page).toHaveURL(/\/login\?google=link/);
  const form = page.getByTestId("google-link-form");
  await expect(form.getByLabel("Work email")).toHaveValue(email);
  await form.getByLabel("Password").fill("wrong-password-1");
  await form.getByRole("button", { name: "Connect and log in" }).click();
  await expect(form.getByRole("alert")).toHaveText("The password is incorrect.");
  await form.getByLabel("Password").fill(PASSWORD);
  await form.getByRole("button", { name: "Connect and log in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await logout();
  await useGoogle("/login", BUTTON.en);
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("settings: disconnect Google, then connect it again", async () => {
  await page.goto("/dashboard/settings");
  const card = page.getByTestId("google-card");
  await card.getByLabel("Enter your password to confirm").fill(PASSWORD);
  await card.getByRole("button", { name: "Disconnect Google" }).click();
  await expect(card).toContainText("Google account disconnected.");
  await card.getByLabel("Enter your password to confirm").fill(PASSWORD);
  await card.getByRole("button", { name: "Connect Google account" }).click();
  await expect(card).toContainText("Google account connected.");
  await expect(card).toContainText("Connected: google.existing");
  expect(new URL(page.url()).search).toBe("");
  await logout();
});

for (const width of [320, 390, 1280]) {
  test(`buttons fit at ${width}px in every language`, async ({ browser }) => {
    const p = await browser.newPage({ viewport: { width, height: 800 } });
    for (const [locale, name] of Object.entries(BUTTON)) {
      for (const path of ["login", "register"]) {
        await p.goto(`${locale === "en" ? "" : `/${locale}`}/${path}`);
        const button = p.getByRole("link", { name });
        await expect(button).toBeVisible();
        await p.evaluate(() => document.fonts.ready);
        const m = await button.evaluate((el) => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          clipped: el.scrollWidth > el.clientWidth,
          height: el.getBoundingClientRect().height,
          roboto: document.fonts.check("500 14px Roboto", el.textContent ?? ""),
        }));
        expect(m).toMatchObject({ overflow: 0, clipped: false, roboto: true });
        expect(m.height).toBeGreaterThanOrEqual(44);
        await p.screenshot({ path: `screenshots/google/${path}-${locale}-${width}.png` });
      }
    }
    await p.close();
  });
}
