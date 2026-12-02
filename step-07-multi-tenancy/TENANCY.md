# Tenancy Architecture Decision Record (Stockroom)

## Isolation Models Compared

| Model | Isolation | Cost & Ops | Migrations | Chosen For |
| :--- | :--- | :--- | :--- | :--- |
| **Shared Tables + RLS** | Enforced by Postgres `FORCE ROW LEVEL SECURITY` on `org_id` | Lowest cost; single pool | One migration pass | **Standard / Small Distributors (Default)** |
| **Schema per Tenant** | Separate Postgres schema per company | Medium; schema bloat at 1,000+ tenants | Loops over N schemas | Not used |
| **Database per Tenant** | Separate Neon database / Hyperdrive config | Higher cost; strongest physical & noisy-neighbor isolation | Loops over enterprise DBs | **Enterprise Tier** |

## Decision
1. **Identity & Tenant Source:** `orgId`, `userId`, `role`, and `tier` are resolved once per request in `src/tenant.ts` from the verified Bearer token and re-checked against D1 `member` on every request. No tool ever accepts `orgId` or `userId` as input.
2. **Routing:** Tools call `withTenantDb(env, ctx, fn)` without knowing whether the tenant uses the shared RLS database or a dedicated enterprise Neon database.
3. **Scoping Helpers:** All KV keys (`org:<orgId>:...`), Durable Object names (`org:<orgId>:user:<userId>`), and background envelopes (`{ orgId, userId, requestId }`) are constructed through `src/tenant.ts`.
