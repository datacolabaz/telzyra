# Testing subscriptions with the Paddle sandbox

No real money moves, and a sandbox account is free. Nothing here turns on real payments.

1. Create an account at <https://sandbox-vendors.paddle.com>.
2. Developer tools → Authentication: create an API key (`pdl_sdbx_…`) with read and write access to products,
   prices, transactions, subscriptions and customer portal sessions, and a client-side token (`test_…`).
3. Create the plans and get the price ids (run in `backend/`, after `npm run build`):
   `PADDLE_API_KEY=pdl_sdbx_… node scripts/paddle-sandbox.mjs`. It can be run again and refuses live keys.
4. Developer tools → Notifications: URL `https://api.telzyra.com/webhooks/paddle`, all `subscription.*` events.
   Copy its secret key.
5. Checkout settings → default payment link: `https://telzyra.com/pay`.
6. Railway, backend: `PADDLE_ENV=sandbox`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICES`,
   **`BILLING_TEST_EMAILS`** (your own account). Frontend: `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN`.
7. Log in with the test account → Plan and billing → choose a plan → pay with a Paddle test card
   (<https://developer.paddle.com/concepts/payment-methods/credit-debit-card>).

Test cards are public, so without `BILLING_TEST_EMAILS` the checkout stays closed in production. Check after paying: the plan changes only
when the webhook arrives; then change the plan, cancel it in the customer portal, and try a declined card.
