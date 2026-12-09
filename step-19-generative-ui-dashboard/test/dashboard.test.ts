import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { handleWithRetrievalDeps } from "../src/index";
import type { TenantContext } from "../src/tenant";

const tenant: TenantContext = {
  orgId: "org-alpha",
  userId: "user-1",
  role: "admin",
  tier: "shared",
  config: { tier: "shared", maxOrdersPerDay: 500, currency: "USD" },
  requestId: "req-dash-1",
};

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

describe("Step 19 Generative UI Sales Dashboard", () => {
  it("exposes sales-dashboard.html resource and intent-driven get_sales_dashboard tool", async () => {
    const req = new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "get_sales_dashboard", arguments: { intent: "overview" } },
      }),
    });

    const res = await handleWithRetrievalDeps(req, { ...env, CONFIRMATION_HMAC_SECRET: (env as { CONFIRMATION_HMAC_SECRET?: string }).CONFIRMATION_HMAC_SECRET ?? "vitest-confirmation-hmac-secret-32b" } as typeof env, ctx, tenant, {
      txExecutor: async (_t, fn) =>
        fn({
          query: async (sql) => {
            if (sql.includes("GROUP BY status")) {
              return [{ status: "paid", order_count: 4, revenue_cents: 80000 }];
            }
            if (sql.includes("FROM orders o")) {
              return [
                {
                  order_id: 10,
                  customer_name: "Lahore Traders",
                  status: "paid",
                  total_cents: 20000,
                },
              ];
            }
            return [];
          },
        }),
    });

    expect(res.status).toBe(200);
    const text = await res.text();
    const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
    const body = dataLine ? JSON.parse(dataLine.slice(6)) : JSON.parse(text);
    expect(body.result.structuredContent.intent).toBe("overview");
    expect(body.result.structuredContent.totalOrders).toBe(4);
    expect(body.result.structuredContent.recentOrders).toHaveLength(1);
  });
});
