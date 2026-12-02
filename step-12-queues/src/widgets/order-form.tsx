import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp, useDocumentTheme, useHostStyleVariables } from "@modelcontextprotocol/ext-apps/react";
import "./styles.css";

function OrderFormApp() {
  const [customerId, setCustomerId] = useState("1");
  const [sku, setSku] = useState("SKU-101");
  const [quantity, setQuantity] = useState("1");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { app, isConnected, error } = useApp({
    appInfo: { name: "stockroom-order-form", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        if (result.isError) {
          setErrorMessage(result.content?.[0]?.type === "text" ? result.content[0].text : "Order failed.");
          setStatusMessage(null);
        } else {
          const text = result.content?.[0]?.type === "text" ? result.content[0].text : "Order created.";
          setStatusMessage(text);
          setErrorMessage(null);
        }
      };
    },
  });

  useHostStyleVariables(app);
  const theme = useDocumentTheme();

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!app) return;
    setSubmitting(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await app.callServerTool({
        name: "create_order",
        arguments: {
          customerId: Number(customerId),
          items: [{ sku: sku.trim(), quantity: Number(quantity) }],
        },
      });
      if (res.isError) {
        setErrorMessage(res.content?.[0]?.type === "text" ? res.content[0].text : "Order failed.");
      } else {
        setStatusMessage(res.content?.[0]?.type === "text" ? res.content[0].text : "Order submitted.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (error) return <div className="card error">Failed to connect: {error.message}</div>;
  if (!isConnected) return <div className="card muted">Connecting to Stockroom...</div>;

  return (
    <form className="card form-grid" onSubmit={handleSubmit}>
      <h2 className="title">Create Stockroom Order</h2>
      <label className="field">
        <span className="muted">Customer ID</span>
        <input
          type="number"
          min={1}
          value={customerId}
          onChange={(e) => setCustomerId(e.target.value)}
          required
        />
      </label>
      <label className="field">
        <span className="muted">Product SKU</span>
        <input
          type="text"
          value={sku}
          onChange={(e) => setSku(e.target.value)}
          required
        />
      </label>
      <label className="field">
        <span className="muted">Quantity</span>
        <input
          type="number"
          min={1}
          max={1000}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          required
        />
      </label>
      <button className="primary" type="submit" disabled={submitting}>
        {submitting ? "Submitting..." : "Place Order"}
      </button>
      {statusMessage && <div className="success">{statusMessage}</div>}
      {errorMessage && <div className="error">{errorMessage}</div>}
    </form>
  );
}

createRoot(document.getElementById("root")!).render(<OrderFormApp />);
