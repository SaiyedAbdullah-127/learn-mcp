Live MCP URL: `https://learn-mcp-step-15.abdullah-fde.workers.dev/mcp`

# Step 15 Notes — MCP Events

- Added tenant-scoped event log (`src/events.ts`) with monotonic per-company sequence numbers and `TenantEnvelope` metadata.
- Added `publish_order_event` and `poll_events` (`cacheScope: "private"`).
- Verified cross-tenant event isolation in `test/events.test.ts`.
