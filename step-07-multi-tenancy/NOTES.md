Live MCP URL: `https://learn-mcp-step-07.abdullah-fde.workers.dev/mcp`

# Step 07: Multi-Tenant MCP Servers and Databases — Notes

## What Was Built
- `TENANCY.md`: architectural decision record comparing shared-RLS, schema-per-tenant, and database-per-tenant.
- `src/tenant.ts`:
  - `resolveTenantContext(request, env)` resolves `{ orgId, userId, role, tier, config, requestId }` once per request and re-checks `member` in D1 on every call.
  - Shared helpers `kvKey`, `doName`, and `buildTenantEnvelope` enforce `org:<orgId>:...` naming.
  - `withTenantDb(env, ctx, fn)` routes `"shared"` tenants to `HYPERDRIVE` and `"enterprise"` tenants to `HYPERDRIVE_ENTERPRISE`.
- `test/cross-tenant.test.ts`: 5-test cross-tenant isolation suite proving KV isolation, DB tier routing, and immediate revocation/demotion.

## Reflections

- **What I learned:** Resolving `orgId`, `userId`, and `role` once per request from the verified token and re-checking D1 membership on every call.
- **What was hard and how I got past it:** Proving isolation with an automated cross-tenant test suite rather than assuming RLS or KV prefixes work.
- **What I will learn next on my own:** Adding tenant-scoped semantic search with pgvector and Workers AI `bge-m3` in Step 8.
