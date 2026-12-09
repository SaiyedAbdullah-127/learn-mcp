Live MCP URL: `https://learn-mcp-step-14.abdullah-fde.workers.dev/mcp`

# Step 14 Notes — Long-Running Work with MCP Tasks

## Architecture & Implementation
- **Workflow engine:** Backed by Cloudflare Workflows (`OrderApprovalWorkflow`, named `order-approval-workflow-step-14` in `wrangler.jsonc` so it does not collide with other steps).
- **MCP Tasks protocol support:** `/mcp` handles task-augmented `tools/call` (`params.task`) plus `tasks/get`, `tasks/list`, `tasks/result`, and `tasks/cancel` JSON-RPC methods with tenant-scoped KV task state (`org:<orgId>:task:<taskId>`).
- **Portable tool fallbacks:** Exposes `create_order_approval_task`, `get_task`, `list_tasks`, and `cancel_task` as standard tools alongside the protocol methods.
- **Tenant isolation:** Every `tasks/*` RPC call and fallback tool scopes lookups strictly by the verified `tenant.orgId`, returning `cacheScope: "private"` on list responses and rejecting cross-company task IDs.

## Client Support Status
- `@modelcontextprotocol/server` v2.4.0 includes the MCP Tasks wire schemas (`TaskSchema`, `GetTaskRequestSchema`, `ListTasksRequestSchema`, `CancelTaskRequestSchema`, `GetTaskPayloadRequestSchema`) without a high-level SDK runtime helper, so task RPCs are wired directly on the `/mcp` handler.
- **claude.ai / Claude Desktop & ChatGPT:** Current hosted clients primarily invoke standard `tools/call` rather than issuing `tasks/*` protocol requests; both clients work via the fallback tools (`create_order_approval_task`, `list_tasks`, `get_task`, `cancel_task`), while `test/tasks.test.ts` verifies the full `tasks/*` JSON-RPC protocol over `/mcp`.

## Reflections

- **What I learned:** Implementing MCP Tasks JSON-RPC (`tools/call` with `params.task`, `tasks/get`, `tasks/list`, `tasks/result`, `tasks/cancel`) backed by `OrderApprovalWorkflow`.
- **What was hard and how I got past it:** Diagnosing and fixing `invalid_target` on fresh per-step D1 databases by adding `ensureOAuthResource` and `0003_fix_oauth_columns.sql`.
- **What I will learn next on my own:** Publishing and subscribing to tenant-scoped MCP Events in Step 15.
