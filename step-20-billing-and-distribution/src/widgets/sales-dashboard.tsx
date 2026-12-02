import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp, useDocumentTheme, useHostStyleVariables } from "@modelcontextprotocol/ext-apps/react";
import "./styles.css";

type DashboardIntent = "overview" | "orders" | "revenue" | "alerts";

interface DashboardPayload {
  intent: DashboardIntent;
  totalOrders: number;
  totalRevenueCents: number;
  byStatus: Array<{ status: string; order_count: number; revenue_cents: number }>;
  recentOrders: Array<{ order_id: number; customer_name: string; status: string; total_cents: number }>;
  alerts: string[];
}

function formatMoney(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function SalesDashboardApp() {
  const [data, setData] = useState<DashboardPayload>({
    intent: "overview",
    totalOrders: 0,
    totalRevenueCents: 0,
    byStatus: [],
    recentOrders: [],
    alerts: [],
  });

  const { app, isConnected, error } = useApp({
    appInfo: { name: "stockroom-sales-dashboard", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const structured = result.structuredContent as DashboardPayload | undefined;
        if (structured && typeof structured.totalOrders === "number") {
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

  async function switchIntent(intent: DashboardIntent) {
    if (!app) return;
    const res = await app.callServerTool({
      name: "get_sales_dashboard",
      arguments: { intent },
    });
    const structured = res.structuredContent as DashboardPayload | undefined;
    if (structured && typeof structured.totalOrders === "number") {
      setData(structured);
    }
  }

  if (error) return <div className="card error">Failed to connect: {error.message}</div>;
  if (!isConnected) return <div className="card muted">Loading Stockroom Dashboard...</div>;

  const maxRev = Math.max(1, ...data.byStatus.map((b) => b.revenue_cents));

  return (
    <div className="card">
      <div className="header">
        <div>
          <h2 className="title">Stockroom Sales Command</h2>
          <div className="muted">Intent view: {data.intent}</div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(["overview", "orders", "revenue", "alerts"] as DashboardIntent[]).map((view) => (
            <button
              key={view}
              className={data.intent === view ? "primary" : ""}
              onClick={() => void switchIntent(view)}
            >
              {view}
            </button>
          ))}
        </div>
      </div>

      <div className="grid-kpis">
        <div className="card">
          <div className="muted">Total Orders</div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{data.totalOrders}</div>
        </div>
        <div className="card">
          <div className="muted">Total Revenue</div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{formatMoney(data.totalRevenueCents)}</div>
        </div>
        <div className="card">
          <div className="muted">Active Alerts</div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{data.alerts.length}</div>
        </div>
      </div>

      {(data.intent === "overview" || data.intent === "revenue") && data.byStatus.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          {data.byStatus.map((b) => (
            <div className="bar-row" key={b.status}>
              <span>{b.status} ({b.order_count})</span>
              <div className="bar-track">
                <div className="bar-fill" style={{ width: `${Math.round((b.revenue_cents / maxRev) * 100)}%` }} />
              </div>
              <span style={{ textAlign: "right" }}>{formatMoney(b.revenue_cents)}</span>
            </div>
          ))}
        </div>
      )}

      {(data.intent === "overview" || data.intent === "orders") && data.recentOrders.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Order</th>
              <th>Customer</th>
              <th>Status</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {data.recentOrders.map((o) => (
              <tr key={o.order_id}>
                <td>#{o.order_id}</td>
                <td>{o.customer_name}</td>
                <td><span className="badge">{o.status}</span></td>
                <td>{formatMoney(o.total_cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {(data.intent === "overview" || data.intent === "alerts") && data.alerts.length > 0 && (
        <div style={{ marginTop: 10 }}>
          {data.alerts.map((a, i) => (
            <div key={i} className="muted">• {a}</div>
          ))}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<SalesDashboardApp />);
