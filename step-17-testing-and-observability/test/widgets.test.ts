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
  requestId: "req-step09-test",
};

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

async function mcpCall(method: string, params: Record<string, unknown> = {}) {
  const req = new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      Host: "localhost",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

  const res = await handleWithRetrievalDeps(req, { ...env, CONFIRMATION_HMAC_SECRET: (env as { CONFIRMATION_HMAC_SECRET?: string }).CONFIRMATION_HMAC_SECRET ?? "vitest-confirmation-hmac-secret-32b" } as typeof env, ctx, tenant, {
    txExecutor: async (_t, fn) =>
      fn({
        query: async (sql) => {
          if (sql.includes("GROUP BY status")) {
            return [{ status: "paid", order_count: 3, revenue_cents: 45000 }];
          }
          if (sql.includes("FROM orders o")) {
            return [
              {
                order_id: 42,
                customer_name: "Karachi Mart",
                status: "paid",
                total_cents: 15000,
                created_at: "2026-11-27T00:00:00Z",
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
  return dataLine ? JSON.parse(dataLine.slice(6)) : JSON.parse(text);
}

describe("Step 09 MCP Apps Widgets", () => {
  it("lists all three ui:// widget resources with MCP Apps MIME type", async () => {
    const body = await mcpCall("resources/list");
    const uris = body.result.resources.map((r: { uri: string; mimeType: string }) => ({
      uri: r.uri,
      mimeType: r.mimeType,
    }));
    expect(uris).toEqual(
      expect.arrayContaining([
        { uri: "ui://stockroom/orders-table.html", mimeType: "text/html;profile=mcp-app" },
        { uri: "ui://stockroom/sales-chart.html", mimeType: "text/html;profile=mcp-app" },
        { uri: "ui://stockroom/order-form.html", mimeType: "text/html;profile=mcp-app" },
      ]),
    );
  });

  it("reads self-contained HTML for each ui:// resource", async () => {
    const body = await mcpCall("resources/read", {
      uri: "ui://stockroom/orders-table.html",
    });
    const content = body.result.contents[0];
    expect(content.mimeType).toBe("text/html;profile=mcp-app");
    expect(content.text).toContain("<!doctype html>");
    expect(content.text).toContain("<div id=\"root\"></div>");
  });

  it("links sales tools to ui:// resources and returns structured data", async () => {
    const toolsBody = await mcpCall("tools/list");
    const listOrders = toolsBody.result.tools.find(
      (t: { name: string }) => t.name === "list_orders",
    );
    expect(listOrders._meta.ui.resourceUri).toBe("ui://stockroom/orders-table.html");

    const callBody = await mcpCall("tools/call", {
      name: "get_sales_summary",
      arguments: {},
    });
    expect(callBody.result.structuredContent.totalOrders).toBe(3);
    expect(callBody.result.structuredContent.totalRevenueCents).toBe(45000);
  });
});
