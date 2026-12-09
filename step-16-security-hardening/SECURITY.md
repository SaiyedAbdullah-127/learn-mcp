# Stockroom MCP Server — Security

This document covers the threat model for the Stockroom sales server, the controls that answer each threat, and the test that proves the control still works. It is written for the step 16 server and applies to every later step that copies it.

## Assets and trust boundaries

- **Tenant data:** orders, customers, products, drafts, tasks, events, skills, audit entries and billing usage for each company.
- **Identity:** Better Auth sessions, OAuth access tokens, company membership and roles.
- **Secrets:** `BETTER_AUTH_SECRET`, the Neon connection string, Stripe keys and other Wrangler secrets.
- **Execution state:** Durable Object drafts, queue messages, workflow runs and task records.

The only trusted source of company and user identity is the verified token, resolved once per request by `src/tenant.ts`. Tool inputs never choose a company or a user.

## Threat model

| Threat | Control | Proof |
| --- | --- | --- |
| Cross-tenant read or write through a guessed order, task, event or draft ID | Every business table carries `org_id`; Neon RLS is forced with `current_setting('app.tenant_id', true)`; Durable Object names and KV keys include the company. | `test/durable-object.test.ts`, `test/events.test.ts`, `test/tasks.test.ts`, `test/workflow.test.ts`, `test/skills.test.ts` |
| A caller injects another company name or `orgId` into a tool argument | Tool schemas do not accept `orgId` or `userId`; the tenant comes from the verified token, and membership and role are re-read from `AUTH_DB` on every request. | Tool schemas in `src/index.ts`; `src/tenant.ts` |
| A shared cache or list result leaks one company's answer to another | Caller-dependent tools and resources return `cacheScope: "private"`; per-company skills and playbooks are scoped by `org:<orgId>`. | `test/events.test.ts`, `test/tasks.test.ts`, `test/skills.test.ts` |
| A removed or demoted user's queued job still writes | Queue and workflow handlers re-check the user's current membership and role in `AUTH_DB` immediately before each consequential write. | `test/queues.test.ts` (removed and demoted cases) |
| A destructive or costly action runs without consent | `cancel_order` and other destructive tools return `input_required` with an HMAC-SHA256 sealed `requestState`; a plain two-call fallback is supported. | `test/security.test.ts` |
| A confirmation is replayed by another user or company, or after expiry | The sealed payload binds `orgId`, `userId`, `tool`, `argsDigest` and `exp` (five-minute TTL); the caller's current identity must match. | `test/security.test.ts` |
| Prompt injection through a company playbook or document text | Admin text is stripped of control headings and wrapped in an untrusted JSON data fence before it reaches the model. | `test/skills.test.ts` |
| Secret leakage in logs, responses or the repository | Secrets live in `.dev.vars` and Wrangler Secrets; `.gitignore` excludes `.dev.vars`; tool responses never return credentials. | `.gitignore`, `.dev.vars.example`, code review |
| A token for one resource is used against another | OAuth metadata advertises the `/mcp` resource and supported bearer method; the server rejects requests without a tenant context. | `src/index.ts`, `test/security.test.ts` |

## Cross-tenant attack checks

- **Guessed IDs:** a second company calling `get_draft_order`, `get_task`, `get_approval_status` or `poll_events` receives an empty or not-found result, never the first company's row. The Durable Object test saves a draft as `org-alpha` and confirms `org-beta` sees none.
- **Injected company names:** no tool accepts a company identifier. A caller cannot ask for `org-beta` data by putting `orgId` or a company name in the arguments; the server ignores unknown fields and uses the token's company.
- **Shared caches:** every list, read and event result that depends on the caller is marked `cacheScope: "private"`, so a shared cache cannot serve it to another company.
- **Stale authority:** queue and workflow tests remove or demote a user after the job starts and confirm the handler records `denied_revoked_authority` and writes nothing.

## Operational rules

1. Never commit `.dev.vars`, connection strings, Stripe keys or tokens. Commit `.dev.vars.example` with placeholders only.
2. Run `npm test` before every release; the security tests are part of the suite.
3. Rotate `BETTER_AUTH_SECRET` and database credentials if a secret is exposed.
4. Keep Neon RLS enabled and the connector role without `BYPASSRLS`.
5. Keep the audit log append-only from the application's point of view and review denied entries.

## Known limits

- The local eval harness is an offline routing check. It proves that the expected tool is selected for a fixed prompt set, not that a live model behaves identically. Run the manual pass in Claude and ChatGPT before a release.
- The current free-plan Neon project has a branch limit. Steps that cannot have their own branch share the nearest earlier branch; see each step's `NOTES.md` for the exact branch and the verification command.
- A custom domain and separate staging/production Cloudflare resources depend on the account plan; the deployment checklist records what is configured and what remains.

## Verify

```bash
cd step-16-security-hardening
npm test
```

The suite includes the cross-tenant, stale-authority, injection and confirmation tests listed above.
