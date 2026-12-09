# Stockroom Inventory - MCP Directory and ChatGPT Plugin Listing

- **App name:** Stockroom Inventory
- **Tagline:** Ask for stock, search the catalog by description, adjust quantities safely, and approve purchase orders without leaving chat.
- **Endpoint:** `https://learn-mcp-step-21.abdullah-fde.workers.dev/mcp` (Streamable HTTP)
- **Authentication:** Better Auth OAuth 2.1 with the organization plugin; protected-resource metadata at `/.well-known/oauth-protected-resource`
- **Supported clients:** claude.ai, Claude Desktop, ChatGPT Plugins (custom MCP server)
- **Plans:** Starter $0 (25 calls/day), Growth $49/month (500 calls/day, semantic search), Enterprise $299/month (unlimited, SSO, dedicated Neon database)
- **Category:** Business operations / Inventory
- **Screenshots:** `claude.png`, `chatgpt.png` (replace with the final live screenshots before submitting)
- **Support:** `support@example.com` (replace with a monitored address before listing)

## Reviewer test plan

1. Connect the endpoint and complete OAuth with a test company.
2. Ask "What is running low?" and confirm the stock table appears.
3. Ask "Find waterproof shipping labels" and confirm a cited catalog hit or an abstention.
4. Ask to reduce a SKU by two and confirm the confirmation gate appears.
5. Start a PO approval and check the task status.
6. Ask for billing status.

## Listing notes

- The product is multi-tenant. Each company sees only its own data through Neon row-level security.
- The live endpoint is a production Worker; the staging Worker is configured but not deployed.
- The current release has one widget (KPI cards plus stock table). The reorder form and purchase-order card are a known gap in `NOTES.md`.
