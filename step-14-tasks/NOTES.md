Live MCP URL: `https://learn-mcp-step-14.abdullah-fde.workers.dev/mcp`

# Step 14 Notes — Long-Running Work with MCP Tasks

- Added MCP Tasks (`src/tasks.ts`) backed by Step 13's `OrderApprovalWorkflow`.
- Exposed `create_order_approval_task`, `get_task`, `list_tasks` (`cacheScope: "private"`), and `cancel_task`, all scoped to `tenant.orgId` in KV.
- Verified task lifecycle and cross-tenant isolation in `test/tasks.test.ts`.
