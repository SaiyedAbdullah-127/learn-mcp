# Step 18 — Production Release & Cross-Client Checklist

## Pre-Deploy Gates
- [x] `npm run typecheck` passes with 0 errors
- [x] `npm test` passes (all Workers runtime & cross-tenant tests)
- [x] `npm run eval` passes (100% prompt-to-tool accuracy)
- [ ] Secrets configured via `wrangler secret put` (`BETTER_AUTH_SECRET`, `NEON_DATABASE_URL`)

## Cross-Client Verification Matrix
| Client | Transport | Auth (OAuth) | Tools + UI Widgets | Status |
| --- | --- | --- | --- | --- |
| claude.ai | Streamable HTTP `/mcp` | Better Auth OAuth | Standard MCP Apps `ui://` | Ready for live URL |
| Claude Desktop | Streamable HTTP `/mcp` | Better Auth OAuth | Standard MCP Apps `ui://` | Ready for live URL |
| ChatGPT Plugins | Streamable HTTP `/mcp` | Better Auth OAuth | Standard MCP Apps `ui://` | Ready for live URL |

## Rollback Procedure
1. `npx wrangler deployments list` to identify the last healthy version ID.
2. `npx wrangler rollback <VERSION_ID>` to restore immediately.
3. Verify `/.well-known/oauth-protected-resource` returns HTTP 200.
