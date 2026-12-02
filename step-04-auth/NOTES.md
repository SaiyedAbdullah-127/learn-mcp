Live MCP URL: `https://learn-mcp-step-04.abdullah-fde.workers.dev/mcp`  
Milestone 1 Defence Video: *(record <= 5 min walkthrough and paste link here)*

# Step 04: Authorization with Better Auth and D1 — Notes

## What Was Built
- Protected `/mcp` with OAuth 2.1 Bearer authentication backed by **Better Auth** (`@better-auth/oauth-provider` + `organization` + `jwt` plugins) and **Cloudflare D1** (`AUTH_DB` binding).
- Exposed OAuth discovery endpoints:
  - `/.well-known/oauth-protected-resource`
  - `/.well-known/oauth-authorization-server`
  - `/.well-known/openid-configuration`
- Every user gets a personal organization on first sign-up (`databaseHooks.user.create.after`).
- Every request to `/mcp` resolves `{ userId, orgId, role }` from the verified token and **re-checks `member` in D1**, so role changes or removals apply immediately.
- Scoped all KV notes keys to `org:<orgId>:user:<userId>:note:<noteId>` and added an admin-only `list_company_members` tool (`403 Forbidden` for non-admins).

## Setup Before Deploying
```bash
cd step-04-auth
npx wrangler d1 create learn-mcp-auth
# Copy database_id into wrangler.jsonc
npx wrangler d1 migrations apply learn-mcp-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put BETTER_AUTH_URL
```
