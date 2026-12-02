import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp, useDocumentTheme, useHostStyleVariables } from "@modelcontextprotocol/ext-apps/react";
import "./styles.css";

interface SummaryBucket {
  status: string;
  order_count: number;
  revenue_cents: number;
}

interface SalesSummaryPayload {
  totalOrders: number;
  totalRevenueCents: number;
  byStatus: SummaryBucket[];
}

function formatMoney(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function SalesChartApp() {
  const [summary, setSummary] = useState<SalesSummaryPayload>({
    totalOrders: 0,
    totalRevenueCents: 0,
    byStatus: [],
  });

  const { app, isConnected, error } = useApp({
    appInfo: { name: "stockroom-sales-chart", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const structured = result.structuredContent as SalesSummaryPayload | undefined;
        if (structured && Array.isArray(structured.byStatus)) {
          setSummary(structured);
        }
      };
    },
  });

  useHostStyleVariables(app);
  const theme = useDocumentTheme();

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  if (error) return <div className="card error">Failed to connect: {error.message}</div>;
  if (!isConnected) return <div className="card muted">Connecting to Stockroom...</div>;

  const maxRevenue = Math.max(1, ...summary.byStatus.map((b) => b.revenue_cents));

  return (
    <div className="card">
      <div className="header">
        <h2 className="title">Sales Summary</h2>
        <button
          className="primary"
          onClick={async () => {
            if (!app) return;
            const res = await app.callServerTool({ name: "get_sales_summary", arguments: {} });
            const structured = res.structuredContent as SalesSummaryPayload | undefined;
            if (structured && Array.isArray(structured.byStatus)) {
              setSummary(structured);
            }
          }}
        >
          Refresh
        </button>
      </div>

      <div className="grid-kpis">
        <div className="card">
          <div className="muted">Total Orders</div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{summary.totalOrders}</div>
        </div>
        <div className="card">
          <div className="muted">Total Revenue</div>
          <div style={{ fontSize: 18, fontWeight: 700 }}>
            {formatMoney(summary.totalRevenueCents)}
          </div>
        </div>
      </div>

      {summary.byStatus.length === 0 ? (
        <div className="muted">No sales data available yet.</div>
      ) : (
        <div>
          {summary.byStatus.map((bucket) => {
            const pct = Math.round((bucket.revenue_cents / maxRevenue) * 100);
            return (
              <div className="bar-row" key={bucket.status}>
                <span>
                  {bucket.status} ({bucket.order_count})
                </span>
                <div className="bar-track">
                  <div className="bar-fill" style={{ width: `${pct}%` }} />
                </div>
                <span style={{ textAlign: "right" }}>{formatMoney(bucket.revenue_cents)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<SalesChartApp />);
