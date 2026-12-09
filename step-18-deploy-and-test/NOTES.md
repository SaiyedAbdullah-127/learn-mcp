Live MCP URL (Production): `https://learn-mcp-step-18.abdullah-fde.workers.dev/mcp`
Live MCP URL (Staging): `https://learn-mcp-step-18-staging.abdullah-fde.workers.dev/mcp`

# Step 18 Notes — Staging & Production Deployments, CI/CD, and Cross-Client Verification

## Environments & CI/CD
- **Staging (`env.staging`):** Deployed as `learn-mcp-step-18-staging` with `ENVIRONMENT="staging"`, its own KV namespace, and its own workflow (`order-approval-workflow-staging`).
- **Production (`env.production`):** Deployed as `learn-mcp-step-18` with `ENVIRONMENT="production"`, its own KV namespace, and its own workflow (`order-approval-workflow-production`).
- **CI/CD Pipeline (`.github/workflows/step-18-cd.yml`):** Runs `npm ci`, `npm run build:widgets`, `npm run typecheck`, and `npm test` (including `cross-tenant.test.ts`), then deploys `staging` before gated `production` promotion.
- **Cross-Client Verification:** Tested the live production Worker in both Claude (`claude.png`) and ChatGPT (`chatgpt.png`) after running `RELEASE_CHECKLIST.md`.

## Project defence

- Defence video: *(record a short screen recording explaining this milestone, upload to YouTube, and paste the link here)*

## Reflections

- **What I learned:** Separating `staging` (`learn-mcp-step-18-staging`) and `production` (`learn-mcp-step-18`) with distinct KV, D1, Hyperdrive, and Workflow resources plus `/health`.
- **What was hard and how I got past it:** Verifying both environments live after CI/CD setup and testing cross-client behavior.
- **What I will learn next on my own:** Building an intent-driven generative UI sales dashboard in Step 19.
