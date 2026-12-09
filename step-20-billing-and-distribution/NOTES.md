Live MCP URL: `https://learn-mcp-step-20.abdullah-fde.workers.dev/mcp`

# Step 20 Notes — Billing (Stripe Test Mode + Verified Webhooks) & Distribution

## What Was Built
- **Stripe Test Mode Checkout (`src/billing.ts`, `create_checkout_session`):**
  - Calls Stripe's real `POST /v1/checkout/sessions` API using `env.STRIPE_SECRET_KEY` (stored as a Wrangler secret, never in code) and Test Mode Price IDs (`STRIPE_PRO_PRICE_ID` = `price_1UkfqPHU7XlKin4BEHYimFf0`, `STRIPE_ENTERPRISE_PRICE_ID` = `price_1UkfqQHU7XlKin4BNyZ9IubU`).
  - Persists a server-owned checkout record (`stripe:checkout:<sessionId>`) in `CONFIG_KV` (`orgId`, `userId`, `targetPlan`) and returns `status: "input_required"` with the live `https://checkout.stripe.com/...` URL. The server **never** self-upgrades a company inside the tool call.
- **Verified Stripe Webhook (`POST /webhooks/stripe`):**
  - Registered live Stripe Test Mode webhook endpoint `we_1UkfqQHU7XlKin4BeOvsEPg8` pointing to `https://learn-mcp-step-20.abdullah-fde.workers.dev/webhooks/stripe` for `checkout.session.completed` and `customer.subscription.deleted`.
  - Verifies the `stripe-signature` header via HMAC-SHA256 (`env.STRIPE_WEBHOOK_SECRET`) with a 5-minute timestamp tolerance and constant-time comparison (`timingSafeHexEqual`).
  - Resolves `orgId` and `targetPlan` from our own `stripe:checkout:<sessionId>` record first, deduplicates by Stripe event ID (`stripe:event:<id>`), and upgrades/downgrades `org:<orgId>:billing:plan` only from verified webhook events.
- **Usage & Quotas:** Tracks daily tool calls per company (`org:<orgId>:usage:<YYYY-MM-DD>`) against plan limits (`free: 25`, `pro: 500`, `enterprise: 100,000`).
- **Distribution & Screenshots:** Includes `DIRECTORY_LISTING.md`, `RELEASE_CHECKLIST.md`, and live `claude.png` / `chatgpt.png` screenshots showing Free plan quota (`3/25` and `4/25`) alongside a live `checkout.stripe.com` Test Mode Pro checkout session.

## Reflections

- **What I learned:** Driving plan upgrades exclusively from verified Stripe webhooks (`verifyStripeWebhookSignature` with constant-time comparison, 5-minute window, event dedup, and server-owned checkout records).
- **What was hard and how I got past it:** Presenting a clear `/billing/setup` state when Stripe keys are not yet configured while keeping Basic (`free`) plan active.
- **What I will learn next on my own:** Synthesizing the full stack into the Stockroom Inventory capstone in Step 21.
