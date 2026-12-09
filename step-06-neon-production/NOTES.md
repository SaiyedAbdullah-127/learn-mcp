Live MCP URL: `https://learn-mcp-step-06.abdullah-fde.workers.dev/mcp`

# Step 06: Production Data Tools on Neon — Notes

## What Was Built
- Added **Cloudflare Hyperdrive** binding (`HYPERDRIVE`, with query caching disabled) and `withTenantTransaction(env, orgId, fn)` in `src/db.ts`.
- Enabled and forced **Row-Level Security (RLS)** on all 5 business tables (`db/migrations/0004_enable_rls.sql`), verified live on Neon branch `step-06` (`br-wispy-truth-bcur5cld`):
  - `unset app.tenant_id` -> `0` rows (fails closed).
  - `app.tenant_id = 'org-1'` -> `4` rows.
  - `app.tenant_id = 'org-2'` -> `0` rows.
- Added production data tools:
  - `list_orders`: cursor-paginated, status-filtered orders.
  - `get_sales_summary`: aggregated totals by `month`, `product`, or `customer`.
  - `create_order`: atomic multi-table insert inside one transaction.

## Setup Before Deploying
```bash
cd step-06-neon-production
npx wrangler hyperdrive create learn-mcp-neon --connection-string="<NEON_STEP_06_CONNECTOR_URL>" --caching-disabled=true
# Copy hyperdrive id into wrangler.jsonc
```

## Reflections

- **What I learned:** Enforcing Neon row-level security (`USING` and `WITH CHECK` on `current_setting('app.tenant_id', true)`) via a single transaction helper and `NOBYPASSRLS` role.
- **What was hard and how I got past it:** Ensuring Hyperdrive query caching stays disabled so one tenant's cached query never leaks to another.
- **What I will learn next on my own:** Routing shared-tier vs dedicated-enterprise databases behind one tenant context in Step 7.
