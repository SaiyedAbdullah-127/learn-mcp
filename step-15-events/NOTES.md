Live MCP URL: `https://learn-mcp-step-15.abdullah-fde.workers.dev/mcp`

# Step 15 Notes — Events & Tenant-Scoped Activity Feed

## What Was Built
- **Event publishing & polling (`src/events.ts`, `publish_order_event`, `poll_events`):**
  - `publish_order_event` validates event type and payload, attaches the verified `orgId`, `userId`, and `requestId` envelope, and appends the event under `org:<orgId>:events:feed`.
  - `poll_events` supports cursor-based (`sinceId`) polling scoped strictly to the signed-in company and returns `cacheScope: "private"` so one company's events are never served from a shared cache to another.
- **Verification:** `test/events.test.ts` and `test/cross-tenant.test.ts` verify event publishing, cursor polling, private cache scoping, and cross-tenant isolation.

## Project defence

- Defence video: *(record a short screen recording explaining this milestone, upload to YouTube, and paste the link here)*

## Reflections

- **What I learned:** Recording and broadcasting tenant-scoped Stockroom events with strict `orgId` scoping.
- **What was hard and how I got past it:** Ensuring event streams and OAuth resource registration work cleanly on an isolated per-step D1 database.
- **What I will learn next on my own:** Hardening destructive tools with HMAC-sealed confirmations and threat modeling in Step 16.
