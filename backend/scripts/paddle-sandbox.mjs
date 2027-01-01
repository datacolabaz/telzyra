#!/usr/bin/env node
/**
 * Creates Telzyra's plans in a Paddle SANDBOX account and prints the PADDLE_PRICES value.
 *   PADDLE_API_KEY=pdl_sdbx_… node scripts/paddle-sandbox.mjs
 * Safe to run again: existing products and prices are reused. Live keys are refused.
 */
import { PLANS } from "../dist/plans.js";

const key = process.env.PADDLE_API_KEY ?? "";
if (!key.startsWith("pdl_sdbx_")) {
  console.error("Set PADDLE_API_KEY to a sandbox key (pdl_sdbx_…). Live keys are refused.");
  process.exit(1);
}
const YEARLY_MONTHS = 10; // two months free, as on the pricing page

async function call(method, path, body) {
  const res = await fetch(`https://sandbox-api.paddle.com${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json.error?.code ?? ""} ${json.error?.detail ?? ""}`);
  return json.data;
}

const products = await call("GET", "/products?status=active&per_page=200");
const result = {};
for (const plan of PLANS.filter((p) => p.id !== "free")) {
  const product =
    products.find((p) => p.custom_data?.telzyra_plan === plan.id) ??
    (await call("POST", "/products", { name: `Telzyra ${plan.id[0].toUpperCase()}${plan.id.slice(1)}`, tax_category: "standard", custom_data: { telzyra_plan: plan.id } }));
  const prices = await call("GET", `/prices?product_id=${product.id}&status=active&per_page=200`);
  result[plan.id] = {};
  for (const interval of ["month", "year"]) {
    const amount = String(plan.monthlyPrice.USD * 100 * (interval === "year" ? YEARLY_MONTHS : 1));
    const price =
      prices.find((p) => p.billing_cycle?.interval === interval && p.billing_cycle.frequency === 1 && p.unit_price.amount === amount && p.unit_price.currency_code === "USD") ??
      (await call("POST", "/prices", { product_id: product.id, description: `${plan.id} / ${interval}`, unit_price: { amount, currency_code: "USD" }, billing_cycle: { interval, frequency: 1 }, quantity: { minimum: 1, maximum: 1 } }));
    result[plan.id][interval] = price.id;
  }
}
console.log(`PADDLE_PRICES=${JSON.stringify(result)}`);
