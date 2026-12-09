Live MCP URL: `https://learn-mcp-step-19.abdullah-fde.workers.dev/mcp`

# Step 19 Notes — Intent-Driven Generative UI Sales Dashboard

## What Was Built
- **Generative UI Dashboard (`src/widgets/sales-dashboard.tsx`, `get_sales_dashboard`):**
  - Single-file React MCP Apps widget (`ui://stockroom/sales-dashboard.html`) built with Vite + `vite-plugin-singlefile` via `npm run build:widgets` (which also emits `.ts` modules in `src/widgets/dist/` for reproducible `typecheck` and `test` runs).
  - Combines KPI summary cards, revenue-by-status bar chart, and interactive order table with status filtering driven by user intent.
- **Verification:** `test/dashboard.test.ts`, `test/widgets.test.ts`, and `test/cross-tenant.test.ts` verify widget resource registration, tool output structure, and company isolation.

## Reflections

- **What I learned:** Letting the model choose between KPI summary, chart, and table widgets based on user intent rather than fixed navigation.
- **What was hard and how I got past it:** Keeping `build:widgets` deterministic so all four dashboard widgets bundle cleanly into `.html` and `.ts`.
- **What I will learn next on my own:** Adding Stripe Test Mode billing, signed webhooks, and per-company usage limits in Step 20.
