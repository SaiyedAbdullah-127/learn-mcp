# Stockroom Sales Assistant - MCP Directory and ChatGPT Plugin Listing

- **App name:** Stockroom Sales Assistant
- **Tagline:** Multi-tenant AI sales operations, semantic policy search, and generative-UI dashboards on Neon and Cloudflare Workers.
- **Endpoint:** `https://learn-mcp-step-20.abdullah-fde.workers.dev/mcp` (Streamable HTTP)
- **Authentication:** Better Auth OAuth 2.1 with the organization plugin; metadata at `/.well-known/oauth-protected-resource`
- **Supported clients:** claude.ai, Claude Desktop, ChatGPT Plugins (custom MCP server)
- **Plans:** Free (25 calls/day), Pro ($49/month, 500 calls/day), Enterprise (dedicated Neon database and SSO)
- **Support:** `support@example.com` (replace with a monitored address before listing)
- **Screenshots:** `claude.png`, `chatgpt.png` (retake after the final deploy)

## Reviewer test plan

1. Connect the endpoint and complete OAuth with a test company.
2. Ask for a sales summary and confirm the dashboard appears.
3. Ask for a policy answer and confirm the citation or abstention.
4. Save a draft order, then cancel it with the confirmation gate.
5. Ask for billing status and confirm the plan and usage.
