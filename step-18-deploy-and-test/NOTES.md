Live MCP URL: `https://learn-mcp-step-18.abdullah-fde.workers.dev/mcp`

# Step 18 Notes — Production Deploy & Cross-Client Testing

- Configured `staging` and `production` environments in `wrangler.jsonc` and added `deploy:staging` / `deploy:prod` scripts in `package.json`.
- Documented pre-deploy gates, cross-client matrix (Claude.ai, Claude Desktop, ChatGPT Plugins), and `wrangler rollback` procedure in `RELEASE_CHECKLIST.md`.
- Note: Live `wrangler deploy` is deferred until user connects Cloudflare Free account. All local typechecks, Workers runtime tests, and evals pass.
