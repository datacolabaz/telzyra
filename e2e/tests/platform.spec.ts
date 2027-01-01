import { expect, test, type Page } from "@playwright/test";
import { API, control, registerUser } from "./helpers";

test.describe.configure({ mode: "serial" });

let page: Page;
let email: string;
const PASSWORD = "correct-horse-battery-1";
const step = (i: number) => page.getByTestId(`step-card-${i}`);

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  email = await registerUser(page, "platform");
});
test.afterAll(async () => page.close());

test("data picker: trigger fields and earlier results are inserted without typing paths", async () => {
  await page.goto("/dashboard/workflows");
  await page.getByTestId("template-formStore").click();
  await page.getByLabel("Name", { exact: true }).fill("Form to store");
  await step(1).getByRole("button", { name: "Remove" }).click();
  await step(0).getByLabel(/^Key/).fill("lead-");
  await step(0).getByLabel(/^Insert data…: Key/).selectOption({ value: "trigger.method" });
  await expect(step(0).getByLabel(/^Key/)).toHaveValue("lead-{{trigger.method}}");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByLabel("Webhook URL")).toHaveValue(/\/webhooks\/hook\//);
  const url = await page.getByLabel("Webhook URL").inputValue();
  const sent = await page.request.post(url.replace(/^https?:\/\/[^/]+/, API), { data: { name: "Aysel Əliyeva", city: "Gəncə" } });
  expect(sent.status()).toBe(202);
  // After a real run its fields are offered too.
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId("runs-card").getByText("Succeeded").first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 25_000 });
  await expect(step(0).getByLabel(/^Insert data…: Key/).locator('option[value="trigger.body.name"]')).toHaveText("body.name — Aysel Əliyeva");
});

test("duplicate opens an independent draft", async () => {
  const original = page.url();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Form to store (copy)");
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  expect(page.url()).not.toBe(original);
  await page.goto(original);
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
});

test("an active schedule shows its next run", async () => {
  await page.goto("/dashboard/workflows");
  await page.getByTestId("template-dailyCheck").click();
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByTestId("trigger-card")).toContainText("Next run:");
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByTestId("trigger-card")).not.toContainText("Next run:");
});

test("data page: shows what the workflow saved, searches, exports, deletes", async () => {
  await page.getByRole("link", { name: "Data", exact: true }).click();
  const card = page.getByTestId("data-card");
  await expect(card).toContainText("lead-POST");
  await expect(card).toContainText("Aysel Əliyeva");
  await card.getByRole("searchbox").fill("nothing");
  await card.getByRole("button", { name: "Search by key" }).click();
  await expect(card).toContainText("No records match.");
  await card.getByRole("searchbox").fill("LEAD");
  await card.getByRole("button", { name: "Search by key" }).click();
  await expect(card).toContainText("lead-POST");
  const [download] = await Promise.all([page.waitForEvent("download"), card.getByRole("link", { name: "Download CSV" }).click()]);
  expect(download.suggestedFilename()).toBe("telzyra-data.csv");
  page.once("dialog", (d) => void d.accept());
  await card.getByRole("button", { name: "Delete: lead-POST" }).click();
  await expect(page.getByText("No records yet.")).toBeVisible();
});

test("Notion, Slack and HubSpot can be connected with a token", async () => {
  await page.goto("/dashboard/integrations");
  for (const [id, label] of [["notion", "Notion API token"], ["slack", "Bot User OAuth Token"], ["hubspot", "Private app token"]] as const) {
    await page.getByTestId(`connector-${id}`).getByRole("button", { name: "Connect" }).click();
    await expect(page.getByRole("dialog").getByLabel(label)).toBeVisible();
    await page.keyboard.press("Escape");
  }
});

test("e-mail address: changes only after the link in the new mailbox", async () => {
  const next = `new.${email}`;
  await page.goto("/dashboard/settings");
  const card = page.getByTestId("email-card");
  await card.getByLabel("New email address").fill(next);
  await card.getByLabel("Enter your password to confirm").fill(PASSWORD);
  await card.getByRole("button", { name: "Send confirmation link" }).click();
  await expect(card.getByRole("status")).toContainText(next);
  await page.reload();
  await expect(page.getByTestId("profile-card")).toContainText(email);
  const mail = () => control<{ count: number; text: string }>("/mail", { to: next, subject: "Confirm your new email" });
  await expect.poll(async () => (await mail()).count).toBeGreaterThan(0);
  await page.goto((await mail()).text.match(/https?:\/\/\S+/)![0]);
  await expect(page.getByText("Your email address is confirmed.")).toBeVisible();
  await page.goto("/dashboard/settings");
  await expect(page.getByTestId("profile-card")).toContainText(next);
});

test("one device can be logged out", async ({ browser }) => {
  const other = await browser.newPage();
  await other.goto("/login");
  await other.getByRole("textbox", { name: "Work email" }).fill(`new.${email}`);
  await other.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await other.getByRole("button", { name: "Log in" }).click();
  await expect(other).toHaveURL(/\/dashboard$/);
  await page.reload();
  const card = page.getByTestId("sessions-card");
  await expect(card.getByRole("listitem")).toHaveCount(2);
  await card.getByRole("listitem").getByRole("button", { name: "Log out" }).click();
  await expect(card.getByRole("listitem")).toHaveCount(1);
  await other.reload();
  await expect(other).toHaveURL(/\/login/);
  await other.close();
});

test("new pages fit on a phone in every language", async () => {
  await page.setViewportSize({ width: 360, height: 780 });
  for (const prefix of ["", "/az", "/ru", "/tr"]) {
    for (const path of ["/dashboard/data", "/dashboard/settings", "/dashboard/workflows"]) {
      await page.goto(`${prefix}${path}`);
      await expect(page.locator("main h1")).toBeVisible();
      await page.waitForLoadState("networkidle");
      if (path.endsWith("workflows")) await page.getByTestId("template-formStore").click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${prefix}${path}`).toBeLessThanOrEqual(360);
    }
    await page.screenshot({ path: `screenshots/picker${prefix.replace("/", "-")}.png`, fullPage: true });
  }
});
