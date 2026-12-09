import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { handleWithRetrievalDeps } from "../src/index";
import type { TenantContext } from "../src/tenant";

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

function makeTenant(orgId: string, userId: string): TenantContext {
  return {
    orgId,
    userId,
    role: "member",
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

  const res = await handleWithRetrievalDeps(req, { ...env, CONFIRMATION_HMAC_SECRET: (env as { CONFIRMATION_HMAC_SECRET?: string }).CONFIRMATION_HMAC_SECRET ?? "vitest-confirmation-hmac-secret-32b" } as typeof env, ctx, tenant, {
    txExecutor: async (_t, fn) =>
      fn({
        query: async (sql) => {
          if (sql.includes("INSERT INTO orders")) return [{ order_id: 99 }];
          if (sql.includes("FROM products")) {
            return [{ product_id: 7, unit_price_cents: 2500 }];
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

describe("Step 11 Durable Objects (DraftOrderDO)", () => {
  it("isolates draft orders per company and user", async () => {
    const alphaUser = makeTenant("org-alpha", "user-1");
    const betaUser = makeTenant("org-beta", "user-1");

    const saveRes = await mcpCall(alphaUser, "tools/call", {
      name: "save_draft_order",
      arguments: {
        customerId: 12,
        items: [{ sku: "SKU-101", quantity: 3 }],
      },
    });
    expect(saveRes.result.structuredContent.customerId).toBe(12);

    const alphaDraft = await mcpCall(alphaUser, "tools/call", {
      name: "get_draft_order",
      arguments: {},
    });
    expect(alphaDraft.result.structuredContent.items).toHaveLength(1);

    const betaDraft = await mcpCall(betaUser, "tools/call", {
      name: "get_draft_order",
      arguments: {},
    });
    expect(betaDraft.result.structuredContent.items).toHaveLength(0);
  });

  it("submits draft order to Neon and clears DO state", async () => {
    const alphaUser = makeTenant("org-alpha", "user-2");
    await mcpCall(alphaUser, "tools/call", {
      name: "save_draft_order",
      arguments: {
        customerId: 5,
        items: [{ sku: "SKU-202", quantity: 2 }],
      },
    });

    const submitRes = await mcpCall(alphaUser, "tools/call", {
      name: "submit_draft_order",
      arguments: {},
    });
    expect(submitRes.result.structuredContent.orderId).toBe(99);
    expect(submitRes.result.structuredContent.totalCents).toBe(5000);

    const afterDraft = await mcpCall(alphaUser, "tools/call", {
      name: "get_draft_order",
      arguments: {},
    });
    expect(afterDraft.result.structuredContent.items).toHaveLength(0);
  });
});
