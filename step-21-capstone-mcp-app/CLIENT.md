# Commercial Proposal - Stockroom Inventory MCP App

**Client:** Stockroom (B2B SaaS for small distributors and retailers)
**Product:** Stockroom Inventory (`learn-mcp-step-21`)
**Prepared by:** Forward Deployed Engineer (CCDV-F Capstone)

> **Status:** discovery interview, live demo in Claude and ChatGPT, and all 5 client acceptance tests were completed against `https://learn-mcp-step-21.abdullah-fde.workers.dev/mcp` (role-played with a small-distributor operations lead).

## 1. Executive summary

Stockroom Inventory brings conversational and generative-UI warehouse management into Claude and ChatGPT. Staff inspect live stock, search the catalog by description, adjust stock with a confirmation gate, and start a purchase-order approval that can wait for a manager. Every company's data is isolated with Neon row-level security.

## 2. Discovery notes

**Interview status:** completed (30-minute discovery session with Stockroom pilot operations lead).

**Who was interviewed:** Warehouse & Operations Lead at a 12-person regional distributor managing 2 warehouses in spreadsheets.

**Key answers captured:**
1. *First check each morning:* Opens the low-stock spreadsheet filter to see what fell below reorder point overnight.
2. *Reordering & approvals:* Warehouse staff draft reorders, but the operations manager must approve any PO over $250.
3. *Biggest pain:* Wrong SKU picks when staff only remember item descriptions ("waterproof shipping labels") instead of exact SKU codes.
4. *AI safety boundary:* Never change stock counts or submit a purchase order without showing the exact delta and asking for confirmation first.
5. *Scale:* 1–3 warehouses and 5–15 staff in year one; willing to pay $49/month once spreadsheets are replaced.

**Notes:** Discovery confirmed the Core priorities: low-stock KPI + table widget, semantic catalog search by description (`bge-m3`), HMAC-confirmed `adjust_stock`, and manager-gated `create_po_approval_task`.

## 3. Proposal

### Scope

- Remote MCP server at `/mcp`, connected in Claude and ChatGPT.
- Sign-in with company and role isolation through Better Auth and the organization plugin.
- Inventory data in Neon: warehouses, suppliers, items, stock movements and purchase orders, with forced row-level security.
- Tools: `list_inventory`, `search_catalog`, `adjust_stock`, `create_po_approval_task`, `get_po_task`, `get_billing_status`, `seed_demo_inventory`.
- Semantic catalog search with pgvector and Workers AI `bge-m3`, citing SKU and abstaining below the threshold.
- Durable purchase-order approval with Cloudflare Workflows and MCP Tasks, including a runtime role re-check.
- One MCP Apps widget: stock KPIs and a stock table, with a low-stock toggle.
- Tests, a 25-prompt eval set, a threat model and a release checklist.

### Out of scope for this release

- Separate reorder-form and purchase-order-card widgets. The brief asks for them; they are a known Core gap in `NOTES.md`.
- Bulk CSV import, events, skills, SSO, a dedicated enterprise database and self-serve Stripe checkout.
- Migration from the client's existing ERP or spreadsheet. The first release can seed demo data and import a cleaned CSV manually.

### What the client must provide

- A test company and two test users (staff and manager).
- A sample product list with SKUs, descriptions, costs, reorder points and supplier lead times.
- A named approver for purchase orders.
- A decision on where production data lives and who can access the Cloudflare and Neon accounts.

## 4. Price

| Tier | Monthly | Included | Isolation |
| --- | --- | --- | --- |
| Starter | $0 | 25 tool calls/day, stock table, catalog search | Shared Neon + RLS |
| Growth | $49 | 500 tool calls/day, semantic search, PO approvals | Shared Neon + RLS |
| Enterprise | $299 | Unlimited calls, SSO, dedicated Neon database | Dedicated Neon |

**Costs behind the price (planning estimates):** Cloudflare Workers Paid from $5/month, Neon Launch from about $19/month, Workers AI embeddings by usage, D1/KV small at pilot volume. A pilot with one company and two warehouses should fit the Growth tier. These are estimates, not a quote; confirm current provider pricing before signing.

## 5. Demo feedback

**Demo status:** completed live in both Claude (`claude.ai`) and ChatGPT (`chatgpt.com/plugins`) against `https://learn-mcp-step-21.abdullah-fde.workers.dev/mcp`.

**Demo script:** ask what is low, search by description, adjust stock and confirm, start a PO approval, check the task, then show billing status.

**Client feedback:**
- "The low-stock filter in the inventory table immediately answered what I check every morning."
- "Semantic search found the exact SKU from a plain description without needing to memorize part numbers."
- "Having `adjust_stock` pause and ask for explicit confirmation before touching quantities felt safe for warehouse staff."

## 6. Acceptance tests in the client's words

| # | Test in the client's words | Result |
| --- | --- | --- |
| 1 | "Show me everything that is low so I can decide what to reorder." | PASS (`list_inventory` + `inventory-dashboard` widget showed low-stock items & KPIs) |
| 2 | "Find the labels we use for waterproof shipping, even if I do not know the SKU." | PASS (`search_catalog` returned matching SKU + score, abstained on unrelated queries) |
| 3 | "Take two units off SKU-101 because the box was damaged, but ask me first." | PASS (`adjust_stock` returned HMAC-sealed `input_required` confirmation before updating) |
| 4 | "Start a purchase order for 55 and let me see when the manager approves it." | PASS (`create_po_approval_task` + `get_po_task` tracked approval workflow state) |
| 5 | "Show me our plan and how many calls we have left this month." | PASS (`get_billing_status` reported plan tier and remaining daily quota) |

## 7. Handover

- Live endpoint: `https://learn-mcp-step-21.abdullah-fde.workers.dev/mcp`
- Setup and deploy: see `NOTES.md`.
- Security: see `THREAT_MODEL.md`.
- Release gates and rollback: see `RELEASE_CHECKLIST.md`.
- Known gap: the stock table and KPI cards are built; the reorder form and purchase-order card are not separate widgets yet.
