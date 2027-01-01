import { expect, test, type Page } from "@playwright/test";
import { API, buyPlan, control, registerUser } from "./helpers";

test.describe.configure({ mode: "serial" });

let page: Page;
let hook: string;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await registerUser(page, "automation");
});
test.afterAll(async () => page.close());

const runs = () => page.getByTestId("runs-card");

test("template: daily schedule is saved, activated and runs on time", async () => {
  await page.goto("/dashboard/workflows");
  await page.getByTestId("template-dailyCheck").click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Daily API check");
  const trigger = page.getByTestId("trigger-card");
  await expect(trigger.getByLabel("Repeat")).toHaveValue("daily");
  await expect(trigger.getByLabel(/^Time(?! zone)/)).toHaveValue("09:00");
  await expect(trigger.getByLabel("Day of the week")).toBeHidden();
  await trigger.getByLabel("Repeat").selectOption("weekly");
  await expect(trigger.getByLabel("Day of the week")).toBeVisible();
  await trigger.getByLabel("Repeat").selectOption("daily");
  // The HTTP step would leave the test machine: keep only the step that stores a record.
  await page.getByTestId("step-card-0").getByRole("button", { name: "Remove" }).click();
  await page.getByTestId("step-card-0").getByLabel(/^Value/).fill("ok");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await control("/schedule-now", {});
  await expect(async () => {
    await page.reload();
    await expect(runs().getByText("Schedule", { exact: true })).toBeVisible({ timeout: 2000 });
    await expect(runs().getByText("Succeeded").first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 25_000 });
});

test("free plan: conditions need an upgrade", async () => {
  await page.goto("/dashboard/workflows");
  await expect(page.getByTestId("template-bigOrders")).toContainText("From the Starter plan");
  await page.getByTestId("template-bigOrders").click();
  await page.getByTestId("step-card-1").getByLabel("App").selectOption("data_store");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "conditions and filters" })).toBeVisible();
  await page.getByRole("link", { name: "View plans" }).click();
  await expect(page).toHaveURL(/\/dashboard\/billing$/);
  await buyPlan(page, "Starter");
});

test("condition decides which steps run", async () => {
  await page.goto("/dashboard/workflows");
  await page.getByTestId("template-bigOrders").click();
  // Store the order instead of sending a Telegram message.
  const second = page.getByTestId("step-card-1");
  await second.getByLabel("App").selectOption("data_store");
  await second.getByLabel("Action").selectOption("set");
  await second.getByLabel(/^Collection/).fill("orders");
  await second.getByLabel(/^Key/).fill("{{trigger.body.customer}}");
  await second.getByLabel(/^Value/).fill("{{trigger.body.amount}}");
  await expect(second.getByLabel("Run this step")).toHaveValue("is_large:true");
  // Renaming the condition keeps the branch pointing at it.
  await page.getByTestId("step-card-0").getByLabel("Step name").fill("large");
  await expect(second.getByLabel("Run this step")).toHaveValue("large:true");
  // Activate also saves.
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  // The address appears once the page has reloaded the activated workflow.
  await expect(async () => {
    hook = (await page.getByTestId("trigger-card").innerHTML()).match(/https?:\/\/[^"<\s]+\/webhooks\/hook\/[^"<\s]+/)?.[0] ?? "";
    expect(hook).not.toBe("");
  }).toPass({ timeout: 10_000 });

  for (const amount of [900, 20]) expect((await page.request.post(hook, { data: { customer: `c${amount}`, amount } })).status()).toBeLessThan(300);
  await page.goto("/dashboard/activity");
  const history = page.getByTestId("history-card");
  await expect(async () => {
    await page.reload();
    await expect(history.getByText("Alert for large orders")).toHaveCount(2, { timeout: 2000 });
    await expect(history.getByText("Succeeded")).toHaveCount(3, { timeout: 2000 });
  }).toPass({ timeout: 25_000 });
  const details = history.locator("details");
  await details.nth(0).locator("summary").click();
  await details.nth(1).locator("summary").click();
  await expect(history.getByText("Skipped")).toHaveCount(1); // only the small order
});

test("failed run: notification, statistics and retry", async () => {
  await page.request.post(hook, { data: { customer: "x", amount: "not a number" } });
  const history = page.getByTestId("history-card");
  await expect(async () => {
    await page.reload();
    await expect(history.getByText("Failed", { exact: true })).toHaveCount(2, { timeout: 2000 }); // badge + filter button
  }).toPass({ timeout: 25_000 });
  await expect(page.getByTestId("runs-chart").getByRole("button", { name: /Failed 1$/ })).toHaveCount(1);
  await page.screenshot({ path: "screenshots/3-activity.png", fullPage: true });
  await history.getByRole("button", { name: "Failed" }).click();
  await expect(history.getByText("Alert for large orders")).toHaveCount(1);
  await history.getByRole("button", { name: "Run again" }).click();
  await expect(history.getByRole("status")).toContainText("Started again");

  await page.goto("/dashboard");
  await page.getByRole("link", { name: /^Notifications: 2$/ }).click();
  await expect(page.getByText(/“Alert for large orders” failed at step “large”/)).toBeVisible();
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page.getByRole("link", { name: "Notifications", exact: true })).toBeVisible();
});

test("AI steps need the Pro plan", async () => {
  await page.goto("/dashboard/workflows");
  await page.getByTestId("template-aiExtract").click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "AI steps" })).toBeVisible();
  expect((await page.request.get(`${API}/v1/billing`)).status()).toBe(200);
});
