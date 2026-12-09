import { describe, expect, it } from "vitest";
import { SELF, env } from "cloudflare:test";
import initSql from "../migrations/0001_init.sql?raw";
import oauthSql from "../migrations/0002_oauth_provider_tables.sql?raw";
import fixOauthSql from "../migrations/0003_fix_oauth_columns.sql?raw";
import { handleWithInventoryDeps } from "../src/index";
import type { TenantContext } from "../src/tenant";

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

function makeTenant(orgId: string, userId: string, role = "admin"): TenantContext {
  return {
    orgId,
    userId,
    role,
    tier: "shared",
    config: { tier: "shared", maxOrdersPerDay: 500, currency: "USD" },
    requestId: `req-${orgId}-${userId}`,
  };
}

async function mcpCall(
  tenant: TenantContext,
  method: string,
  params: Record<string, unknown> = {},
) {
  const req = new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      Host: "localhost",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

  const res = await handleWithInventoryDeps(
    req,
    {
      ...env,
      CONFIRMATION_HMAC_SECRET:
        (env as { CONFIRMATION_HMAC_SECRET?: string }).CONFIRMATION_HMAC_SECRET ??
        "vitest-confirmation-hmac-secret-32b",
    } as typeof env,
    ctx,
    tenant,
    {
    embedder: async () => [Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0))],
    txExecutor: async (_t, fn) =>
      fn({
        query: async (sql) => {
          if (sql.includes("FROM inventory_items i")) {
            return [
              {
                sku: "LBL-WATERPROOF",
                name: "Waterproof Thermal Labels",
                warehouse_code: "KHI-01",
                qty_on_hand: 4,
                reorder_point: 10,
              },
            ];
          }
          if (sql.includes("embedding <=>")) {
            return [
              {
                sku: "LBL-WATERPROOF",
                name: "Waterproof Thermal Labels",
                qty_on_hand: 4,
                score: 0.91,
              },
            ];
          }
          if (sql.includes("UPDATE inventory_items")) return [{ item_id: 1 }];
          return [];
        },
      }),
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  return dataLine ? JSON.parse(dataLine.slice(6)) : JSON.parse(text);
}

describe("Step 21 Capstone — Stockroom Inventory", () => {
  it("lists inventory with UI widget resource and searches catalog semantically", async () => {
    const alpha = makeTenant("org-alpha", "u1", "admin");

    const resList = await mcpCall(alpha, "resources/list");
    expect(resList.result.resources[0].uri).toBe("ui://stockroom/inventory-dashboard.html");

    const inv = await mcpCall(alpha, "tools/call", {
      name: "list_inventory",
      arguments: { lowStockOnly: true },
    });
    expect(inv.result.structuredContent.lowStockCount).toBe(1);

    const search = await mcpCall(alpha, "tools/call", {
      name: "search_catalog",
      arguments: { query: "waterproof shipping labels" },
    });
    expect(search.result.structuredContent.abstained).toBe(false);
    expect(search.result.structuredContent.hits[0].sku).toBe("LBL-WATERPROOF");
  });

  it("enforces HMAC confirmation and tenant isolation across adjust_stock and PO tasks", async () => {
    const alpha = makeTenant("org-alpha", "u1", "admin");
    const beta = makeTenant("org-beta", "u2", "admin");

    const step1 = await mcpCall(alpha, "tools/call", {
      name: "adjust_stock",
      arguments: { sku: "LBL-WATERPROOF", delta: -2, reason: "Damaged box" },
    });
    expect(step1.result.structuredContent.status).toBe("input_required");
    const token = step1.result.structuredContent.requestState as string;

    const replay = await mcpCall(beta, "tools/call", {
      name: "adjust_stock",
      arguments: {
        sku: "LBL-WATERPROOF",
        delta: -2,
        reason: "Damaged box",
        confirmationToken: token,
        confirm: true,
      },
    });
    expect(replay.result.isError).toBe(true);

    const confirmed = await mcpCall(alpha, "tools/call", {
      name: "adjust_stock",
      arguments: {
        sku: "LBL-WATERPROOF",
        delta: -2,
        reason: "Damaged box",
        confirmationToken: token,
        confirm: true,
      },
    });
    expect(confirmed.result.structuredContent.status).toBe("adjusted");

    const po = await mcpCall(alpha, "tools/call", {
      name: "create_po_approval_task",
      arguments: { poId: 55, supplierId: 1, totalCents: 120000 },
    });
    const taskId = po.result.structuredContent.taskId as string;

    const betaTask = await mcpCall(beta, "tools/call", {
      name: "get_po_task",
      arguments: { taskId },
    });
    expect(betaTask.result.isError).toBe(true);
  });

  it("serves OAuth authorization server metadata", async () => {
    for (const stmt of `${initSql}\n${oauthSql}\n${fixOauthSql}`.split(";").map((s) => s.trim()).filter(Boolean)) {
      await env.AUTH_DB.prepare(stmt).run();
    }
    const res = await SELF.fetch("http://localhost/.well-known/oauth-authorization-server");
    const body = await res.text();
    expect(res.status, body).toBe(200);
  });
});
