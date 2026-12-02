CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS warehouses (
  org_id TEXT NOT NULL,
  warehouse_id BIGINT GENERATED ALWAYS AS IDENTITY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  PRIMARY KEY (org_id, warehouse_id),
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS suppliers (
  org_id TEXT NOT NULL,
  supplier_id BIGINT GENERATED ALWAYS AS IDENTITY,
  name TEXT NOT NULL,
  lead_time_days INT NOT NULL CHECK (lead_time_days >= 0),
  PRIMARY KEY (org_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS inventory_items (
  org_id TEXT NOT NULL,
  item_id BIGINT GENERATED ALWAYS AS IDENTITY,
  warehouse_id BIGINT NOT NULL,
  supplier_id BIGINT NOT NULL,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  qty_on_hand INT NOT NULL CHECK (qty_on_hand >= 0),
  reorder_point INT NOT NULL CHECK (reorder_point >= 0),
  unit_cost_cents INT NOT NULL CHECK (unit_cost_cents >= 0),
  embedding vector(1024),
  PRIMARY KEY (org_id, item_id),
  UNIQUE (org_id, sku),
  FOREIGN KEY (org_id, warehouse_id) REFERENCES warehouses (org_id, warehouse_id),
  FOREIGN KEY (org_id, supplier_id) REFERENCES suppliers (org_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  org_id TEXT NOT NULL,
  movement_id BIGINT GENERATED ALWAYS AS IDENTITY,
  item_id BIGINT NOT NULL,
  delta INT NOT NULL,
  reason TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, movement_id),
  FOREIGN KEY (org_id, item_id) REFERENCES inventory_items (org_id, item_id)
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  org_id TEXT NOT NULL,
  po_id BIGINT GENERATED ALWAYS AS IDENTITY,
  supplier_id BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending_approval', 'approved', 'rejected', 'received')),
  total_cents INT NOT NULL CHECK (total_cents >= 0),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, po_id),
  FOREIGN KEY (org_id, supplier_id) REFERENCES suppliers (org_id, supplier_id)
);

ALTER TABLE warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouses FORCE ROW LEVEL SECURITY;
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppliers FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_items FORCE ROW LEVEL SECURITY;
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements FORCE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders FORCE ROW LEVEL SECURITY;

DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['warehouses','suppliers','inventory_items','stock_movements','purchase_orders']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (org_id = current_setting(''app.tenant_id'', true)) WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
      tbl
    );
  END LOOP;
END $$;
