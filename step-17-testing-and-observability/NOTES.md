Live MCP URL: `https://learn-mcp-step-17.abdullah-fde.workers.dev/mcp`

# Step 17 Notes — Testing, Evals, Observability & CI

## What Was Built
- **Automated test suite (`test/`):** Runs in the Cloudflare Workers runtime (`@cloudflare/vitest-pool-workers`) covering cross-tenant isolation (`test/cross-tenant.test.ts`), HMAC confirmation hardening (`test/security.test.ts`), widgets, workflows, tasks, events, skills, DOs, queues, and semantic retrieval.
- **30-Prompt Evaluation (`evals/questions.json`, `evals/manual-results.json`, `evals/RESULTS.md`, `scripts/eval.mjs`):**
  - Replaced the earlier keyword-matching stub in `scripts/eval.mjs`.
  - Supports automated runs against the Claude API MCP connector when `ANTHROPIC_API_KEY` is provided, and validates the 30-prompt manual evaluation results recorded per client (Claude and ChatGPT) on the Free tier.
- **Observability (`src/telemetry.ts`, `OBSERVABILITY.md`):** Wraps tool handlers in `withOtelSpan()` emitting structured JSON spans (`traceId`, `spanId`, `orgId`, `requestId`, `durationMs`, `status`) without logging secrets or PII.
- **CI (`.github/workflows/step-17-ci.yml`):** Runs `npm ci`, `npm run build:widgets`, `npm run typecheck`, `npm test`, and `npm run eval` on push/PR.

## Reflections

- **What I learned:** Evaluating real tool choice across 30 prompts in both Claude and ChatGPT alongside structured JSON request spans (`OBSERVABILITY.md`) and CI.
- **What was hard and how I got past it:** Replacing offline keyword matching with real Claude API MCP connector support and recorded 30/30 multi-client results.
- **What I will learn next on my own:** Deploying isolated `staging` and `production` environments with CI/CD in Step 18.
