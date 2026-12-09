Live MCP URL: `https://learn-mcp-step-04.abdullah-fde.workers.dev/mcp`  
Project defence: see the section at the end of these notes.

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

## Project defence

- Defence video: *(record up to five minutes, upload it, and paste the link here)*
- One tool explained end to end: *(for example `list_company_members` or a notes tool)*
- One tenant-isolation decision: *(the token-derived `orgId`, the D1 membership re-check, or the KV key prefix)*
- One change you made: *(describe one change from the first draft and why)*

## Reflections

- **What I learned:** How Better Auth with the `organization` plugin on D1 issues OAuth tokens and refuses unauthenticated `/mcp` requests with `401` and `WWW-Authenticate`.
- **What was hard and how I got past it:** Wiring OAuth protected-resource metadata (`/.well-known/oauth-protected-resource`) so both Claude and ChatGPT discover sign-in cleanly.
- **What I will learn next on my own:** Connecting the MCP server to Neon Postgres with a normalized 3NF schema in Step 5.
