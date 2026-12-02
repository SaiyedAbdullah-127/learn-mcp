# Stockroom MCP Server — Threat Model (Step 16)

| Threat | Mitigation | Verification |
| --- | --- | --- |
| Cross-tenant data leak | `org_id` on every table + forced Neon RLS (`current_setting('app.tenant_id', true)`) + `kvKey(orgId, ...)` | `test/cross-tenant.test.ts`, `test/events.test.ts` |
| Stale role / removed user in async jobs | Queue & Workflow handlers re-check `AUTH_DB` `member.role` right before writes | `test/queues.test.ts` |
| Prompt injection via company playbook or docs | Admin text stripped of control headings and wrapped in untrusted JSON data fence | `test/skills.test.ts` |
| Unconfirmed destructive or costly actions | Stateless `input_required` elicitation + 2-call fallback with HMAC-SHA256 sealed `requestState` | `test/security.test.ts` |
| `requestState` replay across users/companies | Payload binds `orgId`, `userId`, `tool`, `argsDigest`, and `exp` (5-min TTL) | `test/security.test.ts` |
| Secret leakage | Secrets stored in `.dev.vars` / Wrangler Secrets only; never logged or returned | Code review + `.gitignore` |
