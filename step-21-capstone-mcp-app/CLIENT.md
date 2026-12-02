# Commercial Proposal — Stockroom Inventory MCP App

**Client:** Stockroom (B2B SaaS for Small Distributors & Retailers)  
**Product:** Stockroom Inventory MCP App (`learn-mcp-step-21`)  
**Prepared by:** Forward Deployed Engineer (CCDV-F Capstone)

## 1. Executive Summary
Stockroom Inventory brings conversational + Generative UI warehouse management directly into Claude and ChatGPT. Warehouse managers inspect live stock levels, search SKUs by natural language, adjust stock with HMAC-confirmed safety gates, and approve purchase orders through durable Cloudflare Workflows—all strictly isolated per tenant via Neon Row-Level Security.

## 2. Architecture & Justified Extras
- **Core Stack:** Cloudflare Workers (`/mcp` Streamable HTTP), Better Auth OAuth + Organization Plugin (D1), Neon Serverless Postgres (3NF + forced RLS + Hyperdrive), React MCP Apps (`@modelcontextprotocol/ext-apps`), HMAC-sealed `requestState` confirmations, OpenTelemetry spans, and automated evals.
- **Justified Extra 1 — Semantic Catalog Search (`pgvector` + Workers AI `bge-m3`):** Warehouse staff often search by physical description ("waterproof thermal shipping labels") rather than exact SKU codes. Embedding catalog descriptions in Neon `pgvector` under the same RLS policies eliminates separate vector infra and abstains below similarity threshold `0.65`.
- **Justified Extra 2 — Durable PO Approval (`Cloudflare Workflows` + `MCP Tasks`):** High-value purchase orders wait up to 24 hours for manager sign-off and re-verify the approver's `AUTH_DB` role at execution time so demoted/removed staff cannot finalize spend.

## 3. Pricing & Tiers (Stripe Test Mode)
| Tier | Monthly Price | Included Quota | Isolation |
| --- | --- | --- | --- |
| Starter (Free) | $0/mo | 25 tool calls/day | Shared Neon + RLS |
| Growth (Pro) | $49/mo | 500 tool calls/day | Shared Neon + RLS + Semantic Search |
| Enterprise | $299/mo | Unlimited calls | Dedicated Neon DB + SSO + Workflows |

## 4. Acceptance Criteria
1. `npm run build:widgets` bundles self-contained `ui://stockroom/inventory-dashboard.html`.
2. `npm run typecheck` passes with 0 errors.
3. `npm test` passes all unit, cross-tenant isolation, security confirmation, and workflow tests.
4. `npm run eval` passes 100% of inventory prompt-routing eval cases.
