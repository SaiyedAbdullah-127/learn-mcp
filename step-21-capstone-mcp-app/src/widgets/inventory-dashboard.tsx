import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp, useDocumentTheme, useHostStyleVariables } from "@modelcontextprotocol/ext-apps/react";
import "./styles.css";

interface InventoryRow {
  sku: string;
  name: string;
  warehouse_code: string;
  qty_on_hand: number;
  reorder_point: number;
  low_stock: boolean;
}

interface InventoryPayload {
  totalSkus: number;
  lowStockCount: number;
  items: InventoryRow[];
}

function InventoryDashboardApp() {
  const [data, setData] = useState<InventoryPayload>({
    totalSkus: 0,
    lowStockCount: 0,
    items: [],
  });
  const [lowStockOnly, setLowStockOnly] = useState(false);

  const { app, isConnected, error } = useApp({
    appInfo: { name: "stockroom-inventory-dashboard", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const structured = result.structuredContent as InventoryPayload | undefined;
        if (structured && Array.isArray(structured.items)) {
          setData(structured);
        }
      };
    },
  });

  useHostStyleVariables(app);
  const theme = useDocumentTheme();

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  async function toggleFilter(nextLowOnly: boolean) {
    setLowStockOnly(nextLowOnly);
    if (!app) return;
    const res = await app.callServerTool({
      name: "list_inventory",
      arguments: { lowStockOnly: nextLowOnly, limit: 20 },
    });
    const structured = res.structuredContent as InventoryPayload | undefined;
    if (structured && Array.isArray(structured.items)) {
      setData(structured);
    }
  }

  if (error) return <div className="card error">Failed to connect: {error.message}</div>;
  if (!isConnected) return <div className="card muted">Connecting to Stockroom Inventory...</div>;

  return (
    <div className="card">
      <div className="header">
        <div>
          <h2 className="title">Stockroom Inventory</h2>
          <div className="muted">{data.totalSkus} SKUs tracked</div>
        </div>
        <button
          className={lowStockOnly ? "primary" : ""}
          onClick={() => void toggleFilter(!lowStockOnly)}
        >
          {lowStockOnly ? "Showing Low Stock" : "Filter Low Stock"}
        </button>
      </div>

      <div className="grid-kpis">
        <div className="card">
          <div className="muted">Tracked SKUs</div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{data.totalSkus}</div>
        </div>
        <div className="card">
          <div className="muted">Low Stock Alerts</div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{data.lowStockCount}</div>
        </div>
      </div>

      {data.items.length === 0 ? (
        <div className="muted">No inventory items found.</div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>SKU</th>
              <th>Item</th>
              <th>Warehouse</th>
              <th>On Hand</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.sku}>
                <td>{item.sku}</td>
                <td>{item.name}</td>
                <td>{item.warehouse_code}</td>
                <td>{item.qty_on_hand}</td>
                <td>
                  <span className="badge">{item.low_stock ? "REORDER" : "OK"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<InventoryDashboardApp />);
