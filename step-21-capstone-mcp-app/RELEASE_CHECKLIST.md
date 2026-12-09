# Stockroom Inventory - Release Checklist

## Pre-deploy gates

- [x] `npm run build:widgets` produces `src/widgets/dist/inventory-dashboard.html`
- [x] `npm run typecheck` passes with 0 errors
- [x] `npm test` passes (3 runtime tests)
- [x] `npm run eval` passes 25/25 offline prompts
- [ ] Live Claude and ChatGPT pass with the final screenshots
- [ ] Secrets configured with `wrangler secret put` (`BETTER_AUTH_SECRET`, `NEON_URL`)
- [ ] D1 auth migrations applied to the target account
- [ ] Neon `step-21-capstone` branch migrated and seeded

## Staging and production

- [x] `wrangler.jsonc` defines `env.staging` (`learn-mcp-step-21-staging`) and `env.production` (`learn-mcp-step-21`)
- [x] `npm run deploy:staging` and `npm run deploy:prod` use `--env`
- [ ] Staging deployed and tested
- [x] Production Worker live at `https://learn-mcp-step-21.abdullah-fde.workers.dev/mcp` (401 without a token)
- [ ] Custom domain, if the client requires one

## Cross-client matrix

| Client | Transport | Auth | Tools and widget | Status |
| --- | --- | --- | --- | --- |
| claude.ai | Streamable HTTP `/mcp` | Better Auth OAuth | Standard MCP Apps `ui://` | Pending final live pass |
| Claude Desktop | Streamable HTTP `/mcp` | Better Auth OAuth | Standard MCP Apps `ui://` | Pending final live pass |
| ChatGPT Plugins | Streamable HTTP `/mcp` | Better Auth OAuth | Standard MCP Apps `ui://` | Pending final live pass |

## Rollback

1. `npx wrangler deployments list` to find the last healthy version.
2. `npx wrangler rollback <VERSION_ID>` to restore it.
3. Verify `/.well-known/oauth-protected-resource` returns 200 and an unauthenticated `GET /mcp` returns 401.
4. Re-run the three smoke prompts: low stock, catalog search, billing status.
