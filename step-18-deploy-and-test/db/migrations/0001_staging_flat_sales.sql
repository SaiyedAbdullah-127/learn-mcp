-- Staging table representing a messy, unnormalized sales spreadsheet.
-- Intentionally breaks 1NF (comma-separated products), 2NF, and 3NF (repeated customer/product facts).

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE IF NOT EXISTS staging.flat_sales (
  row_id SERIAL PRIMARY KEY,
  org_id TEXT NOT NULL,
  order_ref TEXT NOT NULL,
  order_date DATE NOT NULL,
  order_status TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_city TEXT NOT NULL,
  products_and_qty TEXT NOT NULL, -- breaks 1NF when multiple items appear in one cell
  category_name TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  line_total_cents INTEGER NOT NULL
);

INSERT INTO staging.flat_sales
  (org_id, order_ref, order_date, order_status, customer_name, customer_email, customer_city, products_and_qty, category_name, unit_price_cents, line_total_cents)
VALUES
  ('org-1', 'ORD-1001', '2026-10-05', 'completed', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi', 'Basmati Rice 25kg x 4', 'Grains', 4500, 18000),
  ('org-1', 'ORD-1002', '2026-10-12', 'completed', 'Karachi Foods', 'orders@karachifoods.pk', 'KHI', 'Cooking Oil 5L x 10, Sugar 50kg x 2', 'Pantry', 2200, 34000),
  ('org-1', 'ORD-1003', '2026-11-01', 'pending', 'Lahore Traders', 'buy@lahoretraders.pk', 'Lahore', 'Wheat Flour 20kg x 6', 'Grains', 1800, 10800),
  ('org-1', 'ORD-1004', '2026-11-10', 'completed', 'Islamabad Mart', 'supply@isbmart.pk', 'Islamabad', 'Tea Pack 1kg x 15', 'Beverages', 1200, 18000);
