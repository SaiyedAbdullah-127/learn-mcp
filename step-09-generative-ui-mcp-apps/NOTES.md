Live MCP URL: `https://learn-mcp-step-09.abdullah-fde.workers.dev/mcp`

# Step 09 Notes — Generative UI with MCP Apps

- Built three self-contained React MCP Apps widgets using `@modelcontextprotocol/ext-apps/react` (`useApp`, `useHostStyleVariables`, `useDocumentTheme`) and Vite + `vite-plugin-singlefile`:
  - `ui://stockroom/orders-table.html` (linked to `list_orders`)
  - `ui://stockroom/sales-chart.html` (linked to `get_sales_summary`)
  - `ui://stockroom/order-form.html` (linked to `create_order`)
- All widgets use standard MCP Apps APIs only (no client-specific `window.openai` calls) and respect host theme CSS variables.
- Verified with `npm run build:widgets`, `npm run typecheck`, and `npm test`.

## Reflections

- **What I learned:** Bundling React widgets into self-contained HTML + TypeScript modules via `npm run build:widgets` for `@modelcontextprotocol/ext-apps`.
- **What was hard and how I got past it:** Making `build:widgets` emit `.ts` modules alongside `.html` so fresh clones pass `typecheck` and tests cleanly.
- **What I will learn next on my own:** Serving shared and per-company Skills over MCP resources in Step 10.
