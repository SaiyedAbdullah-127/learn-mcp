import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp, useDocumentTheme, useHostStyleVariables } from "@modelcontextprotocol/ext-apps/react";
import "./styles.css";

interface OrderRow {
  order_id: number;
  customer_name: string;
  status: string;
  total_cents: number;
  created_at: string;
}

interface OrdersPayload {
  items: OrderRow[];
  nextCursor: number | null;
}

function formatMoney(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function OrdersTableApp() {
  const [data, setData] = useState<OrdersPayload>({ items: [], nextCursor: null });
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [loading, setLoading] = useState(false);

  const { app, isConnected, error } = useApp({
    appInfo: { name: "stockroom-orders-table", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        const structured = result.structuredContent as OrdersPayload | undefined;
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

  async function refreshOrders(nextStatus: string) {
    if (!app) return;
    setLoading(true);
    try {
      const args: Record<string, unknown> = { limit: 10 };
      if (nextStatus !== "all") args.status = nextStatus;
      const result = await app.callServerTool({ name: "list_orders", arguments: args });
      const structured = result.structuredContent as OrdersPayload | undefined;
      if (structured && Array.isArray(structured.items)) {
        setData(structured);
      }
    } finally {
      setLoading(false);
    }
  }

  if (error) return <div className="card error">Failed to connect: {error.message}</div>;
  if (!isConnected) return <div className="card muted">Connecting to Stockroom...</div>;

  return (
    <div className="card">
      <div className="header">
        <div>
          <h2 className="title">Stockroom Orders</h2>
          <div className="muted">{data.items.length} orders shown</div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              const next = e.target.value;
              setStatusFilter(next);
              void refreshOrders(next);
            }}
          >
            <option value="all">All statuses</option>
            <option value="paid">Paid</option>
            <option value="pending">Pending</option>
            <option value="fulfilled">Fulfilled</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <button
            className="primary"
            disabled={loading}
            onClick={() => void refreshOrders(statusFilter)}
          >
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>
      </div>

      {data.items.length === 0 ? (
        <div className="muted">No orders match this filter.</div>
      ) : (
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
            {data.items.map((order) => (
              <tr key={order.order_id}>
                <td>#{order.order_id}</td>
                <td>{order.customer_name}</td>
                <td>
                  <span className="badge">{order.status}</span>
                </td>
                <td>{formatMoney(order.total_cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<OrdersTableApp />);
