-- Seed normalized 3NF data for demo company 'org-1'

INSERT INTO customers (org_id, customer_id, name, email, city) VALUES
  ('org-1', 'cust-1', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi'),
  ('org-1', 'cust-2', 'Lahore Traders', 'buy@lahoretraders.pk', 'Lahore'),
  ('org-1', 'cust-3', 'Islamabad Mart', 'supply@isbmart.pk', 'Islamabad')
ON CONFLICT (org_id, customer_id) DO NOTHING;

INSERT INTO categories (org_id, category_id, name) VALUES
  ('org-1', 'cat-1', 'Grains'),
  ('org-1', 'cat-2', 'Pantry'),
  ('org-1', 'cat-3', 'Beverages')
ON CONFLICT (org_id, category_id) DO NOTHING;

INSERT INTO products (org_id, product_id, category_id, sku, name, catalog_price_cents) VALUES
  ('org-1', 'prod-1', 'cat-1', 'GRN-RICE-25', 'Basmati Rice 25kg', 4500),
  ('org-1', 'prod-2', 'cat-2', 'PNT-OIL-5L', 'Cooking Oil 5L', 2200),
  ('org-1', 'prod-3', 'cat-2', 'PNT-SUGAR-50', 'Sugar 50kg', 6000),
  ('org-1', 'prod-4', 'cat-1', 'GRN-FLOUR-20', 'Wheat Flour 20kg', 1800),
  ('org-1', 'prod-5', 'cat-3', 'BEV-TEA-1', 'Tea Pack 1kg', 1200)
ON CONFLICT (org_id, product_id) DO NOTHING;

INSERT INTO orders (org_id, order_id, customer_id, order_date, status) VALUES
  ('org-1', 'ORD-1001', 'cust-1', '2026-10-05', 'completed'),
  ('org-1', 'ORD-1002', 'cust-1', '2026-10-12', 'completed'),
  ('org-1', 'ORD-1003', 'cust-2', '2026-11-01', 'pending'),
  ('org-1', 'ORD-1004', 'cust-3', '2026-11-10', 'completed')
ON CONFLICT (org_id, order_id) DO NOTHING;

INSERT INTO order_items (org_id, order_id, line_number, product_id, quantity, unit_price_cents) VALUES
  ('org-1', 'ORD-1001', 1, 'prod-1', 4, 4500),
  ('org-1', 'ORD-1002', 1, 'prod-2', 10, 2200),
  ('org-1', 'ORD-1002', 2, 'prod-3', 2, 6000),
  ('org-1', 'ORD-1003', 1, 'prod-4', 6, 1800),
  ('org-1', 'ORD-1004', 1, 'prod-5', 15, 1200)
ON CONFLICT (org_id, order_id, line_number) DO NOTHING;
