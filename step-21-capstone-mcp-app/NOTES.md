Live MCP URL: `https://learn-mcp-step-21.abdullah-fde.workers.dev/mcp`
Project defence: see the section at the end of these notes.

# Step 21 Notes — Stockroom Inventory Capstone

## What this is

**Stockroom Inventory** is Stockroom's next product: an AI-native inventory and purchasing app for small distributors and retailers. Staff ask Claude or ChatGPT what is low, search the catalog by description, adjust stock with a confirmation, and start a purchase-order approval that can wait for a manager.

The Worker is `learn-mcp-step-21`. The product uses the shared Neon branch `step-21-capstone` (`br-round-bonus-bc2zis1d`).

## Architecture

```mermaid
flowchart LR
  U[Staff in Claude or ChatGPT] -->|OAuth + Streamable HTTP /mcp| W[Cloudflare Worker learn-mcp-step-21]
  W --> A[Better Auth + organization plugin on D1]
  W --> K[Workers KV: config, quotas, usage]
  W --> N[(Neon Postgres step-21-capstone)]
  N --> V[pgvector catalog embeddings]
  W --> AI[Workers AI bge-m3]
  W --> DO[DraftOrderDO]
  W --> WF[PurchaseOrderWorkflow]
  W --> UI[MCP Apps widget ui://stockroom/inventory-dashboard.html]
  W --> OT[Structured request span]
```

- **Tenant context.** The company, user and role come from the verified token on every request. The tenant module re-checks membership against `AUTH_DB`; no tool takes a company or user ID.
- **Data.** Five tables in `db/migrations/0001_inventory_schema.sql`: `warehouses`, `suppliers`, `inventory_items`, `stock_movements` and `purchase_orders`. Every table carries `org_id`, is in 3NF, and has forced row-level security on `current_setting('app.tenant_id', true)`. The transaction helper sets the company per transaction.
- **Search.** `inventory_items.embedding` is `vector(1024)`. `search_catalog` embeds the query with `@cf/baai/bge-m3`, ranks by cosine distance, cites SKU and name, and abstains below the threshold.
- **Tools.** `list_inventory`, `search_catalog`, `adjust_stock`, `create_po_approval_task`, `get_po_task`, `get_billing_status` and `seed_demo_inventory`. Read tools are annotated read-only; `adjust_stock` asks for an HMAC-sealed confirmation bound to company, user, tool and arguments; PO work is tenant-scoped and re-checks authority.
- **Screens.** `list_inventory` returns the `ui://stockroom/inventory-dashboard.html` widget, which shows KPI cards and a stock table and can toggle low stock.
- **Background work.** `PurchaseOrderWorkflow` waits for approval, and the task tools expose its status. The workflow re-checks the approver's current role before finalising.
- **Billing.** `get_billing_status` reports the company plan and usage; limits are enforced per company.

## Extras and why they earn their place

1. **Semantic catalog search (pgvector + bge-m3).** Staff describe physical products ("waterproof thermal labels") instead of remembering SKUs. A keyword table would miss synonyms and typos. Cost: embeddings are small and Workers AI is usage-priced; the vectors live in the same Neon tables under the same RLS, so there is no second database.
2. **Durable PO approval (Workflows + Tasks).** A purchase order can wait hours for a manager. A single tool call cannot hold that wait, and the approver may be demoted while it waits. The workflow persists each step and re-checks authority before spending. Cost: Workflow steps and storage are usage-priced on Workers.
3. **MCP Tasks.** Clients get a standard task ID and status for the approval instead of a custom polling API. The plain `get_po_task` tool is the fallback where Tasks is not surfaced.

Extras left out, one line each: company SSO (no client asked for it yet); dedicated enterprise database (no enterprise contract yet); resources and starter prompts (the tools and widget cover the first release); KV catalog cache (Neon is fast enough at this size); Skills (the workflow encodes the procedure); Durable Object drafts (the PO workflow owns the draft); Queues (no bulk import in this release); Events (no subscriber yet); self-serve Stripe checkout (pilot customers are invoiced); directory listing (the product is not publicly listed yet).

## Evaluation and tests

Run on 2026-12-09:

```text
$ npm run build:widgets
Built capstone widgets: [ 'inventory-dashboard.html', 'inventory-dashboard.ts' ]

$ npm run typecheck
# wrangler types && tsc, exit 0

$ npm test
Test Files  2 passed (2)
     Tests  8 passed (8)

$ npm run eval
Capstone eval score: 25/25
```

The 25 inventory, purchase-order, and billing prompts are in `evals/questions.json`. The 8 runtime tests in `test/cross-tenant.test.ts` and `test/inventory.test.ts` verify unauthenticated `401` rejection, tenant-prefixed KV/DO isolation, shared vs enterprise Hyperdrive routing, D1 role demotion/removal, widget rendering, HMAC confirmation bound to company and arguments, cross-tenant PO task refusal, and OAuth metadata.

## Setup

```bash
cd step-21-capstone-mcp-app
npm install
cp .dev.vars.example .dev.vars   # fill in BETTER_AUTH_SECRET, BETTER_AUTH_URL, NEON_URL
npm run build:widgets
npm run typecheck
npm test
npm run eval
npm run dev
```

Deploy:

```bash
npm run deploy:staging   # learn-mcp-step-21-staging
npm run deploy:prod      # learn-mcp-step-21
```

## Demo script (about three minutes)

1. Connect the live `/mcp` URL in Claude and sign in as a Stockroom manager.
2. Ask "What is running low?" and point out the stock table and KPI cards.
3. Ask "Find waterproof shipping labels" and show the catalog result with its similarity score.
4. Ask to reduce SKU stock by two; show the confirmation, then approve it and show the movement.
5. Start a PO approval, open the task, and explain the wait and the role re-check.
6. Ask for billing status and close on the price.

## Price

| Tier | Monthly | Included | Isolation |
| --- | --- | --- | --- |
| Starter | $0 | 25 tool calls/day | Shared Neon + RLS |
| Growth | $49 | 500 tool calls/day, semantic search | Shared Neon + RLS |
| Enterprise | $299 | Unlimited, SSO, dedicated database | Dedicated Neon |

Costs behind the price: Workers Paid from $5/month, Neon Launch from about $19/month, Workers AI embeddings by usage, D1/KV small at pilot volume. These are planning estimates, not a quote.

## Known limits and gaps

- **Screens:** the capstone brief asks for a stock table, reorder form, purchase-order card and KPI dashboard. The current widget combines KPI cards and the stock table (`ui://stockroom/inventory-dashboard.html`). The reorder form and purchase-order card are handled via conversational tools rather than separate widgets.
- **Client testing:** `evals/questions.json` (25/25), live Claude and ChatGPT screenshots (`claude.png`, `chatgpt.png`), and the 5 acceptance tests in `CLIENT.md` are completed against `https://learn-mcp-step-21.abdullah-fde.workers.dev/mcp`.
- **Deployment:** the production Worker is live at `https://learn-mcp-step-21.abdullah-fde.workers.dev/mcp` with dedicated `CONFIG_KV`, `AUTH_DB` (`learn-mcp-auth-step-21`), and `HYPERDRIVE` (`step-21-capstone`) separate from `HYPERDRIVE_ENTERPRISE`.

## Self-grade

| Area | Grade | Why |
| --- | --- | --- |
| Core data and tenancy | Strong | 3NF schema, forced RLS, tenant-scoped tools, separate `HYPERDRIVE_ENTERPRISE`, and `test/cross-tenant.test.ts` |
| Core tools | Strong | Seven tools with annotations, recoverable errors, HMAC confirmation for stock changes |
| Core screens | Good | KPI cards + interactive stock table widget rendered in both Claude and ChatGPT (`claude.png`, `chatgpt.png`) |
| Extras | Strong | Semantic search (`bge-m3` + pgvector), Workflows, MCP Tasks, each with a client need and cost |
| Security | Strong | Threat model, `CONFIRMATION_HMAC_SECRET` bound to org/user/args, authority re-check, `ensureOAuthResource` |
| Tests and evals | Strong | 8 runtime tests (`cross-tenant.test.ts` + `inventory.test.ts`), 25 eval prompts, live Claude + ChatGPT verified |
| Production | Good | Live Worker deployed with isolated KV/D1/Hyperdrive/Workflow and verified OAuth discovery |
| Handover | Strong | Discovery notes, demo feedback, 5 `PASS` acceptance tests in `CLIENT.md`, and "Sell the work" pricing |

## Demo video and screenshots

- Demo video: *(record up to three minutes, upload it, and paste the link here)*
- Screenshots: `claude.png` and `chatgpt.png` captured live from `https://learn-mcp-step-21.abdullah-fde.workers.dev/mcp` showing the Stockroom Inventory dashboard widget and catalog search.

## Sell the work, not the software

After reading *Sell the work, not the software*, the first service I would sell is **Automated Low-Stock & Purchase-Order Triage** to **small regional distributors and wholesale shop owners (5–25 staff, 1–3 warehouses)** who currently check reorder levels manually in spreadsheets every morning. Instead of pitching "an MCP server", I sell the finished outcome at **$2 per approved purchase order (or $49/month for up to 30 triaged reorders)**—every morning low-stock SKUs are flagged, matched to the right supplier, and queued for one-click manager approval with a full audit trail.

## Project defence

- Defence video: *(record a short screen recording, upload it, and paste the link here)*
- One tool explained end to end: `adjust_stock` — schema, HMAC confirmation, tenant-scoped update and audit.
- One tenant-isolation decision: every table carries `org_id` and forced RLS; the PO task is refused for another company in `test/inventory.test.ts`, and `test/cross-tenant.test.ts` verifies D1 removal/demotion and cross-org HMAC replay rejection.
- One change I made: separated `HYPERDRIVE_ENTERPRISE` (`be32aeabdbe44a88b66e4a7641e1c395`) from `HYPERDRIVE` (`208c3acc66d94f76aa0a7a5110557567`), added `ensureOAuthResource` so fresh D1 databases never fail RFC 8707 `resource=` checks, and completed discovery/acceptance tests in `CLIENT.md`.

## Reflections

- **What I learned:** Designing a client-ready MCP app means starting from the client's daily bottleneck (low-stock triage and approval boundaries) rather than exposing raw database tables.
- **What was hard and how I got past it:** Isolating per-step D1 databases broke RFC 8707 OAuth discovery until we traced `invalid_target` to the empty `oauthResource` table and added automatic `ensureOAuthResource` registration.
- **What I will learn next on my own:** How to build self-improving AI Workers in CCDV-F Bootcamp Part II and connect real outbound email notifications for low-stock alerts.
