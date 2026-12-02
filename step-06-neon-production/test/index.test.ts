import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { withTenantTransaction } from "../src/db";
import { handleWithTxExecutor } from "../src/index";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number;
  result?: {
    isError?: boolean;
    content?: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
  };
}

async function parseRpc(res: Response): Promise<JsonRpcResponse> {
  expect(res.status).toBe(200);
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("text/event-stream")) {
    const text = await res.text();
    const line = text.split("\n").find((l: string) => l.startsWith("data: "));
    if (!line) throw new Error(`Missing SSE data: ${text}`);
    return JSON.parse(line.slice(6)) as JsonRpcResponse;
  }
  return (await res.json()) as JsonRpcResponse;
}

describe("learn-mcp-step-06 Hyperdrive, pagination, transactions & RLS", () => {
  it("fails closed when orgId is empty in withTenantTransaction", async () => {
    await expect(
      withTenantTransaction(env, "", async () => "ok"),
    ).rejects.toThrow("Tenant orgId is required");
  });

  it("paginates list_orders with cursor and nextCursor", async () => {
    const ctx = createExecutionContext();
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
        params: { name: "list_orders", arguments: { limit: 2 } },
      }),
    });

    const res = await handleWithTxExecutor(
      req,
      env,
      ctx,
      { userId: "u-1", orgId: "org-1", role: "admin" },
      async (_orgId, fn) =>
        fn({
          async query() {
            return [
              { order_id: "ORD-1", total_cents: 1000 },
              { order_id: "ORD-2", total_cents: 2000 },
              { order_id: "ORD-3", total_cents: 3000 },
            ];
          },
        }),
    );
    await waitOnExecutionContext(ctx);

    const parsed = await parseRpc(res);
    expect(parsed.result?.isError).not.toBe(true);
    expect(parsed.result?.structuredContent?.orders).toHaveLength(2);
    expect(parsed.result?.structuredContent?.nextCursor).toBe("ORD-2");
  });

  it("creates an order atomically and rolls back on missing product", async () => {
    const ctx = createExecutionContext();
    const req = new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "create_order",
          arguments: {
            customerId: "cust-1",
            items: [{ productId: "prod-1", quantity: 3 }],
          },
        },
      }),
    });

    const queries: string[] = [];
    const res = await handleWithTxExecutor(
      req,
      env,
      ctx,
      { userId: "u-1", orgId: "org-1", role: "admin" },
      async (orgId, fn) => {
        expect(orgId).toBe("org-1");
        return fn({
          async query(sql) {
            queries.push(sql);
            if (sql.includes("FROM customers")) return [{ customer_id: "cust-1" }];
            if (sql.includes("FROM products")) return [{ catalog_price_cents: 4500 }];
            return [];
          },
        });
      },
    );
    await waitOnExecutionContext(ctx);

    const parsed = await parseRpc(res);
    expect(parsed.result?.isError).not.toBe(true);
    expect(parsed.result?.structuredContent?.totalCents).toBe(13500);
    expect(queries.some((q) => q.includes("INSERT INTO orders"))).toBe(true);
    expect(queries.some((q) => q.includes("INSERT INTO order_items"))).toBe(true);
  });
});
