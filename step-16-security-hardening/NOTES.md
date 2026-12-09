Live MCP URL: `https://learn-mcp-step-16.abdullah-fde.workers.dev/mcp`

# Step 16 Notes — Threat Model & Security Hardening

## What Was Built
- **Threat model (`THREAT_MODEL.md`):** Documents tenant spoofing, confirmation replay, secret leakage, prompt injection, and stale-authority risks with concrete mitigations.
- **HMAC-sealed confirmations (`src/security.ts`, `cancel_order`):**
  - `sealRequestState` and `verifyRequestState` bind every confirmation token to `orgId`, `userId`, `tool`, SHA-256 argument digest, and a 5-minute expiry.
  - Signing key is loaded strictly from the `CONFIRMATION_HMAC_SECRET` Wrangler secret via `resolveConfirmationSecret(env)` (no hardcoded fallback in source).
- **Audit logging (`appendAuditLog`, `get_audit_log`):** Records allowed and denied security-sensitive actions per company (`org:<orgId>:audit:log`) with `cacheScope: "private"`.
- **Verification:** `test/security.test.ts` and `test/cross-tenant.test.ts` verify cross-tenant replay rejection, argument tampering rejection, and D1 role re-checks.

## Reflections

- **What I learned:** Binding HMAC-SHA256 confirmation tokens to company, user, tool, arguments, and expiry, with the signing key stored in `CONFIRMATION_HMAC_SECRET`.
- **What was hard and how I got past it:** Removing all hardcoded fallback secrets from `security.ts` so a missing secret fails closed.
- **What I will learn next on my own:** Measuring tool selection with 30-prompt evals and structured OpenTelemetry logs in Step 17.
