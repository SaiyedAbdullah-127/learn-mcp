Live MCP URL: `https://learn-mcp-step-10.abdullah-fde.workers.dev/mcp`
Project defence: see the section at the end of these notes.

# Step 10 Notes — Skills over MCP

- Added `monthly-sales-review` (`skill://stockroom/monthly-sales-review/SKILL.md`, `cacheScope: "public"`) and per-company `company-playbook` (`skill://stockroom/company-playbook/SKILL.md`, `cacheScope: "private"`).
- Added `list_skills` and admin-only `update_company_playbook` tools; admin-supplied values are sanitized and serialized inside a fenced JSON data block so they cannot act as prompt instructions.
- Verified cross-tenant skill isolation and role enforcement in `test/skills.test.ts`.

## Project defence

- Defence video: *(record up to five minutes, upload it, and paste the link here)*
- One tool explained end to end: `list_skills` or `update_company_playbook`.
- One tenant-isolation decision: per-company skills are served only to that company, and a private result returns `cacheScope: "private"`.
- One change you made: *(describe one change from the first draft and why)*

## Reflections

- **What I learned:** Exposing reusable playbooks as `skill://` MCP resources with private cache scoping for company-specific skills.
- **What was hard and how I got past it:** Ensuring company playbooks are never served across tenants or cached in shared caches.
- **What I will learn next on my own:** Coordinating strongly consistent per-user draft orders and rate limits with Durable Objects in Step 11.
