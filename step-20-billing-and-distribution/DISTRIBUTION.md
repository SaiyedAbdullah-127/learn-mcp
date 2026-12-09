# Stockroom Sales Assistant — Distribution Pack

This is the submission pack for the Claude Connectors Directory and the ChatGPT plugin directory. It records what is ready, what a reviewer needs, and what still has to be published before a real submission.

- **App name:** Stockroom Sales Assistant
- **Endpoint:** `https://learn-mcp-step-20.abdullah-fde.workers.dev/mcp` (Streamable HTTP)
- **Auth:** Better Auth OAuth 2.1 with the organization plugin; discovery at `/.well-known/oauth-protected-resource`
- **Clients tested:** claude.ai, Claude Desktop, ChatGPT Plugins
- **Billing:** Stripe test mode only

## Directory checklist

| Area | Requirement | Status |
| --- | --- | --- |
| Auth | OAuth 2.1; no static bearer token in the public listing | Ready |
| Tool annotations | Every tool has a title and `readOnlyHint`, `destructiveHint`, `idempotentHint` or `openWorldHint` as appropriate | Ready |
| Tool names | Snake case, 64 characters or fewer | Ready |
| Widget layout | Inline height at most 500 px, no nested scroll containers, readable in light and dark themes | Ready |
| Theming | Transparent background, `color-scheme` meta tag, host CSS variables | Ready |
| External links | Checkout opens outside the chat with `app.openLink`; the Stripe origin is declared as an allowed link URI | Ready in code; declare the origin in the submission form |
| Helper tools | No widget-only tools exposed in the public tool list | Ready |
| Screenshots | Three to five PNGs, at least 1000 px wide, app response only, no prompt text | Needs final captures |
| Privacy policy | Public URL describing data collected, purpose, retention and contact | Draft below; publish at a stable URL |
| Terms | Public URL describing acceptable use, billing and termination | Draft below; publish at a stable URL |
| Test account | A reviewer account with a seeded company and a test-mode plan | Plan below |
| Support | A monitored support email or URL | Add before submission |

## Listing copy

**Short description (under 160 characters):**  
Ask for sales, orders and policy answers in Claude or ChatGPT. Stockroom shows the right table or dashboard and keeps every company's data separate.

**Long description:**  
Stockroom Sales Assistant is a multi-tenant sales operations connector for small distributors and retailers. Staff can list orders, create and cancel orders, save draft orders, read the sales summary, search company policies by meaning, and see the right MCP Apps screen in the conversation. Managers get audit entries, events, tasks and approval workflows. Every company signs in with OAuth, every row is protected by Neon row-level security, and every tool call is checked against the company's plan.

**Categories:** Business, Sales, Productivity.

**Plans:** Free (25 calls/day), Pro ($49/month, 500 calls/day), Enterprise (dedicated Neon database, SSO and workflow limits).

## Privacy policy draft

> **Stockroom Sales Assistant privacy policy**
>
> We collect the account details you provide when you sign in (name, email and company), the company data you ask the connector to read or change, and operational logs such as tool name, company ID, duration and error status. We use this information to provide the connector, enforce plan limits, prevent abuse and diagnose failures. We do not sell personal data. We keep business records for as long as your company account is active and delete them within 30 days of a verified deletion request, except where law requires longer retention. Secrets and full payment card details are never stored by the connector; payment is handled by Stripe. Contact: `support@example.com` (replace with a monitored address before submission).

## Terms draft

> **Stockroom Sales Assistant terms**
>
> The connector is provided for business use by authorized company members. You are responsible for the accuracy of the data you enter and for keeping your sign-in credentials secure. Plan limits are enforced per company. Paid plans renew monthly until cancelled; test-mode payments do not charge a card. We may suspend access for abuse, security risk or non-payment. The service is provided as-is during the bootcamp pilot, without a production uptime guarantee. Contact: `support@example.com` (replace before submission).

## Reviewer test account plan

1. Create a company named `Directory Review` with an owner account.
2. Run `seed_demo_inventory` (or the sales seed used by this step) so the reviewer sees orders and products immediately.
3. Put the company on the Free plan and record the daily limit.
4. Give the reviewer the sign-in URL and the test credentials through the directory's secure field, never in a public screenshot.
5. Ask the reviewer to run: list orders, read the sales summary, search the refund policy, save a draft order, cancel an order (confirm the elicitation), and open the dashboard widget.
6. Confirm the reviewer can reach `/.well-known/oauth-protected-resource` and that a second company cannot see the first company's orders.

## Screenshots to capture

- The sales table widget after “Show our recent paid orders”.
- The sales chart or dashboard after “What is our total sales revenue by status?”.
- The confirmation card for “Cancel order #88”.
- The usage-limit or plan screen after a test-mode upgrade.
- A Claude and a ChatGPT capture of the same screen, cropped to the app response.

## Before submitting

- Publish the privacy policy and terms at stable HTTPS URLs and put those URLs in the form.
- Replace `support@example.com` with a monitored address.
- Capture the final screenshots at 1000 px or wider.
- Run the manual cross-client pass and record it in `NOTES.md`.
- Confirm Stripe is still in test mode and no live key is in the repository.
