Live MCP URL: `https://learn-mcp-step-05.abdullah-fde.workers.dev/mcp`

# Step 05: Relational Databases and Normal Forms with Neon — Notes

## What Was Built
- Connected the remote MCP server to **Neon Postgres** (`@neondatabase/serverless`) for business sales data while keeping **Cloudflare D1** strictly for Better Auth.
- Added numbered SQL migrations (`db/migrations/`) and a migration runner (`npm run db:migrate`):
  - `0001_staging_flat_sales.sql`: messy spreadsheet table demonstrating 1NF/2NF/3NF anomalies.
  - `0002_normalize_3nf.sql`: normalized 3NF schema (`customers`, `categories`, `products`, `orders`, `order_items`) with `org_id` in every primary key and foreign key.
  - `0003_seed_demo_sales.sql`: sample sales records for `org-1`.
- Replaced KV notes tools with three read-only, fixed-SQL tools scoped to `caller.orgId`:
  - `describe_schema`
  - `answer_business_question` (10 fixed parameterized reports)
  - `compare_designs` (`staging.flat_sales` vs 3NF)

## 1NF, 2NF, 3NF Walkthrough
- **1NF (Atomic values):** `staging.flat_sales.products_and_qty` packs `"Cooking Oil 5L x 10, Sugar 50kg x 2"` into one cell. Moving line items into `order_items` gives one product per row.
- **2NF (Whole-key dependency):** In `order_items` (`PK: org_id, order_id, line_number`), `order_date` and `customer_id` depend only on `order_id`, not on `line_number`, so they live in `orders`.
- **3NF (No transitive dependency):** `customer_name`, `customer_email`, and `customer_city` depend on `customer_id`, not `order_id` — so they live in `customers`. `category_name` depends on `category_id` — so it lives in `categories`.
- **Deliberate copy on purpose:** `order_items.unit_price_cents` is copied from `products.catalog_price_cents` at order time so historical invoices never change when catalog prices update.

## Entity-Relationship Diagram

```mermaid
erDiagram
    customers ||--o{ orders : places
    categories ||--o{ products : classifies
    orders ||--|{ order_items : contains
    products ||--o{ order_items : referenced_in

    customers {
        text org_id PK
        text customer_id PK
        text name
        text email
        text city
    }
    categories {
        text org_id PK
        text category_id PK
        text name
    }
    products {
        text org_id PK
        text product_id PK
        text category_id FK
        text sku
        integer catalog_price_cents
    }
    orders {
        text org_id PK
        text order_id PK
        text customer_id FK
        date order_date
        text status
    }
    order_items {
        text org_id PK
        text order_id PK,FK
        integer line_number PK
        text product_id FK
        integer quantity
        integer unit_price_cents
    }
```

## Setup Before Deploying
1. Create a Neon Free project and a branch named `step-05`.
2. Run migrations locally:
   ```bash
   cd step-05-relational-databases
   $env:NEON_URL = "<your-step-05-neon-url>"
   npm run db:migrate
   ```
3. Set secrets in Cloudflare:
   ```bash
   npx wrangler secret put NEON_URL
   npx wrangler secret put BETTER_AUTH_SECRET
   npx wrangler secret put BETTER_AUTH_URL
   ```

## Reflections

- **What I learned:** Normalizing Stockroom's sales tables to 3NF while deliberately copying unit price onto `order_items` so historical orders never drift.
- **What was hard and how I got past it:** Writing read-only schema and query tools that safely inspect Neon without exposing raw SQL injection surfaces.
- **What I will learn next on my own:** Using Hyperdrive and Neon row-level security for production multi-tenancy in Step 6.
