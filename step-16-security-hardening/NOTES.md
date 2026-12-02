Live MCP URL: `https://learn-mcp-step-16.abdullah-fde.workers.dev/mcp`

# Step 16 Notes — Threat Model and Security Hardening

- Documented the Stockroom threat model in `THREAT_MODEL.md`.
- Implemented HMAC-SHA256 sealed `requestState` (`src/security.ts`) bound to `orgId`, `userId`, `tool`, `argsDigest`, and 5-minute `exp` for destructive `cancel_order` (`input_required` + 2-call fallback).
- Added company-scoped `audit:log` + `get_audit_log` and verified cross-tenant replay rejection in `test/security.test.ts`.
