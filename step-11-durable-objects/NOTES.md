Live MCP URL: `https://learn-mcp-step-11.abdullah-fde.workers.dev/mcp`

# Step 11 Notes — Per-User State with Durable Objects

- Added SQLite-backed `DraftOrderDO` (`new_sqlite_classes: ["DraftOrderDO"]` in `wrangler.jsonc`), keyed by `doName(tenant.orgId, tenant.userId)` (`org:<orgId>:user:<userId>`).
- Added `save_draft_order` (with per-minute sliding-window rate limiting), `get_draft_order`, and `submit_draft_order` (transactional Neon write + DO cleanup).
- Verified cross-tenant/cross-user isolation and submit cleanup in `test/durable-object.test.ts`.

## Reflections

- **What I learned:** Naming Durable Objects with `org:<orgId>:user:<userId>` from the verified tenant context for strongly consistent drafts and rate limits.
- **What was hard and how I got past it:** Keeping Durable Objects strictly for small per-key state while Neon remains the business source of truth.
- **What I will learn next on my own:** Handling bulk imports asynchronously with Queues and idempotent consumers in Step 12.
