Live MCP URL: `https://learn-mcp-step-20.abdullah-fde.workers.dev/mcp`

# Step 20 Notes — Billing and Distribution

- Added per-company Stripe Test Mode plan management (`free`, `pro`, `enterprise`) and daily usage quotas in `src/billing.ts`.
- Implemented `create_checkout_session` with URL-mode elicitation + HMAC-sealed `requestState` bound to `orgId` and `userId`.
- Added marketplace/directory listing metadata in `DIRECTORY_LISTING.md` and verified in `test/billing.test.ts`.
