Live MCP URL: `https://learn-mcp-step-12.abdullah-fde.workers.dev/mcp`

# Step 12 Notes — Background Bulk Imports with Queues

- Configured `BULK_IMPORT_QUEUE` (`stockroom-bulk-import`) with a dead-letter queue (`stockroom-bulk-import-dlq`) in `wrangler.jsonc`.
- Added `bulk_import_orders` and `get_import_status` tools plus the `queue()` consumer handler in `src/bulk-import.ts`.
- Enforced idempotency via `import-dedup:<idempotencyKey>` and runtime authority re-checking in `AUTH_DB` right before Neon writes (verified removal & demotion mid-run in `test/queues.test.ts`).
