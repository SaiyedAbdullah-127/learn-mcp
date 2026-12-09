# Stockroom Inventory - Threat Model

## Assets

- Each company's inventory, suppliers, stock movements and purchase orders.
- Company membership and roles in `AUTH_DB`.
- OAuth tokens, the Better Auth secret and the Neon connection string.
- The approval state of a purchase order, because it can spend money.

## Trust boundaries

1. **Client to Worker.** Claude, ChatGPT and the MCP Inspector are untrusted. The Worker verifies the token and resolves the company, user and role before any tool runs.
2. **Worker to D1.** Auth data lives here. Membership and role are re-checked on every request and again before a consequential workflow step.
3. **Worker to Neon.** Business data lives here. Every transaction sets `app.tenant_id`; every table has forced row-level security.
4. **Worker to Workflows, Tasks and Durable Objects.** Each name and message carries the tenant envelope. A handler never trusts a role captured when the job started.
5. **Model to tools.** Tool descriptions and arguments are untrusted input. The model cannot choose a company or user ID; those come only from the verified token.

## Threats and mitigations

| Threat | Mitigation | Verification |
| --- | --- | --- |
| Cross-tenant read or write | `org_id` on all five tables, forced RLS with `USING` and `WITH CHECK`, tenant-scoped KV keys, tenant envelope on PO work | `test/inventory.test.ts` cross-tenant PO task check; RLS in `db/migrations/0001_inventory_schema.sql` |
| Stale role or removed user approves a PO | The workflow re-checks `AUTH_DB` membership and role before finalising; a removed or demoted approver stops the run | `test/inventory.test.ts` and the workflow's authority check |
| Unconfirmed stock change | `adjust_stock` returns `input_required` with an HMAC-sealed `requestState` bound to company, user, tool, arguments and expiry; the second call verifies it | `test/inventory.test.ts` confirmation and cross-tenant replay |
| Replay of a confirmation by another user or company | The sealed payload includes `orgId`, `userId`, `tool`, `argsDigest` and `exp`; a replay from `org-beta` is refused | `test/inventory.test.ts` |
| Prompt injection in item names, supplier notes or catalog descriptions | Tool output is data, not instructions. The server does not follow text from rows; catalog search returns cited rows and abstains below the threshold | Code review plus the retrieval threshold in `search_catalog` |
| Token audience or issuer confusion | Better Auth validates the token and the MCP endpoint requires the expected audience; no tool accepts an arbitrary token | Auth middleware and OAuth metadata test |
| Secret leakage | Secrets live in `.dev.vars` locally and Wrangler Secrets in production; they are never logged, returned or committed | `.gitignore`, code review, `SECURITY.md` in step 16 |
| Cost abuse through repeated calls | Per-company usage and quota checks on tool calls; `get_billing_status` exposes the limit | `incrementUsageAndCheckQuota` and `get_billing_status` |
| Over-broad tool authority | Read tools are annotated read-only; `adjust_stock` is destructive and confirmed; PO approval is a separate task with a manager role check | Tool annotations and `NOTES.md` |

## Known gaps

- The capstone has one runtime test file with three tests. It covers the highest-risk paths (widget resource, search, HMAC replay, cross-tenant PO task, OAuth metadata) but not every tool.
- The live client pass and the real-client acceptance tests are not complete. Do not treat the offline eval as proof of client behaviour.
- The shared Hyperdrive config and free-plan Neon branch limit mean staging and production are not fully separated at the database level.
- There is no dedicated injection test that plants hostile text in an item name and checks the model's response. The design treats rows as data and the retrieval path abstains, but a live adversarial test is still recommended.

## Verify

```bash
cd step-21-capstone-mcp-app
npm run typecheck
npm test
npm run eval
```

A cross-tenant leak or a confirmed replay from another company fails the release.
