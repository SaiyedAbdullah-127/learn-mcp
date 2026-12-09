import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { handleWithRetrievalDeps } from "../src/index";
import type { TenantContext } from "../src/tenant";

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

function makeTenant(orgId: string): TenantContext {
  return {
    orgId,
    userId: `user-${orgId}`,
    role: "admin",
    tier: "shared",
    config: { tier: "shared", maxOrdersPerDay: 500, currency: "USD" },
    requestId: `req-${orgId}`,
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
  const res = await handleWithRetrievalDeps(req, { ...env, CONFIRMATION_HMAC_SECRET: (env as { CONFIRMATION_HMAC_SECRET?: string }).CONFIRMATION_HMAC_SECRET ?? "vitest-confirmation-hmac-secret-32b" } as typeof env, ctx, tenant);
  expect(res.status).toBe(200);
  const text = await res.text();
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  return dataLine ? JSON.parse(dataLine.slice(6)) : JSON.parse(text);
}

describe("Step 15 MCP Events", () => {
  it("emits and polls events with strict tenant isolation", async () => {
    const alpha = makeTenant("org-alpha");
    const beta = makeTenant("org-beta");

    const pub = await mcpCall(alpha, "tools/call", {
      name: "publish_order_event",
      arguments: {
        type: "order.approved",
        orderId: 303,
        summary: "Order #303 approved by manager",
      },
    });
    expect(pub.result.structuredContent.seq).toBe(1);
    expect(pub.result.structuredContent.orgId).toBe("org-alpha");

    const alphaPoll = await mcpCall(alpha, "tools/call", {
      name: "poll_events",
      arguments: { sinceSeq: 0 },
    });
    expect(alphaPoll.result.structuredContent.cacheScope).toBe("private");
    expect(alphaPoll.result.structuredContent.events).toHaveLength(1);

    const betaPoll = await mcpCall(beta, "tools/call", {
      name: "poll_events",
      arguments: { sinceSeq: 0 },
    });
    expect(betaPoll.result.structuredContent.events).toHaveLength(0);
  });
});
