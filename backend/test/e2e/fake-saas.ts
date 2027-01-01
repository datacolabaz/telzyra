import { createHmac } from "node:crypto";
import { http, HttpResponse } from "msw";

/** Fakes of Resend, the Claude API and the Paddle sandbox for the browser E2E run. */
export interface SaasState {
  mails: Array<{ to: string[]; subject: string; text: string }>;
  transactions: Array<{ id: string; price: string; customData: unknown }>;
}
export const createSaasState = (): SaasState => ({ mails: [], transactions: [] });

export function fakeSaasHandlers(state: SaasState) {
  return [
    http.post("https://api.resend.com/emails", async ({ request }) => {
      state.mails.push((await request.json()) as never);
      return HttpResponse.json({ id: `mail_${state.mails.length}` });
    }),
    http.post("https://api.anthropic.com/v1/messages", async ({ request }) => {
      const body = JSON.stringify(await request.json());
      const text = JSON.stringify(body.includes("category") ? { category: "sales" } : { name: "Jane", company: "Acme", amount: "1200" });
      return HttpResponse.json({ id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 }, content: [{ type: "text", text }] });
    }),
    http.post("https://sandbox-api.paddle.com/transactions", async ({ request }) => {
      const b = (await request.json()) as { items: Array<{ price_id: string }>; custom_data: unknown; checkout: { url: string } };
      const id = `txn_${state.transactions.length + 1}`;
      state.transactions.push({ id, price: b.items[0]!.price_id, customData: b.custom_data });
      return HttpResponse.json({ data: { id, checkout: { url: `${b.checkout.url}?_ptxn=${id}` } } });
    }),
  ];
}

/** Paddle's "subscription.activated" for the last checkout, signed like a real delivery. */
export async function deliverPaddleEvent(state: SaasState, api: string, secret: string, id: string) {
  const tx = state.transactions.find((t) => t.id === id)!;
  const body = JSON.stringify({
    event_id: `evt_${tx.id}`,
    event_type: "subscription.activated",
    occurred_at: new Date().toISOString(),
    data: { id: `sub_${tx.id}`, status: "active", customer_id: "ctm_e2e", currency_code: "USD", custom_data: tx.customData, items: [{ price: { id: tx.price } }], current_billing_period: { ends_at: new Date(Date.now() + 30 * 86_400_000).toISOString() } },
  });
  const ts = Math.floor(Date.now() / 1000);
  const res = await fetch(`${api}/webhooks/paddle`, { method: "POST", headers: { "Content-Type": "application/json", "Paddle-Signature": `ts=${ts};h1=${createHmac("sha256", secret).update(`${ts}:${body}`).digest("hex")}` }, body });
  return res.status;
}
