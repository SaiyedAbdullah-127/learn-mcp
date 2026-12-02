Live MCP URL: `https://learn-mcp-step-21.abdullah-fde.workers.dev/mcp`

# Step 21 Notes — Stockroom Inventory Capstone

- Built **Stockroom Inventory** (`learn-mcp-step-21-stockroom-inventory`) from all required Core capabilities plus 2 justified Extras:
  - **Extra 1:** Semantic Catalog Search (`pgvector` + Workers AI `bge-m3`, threshold `0.65`)
  - **Extra 2:** Durable PO Approval (`PurchaseOrderWorkflow` + MCP Tasks + runtime `AUTH_DB` authority re-check)
- Created Neon branch `step-21-capstone` (`br-round-bonus-bc2zis1d`) and applied `db/migrations/0001_inventory_schema.sql` (3NF + forced RLS on all 5 tables).
- Built single-file React widget `ui://stockroom/inventory-dashboard.html`, commercial proposal `CLIENT.md`, and verified `build:widgets`, `typecheck`, `test`, and `eval`.
