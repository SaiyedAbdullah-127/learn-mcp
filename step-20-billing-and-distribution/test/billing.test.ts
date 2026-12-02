import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { handleWithRetrievalDeps } from "../src/index";
import type { TenantContext } from "../src/tenant";

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

function makeTenant(orgId: string, role = "admin"): TenantContext {
  return {
    orgId,
    userId: `user-${orgId}`,
    role,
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

  const res = await handleWithRetrievalDeps(req, env, ctx, tenant);
  expect(res.status).toBe(200);
  const text = await res.text();
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  return dataLine ? JSON.parse(dataLine.slice(6)) : JSON.parse(text);
}

describe("Step 20 Billing & Quotas", () => {
  it("tracks per-company usage and upgrades plan via URL-mode elicitation", async () => {
    const alpha = makeTenant("org-alpha", "admin");
    const beta = makeTenant("org-beta", "admin");

    const before = await mcpCall(alpha, "tools/call", {
      name: "get_billing_status",
      arguments: {},
    });
    expect(before.result.structuredContent.plan).toBe("free");
    expect(before.result.structuredContent.usedToday).toBe(1);

    const checkout = await mcpCall(alpha, "tools/call", {
      name: "create_checkout_session",
      arguments: { targetPlan: "pro" },
    });
    expect(checkout.result.structuredContent.status).toBe("input_required");
    expect(checkout.result.structuredContent.checkoutUrl).toContain("checkout.stripe.com");
    const token = checkout.result.structuredContent.requestState as string;

    // Cross-company token replay must fail.
    const betaReplay = await mcpCall(beta, "tools/call", {
      name: "create_checkout_session",
      arguments: { targetPlan: "pro", confirmationToken: token },
    });
    expect(betaReplay.result.isError).toBe(true);

    const activated = await mcpCall(alpha, "tools/call", {
      name: "create_checkout_session",
      arguments: { targetPlan: "pro", confirmationToken: token },
    });
    expect(activated.result.structuredContent.status).toBe("activated");
    expect(activated.result.structuredContent.plan).toBe("pro");
  });
});
