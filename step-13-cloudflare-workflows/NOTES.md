Live MCP URL: `https://learn-mcp-step-13.abdullah-fde.workers.dev/mcp`

# Step 13 Notes — Durable Jobs with Cloudflare Workflows

- Added `OrderApprovalWorkflow` (`WorkflowEntrypoint`) in `src/workflows/order-approval.ts` with `step.do`, `step.waitForEvent("approval-decision")`, `step.sleep`, and runtime authority re-checking against `AUTH_DB`.
- Exposed `start_order_approval`, `get_approval_status`, and admin-only `send_approval_decision` tools with tenant-scoped KV tracking (`kvKey(orgId, "workflow:<id>")`).
- Verified workflow launch and cross-tenant status isolation in `test/workflow.test.ts`.

## Reflections

- **What I learned:** Using Cloudflare Workflows for durable multi-step order approvals that survive Worker restarts and re-check authority before writing.
- **What was hard and how I got past it:** Giving each step its own unique Workflow name (`order-approval-workflow-step-NN`) so later deploys never overwrite earlier steps.
- **What I will learn next on my own:** Exposing long-running Workflows through the MCP Tasks protocol in Step 14.
