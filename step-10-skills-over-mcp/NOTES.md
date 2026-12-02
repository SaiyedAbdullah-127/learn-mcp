Live MCP URL: `https://learn-mcp-step-10.abdullah-fde.workers.dev/mcp`

# Step 10 Notes — Skills over MCP

- Added `monthly-sales-review` (`skill://stockroom/monthly-sales-review/SKILL.md`, `cacheScope: "public"`) and per-company `company-playbook` (`skill://stockroom/company-playbook/SKILL.md`, `cacheScope: "private"`).
- Added `list_skills` and admin-only `update_company_playbook` tools; admin-supplied values are sanitized and serialized inside a fenced JSON data block so they cannot act as prompt instructions.
- Verified cross-tenant skill isolation and role enforcement in `test/skills.test.ts`.
