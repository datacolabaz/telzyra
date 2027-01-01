// Visual check: screenshots of the app pages at five widths, and a horizontal-overflow check.
// Needs the stack from run-local-e2e.sh. Run through: ./run-local-e2e.sh --shots
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
const out = process.env.SHOTS_DIR ?? "screenshots/visual";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const ctx = await browser.newContext({ locale: "az-AZ" });
const page = await ctx.newPage();
await page.goto("http://localhost:3000/az/register");
await page.locator("#name, [name=name]").first().fill("Aygün Məmmədova");
await page.locator("[name=email]").fill(`visual.${Date.now()}@example.com`);
await page.locator("[name=password]").fill("correct-horse-battery-1");
await page.locator("form button[type=submit]").first().click();
await page.waitForURL(/dashboard$/);
const views = { dashboard: "dashboard", workflows: "dashboard/workflows", activity: "dashboard/activity", billing: "dashboard/billing", settings: "dashboard/settings", notifications: "dashboard/notifications", forgot: "forgot-password", integrations: "integrations", pricing: "pricing", docs: "docs" };
let bad = 0;
const widths = [360, 390, 768, 1024, 1440];
const tabs = await Promise.all(widths.map(async (w) => { const p = await ctx.newPage(); await p.setViewportSize({ width: w, height: 900 }); return [w, p]; }));
await Promise.all(tabs.map(async ([w, p]) => {
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const check = async (name) => {
    await p.waitForTimeout(700);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 0 || errors.length) { bad++; console.log(`PROBLEM ${name} ${w}px: overflow ${over}px`, errors.splice(0)); }
    await p.screenshot({ path: `${out}/${name}-${w}.png`, fullPage: true });
  };
  for (const [name, path] of Object.entries(views)) { await p.goto(`http://localhost:3000/az/${path}`, { waitUntil: "load" }); await check(name); }
  await p.goto("http://localhost:3000/az/dashboard/workflows");
  await p.getByTestId("template-bigOrders").click();
  await check("builder");
}));
await browser.close();
console.log(bad ? `${bad} problem(s)` : "no overflow, no page errors");
process.exit(bad ? 1 : 0);
