import { expect, test, type Page } from "@playwright/test";
import { buyPlan, control, registerUser } from "./helpers";

test.describe.configure({ mode: "serial" });

let page: Page;
let email: string;
const PASSWORD = "correct-horse-battery-1";
const mail = (to: string, subject = "") => control<{ count: number; text: string | null }>("/mail", { to, subject });
/** The link of an e-mail is delivered in the background, so wait for it. */
async function linkFrom(to: string, subject: string) {
  await expect.poll(async () => (await mail(to, subject)).count).toBeGreaterThan(0);
  return (await mail(to, subject)).text!.match(/https?:\/\/\S+/)![0];
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  email = await registerUser(page, "account");
});
test.afterAll(async () => page.close());

test("e-mail confirmation: banner, link from the e-mail, single use", async () => {
  await expect(page.getByText("Confirm your email address")).toBeVisible();
  const link = await linkFrom(email, "Confirm your email");
  await page.goto(link);
  await expect(page.getByText("Your email address is confirmed.")).toBeVisible();
  expect(page.url()).not.toContain("token");
  await page.getByRole("link", { name: "Continue to Telzyra" }).click();
  await expect(page.getByRole("link", { name: "Open integrations" })).toBeVisible();
  await expect(page.getByText("Confirm your email address")).toBeHidden();
});

test("profile and e-mail language are saved", async () => {
  await page.goto("/dashboard/settings");
  const card = page.getByTestId("profile-card");
  await expect(card).toContainText("Confirmed");
  await card.getByLabel("Name").fill("Renamed User");
  await card.getByLabel("Language of emails").selectOption("az");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(card.getByLabel("Name")).toHaveValue("Renamed User");
  await expect(card.getByLabel("Language of emails")).toHaveValue("az");
});

test("free plan: the team limit is explained", async () => {
  const card = page.getByTestId("team-card");
  await card.getByRole("textbox", { name: "Email address" }).fill("colleague@example.com");
  await card.getByRole("button", { name: "Invite" }).click();
  await expect(card.getByRole("alert")).toContainText("Your plan includes 1 member");
});

test("password change checks the current password and logs out other devices", async ({ browser }) => {
  const other = await browser.newPage();
  await login(other, PASSWORD);
  await expect(other).toHaveURL(/\/dashboard$/);

  await page.reload();
  await expect(page.getByTestId("sessions-card").getByRole("listitem")).toHaveCount(2);
  const card = page.getByTestId("password-card");
  await card.getByLabel("Current password").fill("wrong-password-1");
  await card.getByLabel("New password").fill("new-horse-battery-2");
  await card.getByRole("button", { name: "Change password" }).click();
  await expect(card.getByRole("alert")).toContainText("current password is incorrect");
  await card.getByLabel("Current password").fill(PASSWORD);
  await card.getByRole("button", { name: "Change password" }).click();
  await expect(card.getByRole("status")).toContainText("Password changed.");
  await other.reload();
  await expect(other).toHaveURL(/\/login/);
  await other.close();
});

async function login(p: Page, password: string) {
  await p.goto("/login");
  await p.getByRole("textbox", { name: "Work email" }).fill(email);
  await p.getByLabel("Password", { exact: true }).fill(password);
  await p.getByRole("button", { name: "Log in" }).click();
}

test("forgotten password: same answer for unknown addresses, link works once", async ({ browser }) => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto("/login");
  await p.getByRole("link", { name: "Forgot" }).click();
  await expect(p).toHaveURL(/\/forgot-password$/);
  await p.getByRole("textbox", { name: "Work email" }).fill("nobody@example.com");
  await p.getByRole("button", { name: "Send link" }).click();
  await expect(p.getByRole("status")).toContainText("If an account exists");
  expect((await mail("nobody@example.com")).count).toBe(0);

  await p.goto("/forgot-password");
  await p.getByRole("textbox", { name: "Work email" }).fill(email);
  await p.getByRole("button", { name: "Send link" }).click();
  await expect(p.getByRole("status")).toContainText("If an account exists");
  const link = await linkFrom(email, "bərpa"); // the user chose Azerbaijani for e-mails
  expect(link).toContain("/az/reset-password#token=");
  await p.goto(link);
  await p.getByLabel("Şifrə", { exact: true }).fill("third-horse-battery-3");
  await p.getByRole("button", { name: "Şifrəni saxla" }).click();
  await expect(p.getByRole("status")).toContainText("Şifrəniz dəyişdirildi");
  await p.goto("about:blank");
  await p.goto(link);
  await p.getByLabel("Şifrə", { exact: true }).fill("fourth-horse-battery-4");
  await p.getByRole("button", { name: "Şifrəni saxla" }).click();
  await expect(p.getByRole("alert").first()).toContainText("artıq istifadə olunub");

  await login(p, "third-horse-battery-3");
  await expect(p).toHaveURL(/\/dashboard$/);
  page = p;
});

test("upgrade: checkout opens Paddle, the plan changes after the signed webhook", async () => {
  await buyPlan(page, "Pro");
  await expect(page.getByText("Test mode: no real money is charged.")).toBeVisible();
  await expect(page.getByTestId("current-plan")).toContainText("Renews on");
  await expect(page.getByTestId("usage")).toContainText("AI steps");
});

test("team: invite by e-mail, accept, switch back", async ({ browser }) => {
  const ctx = await browser.newContext();
  const member = await ctx.newPage();
  const memberEmail = await registerUser(member, "member");
  await member.goto(await linkFrom(memberEmail, "Confirm your email"));
  await expect(member.getByText("Your email address is confirmed.")).toBeVisible();

  await page.goto("/dashboard/settings");
  const card = page.getByTestId("team-card");
  await card.getByRole("textbox", { name: "Email address" }).fill(memberEmail);
  await card.getByRole("button", { name: "Invite" }).click();
  await expect(card.getByText("Invitation sent.")).toBeVisible();
  await expect.poll(async () => (await mail(memberEmail)).count).toBeGreaterThan(1);

  await member.goto("/dashboard");
  await member.getByRole("button", { name: "Join" }).click();
  await expect(member.getByRole("button", { name: "Join" })).toBeHidden(); // the page reloads in the new workspace
  await expect(member.getByRole("link", { name: "Open integrations" })).toBeVisible();
  await member.goto("/dashboard/settings");
  await expect(member.getByTestId("team-card").getByRole("listitem")).toHaveCount(2);
  await expect(member.getByTestId("team-card").getByRole("button", { name: "Invite" })).toBeHidden();
  await member.goto("/dashboard/billing");
  await expect(member.getByText("Only owners can change the plan.")).toBeVisible();
  await page.goto("/dashboard/notifications");
  await expect(page.getByText(/joined the workspace/)).toBeVisible();
  await ctx.close();
});

test("an account can be deleted by its owner", async ({ browser }) => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await registerUser(p, "leaver");
  await p.goto("/dashboard/settings");
  const card = p.getByTestId("danger-card");
  await card.getByRole("button", { name: "Delete account" }).click();
  await card.getByLabel("Enter your password").fill("wrong-password-1");
  await card.getByRole("button", { name: "Delete my account" }).click();
  await expect(card.getByRole("alert")).toBeVisible();
  await card.getByLabel("Enter your password").fill(PASSWORD);
  await card.getByRole("button", { name: "Delete my account" }).click();
  await expect(p).toHaveURL(/\/login/);
  await ctx.close();
});
