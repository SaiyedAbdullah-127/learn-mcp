Live MCP URL: `https://learn-mcp-step-12.abdullah-fde.workers.dev/mcp`

# Step 12 Notes — Background Bulk Imports

## Architecture & Free-Tier Note
- **Queue binding status:** Cloudflare Queues (`queues.producers` / `queues.consumers`) require the **Workers Paid** plan. Because this project deploys strictly on the **Cloudflare Workers Free plan**, `wrangler.jsonc` does **not** bind `BULK_IMPORT_QUEUE`.
- **Execution path:** `bulk_import_orders` inspects `env.BULK_IMPORT_QUEUE` at runtime; when unbound on the Free tier, it runs the exact same idempotent `processBulkImportBatch()` handler inline so learners can test bulk imports end-to-end without paid bindings.
- **Queue consumer readiness:** `src/index.ts` exports the Cloudflare `queue(batch, env)` handler and `src/bulk-import.ts` implements:
  - Per-message idempotency (`org:<orgId>:import-dedup:<idempotencyKey>`).
  - Runtime authority re-check against `AUTH_DB` (`member` role in D1) immediately before writing to Neon (blocking demoted or removed users mid-run).
  - Failed-row / dead-letter error tracking in `org:<orgId>:import-status:<jobId>`.
- **Verification:** `test/queues.test.ts` and `test/cross-tenant.test.ts` verify idempotent processing, mid-run demotion/removal blocking, and cross-tenant isolation.

## Reflections

- **What I learned:** Designing idempotent bulk-import consumers with mid-run D1 authority re-checks and dead-letter handling.
- **What was hard and how I got past it:** Documenting honestly in `NOTES.md` when Cloudflare Workers Free uses the synchronous fallback path (`processBulkImportBatch`) instead of a paid Queue binding.
- **What I will learn next on my own:** Orchestrating durable multi-step approvals with Cloudflare Workflows in Step 13.
