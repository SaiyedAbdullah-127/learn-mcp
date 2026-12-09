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

  const res = await handleWithRetrievalDeps(req, { ...env, CONFIRMATION_HMAC_SECRET: (env as { CONFIRMATION_HMAC_SECRET?: string }).CONFIRMATION_HMAC_SECRET ?? "vitest-confirmation-hmac-secret-32b" } as typeof env, ctx, tenant);
  expect(res.status).toBe(200);
  const text = await res.text();
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  return dataLine ? JSON.parse(dataLine.slice(6)) : JSON.parse(text);
}

describe("Step 13 Cloudflare Workflows", () => {
  it("starts an approval workflow and isolates status lookup by company", async () => {
    const alpha = makeTenant("org-alpha", "admin");
    const beta = makeTenant("org-beta", "admin");

    const startRes = await mcpCall(alpha, "tools/call", {
      name: "start_order_approval",
      arguments: { orderId: 501, amountCents: 750000 },
    });
    const workflowId = startRes.result.structuredContent.workflowId as string;
    expect(workflowId).toBeTruthy();
    expect(startRes.result.structuredContent.status).toBe("waiting_approval");

    const alphaStatus = await mcpCall(alpha, "tools/call", {
      name: "get_approval_status",
      arguments: { workflowId },
    });
    expect(alphaStatus.result.structuredContent.status).toBe("waiting_approval");

    const betaStatus = await mcpCall(beta, "tools/call", {
      name: "get_approval_status",
      arguments: { workflowId },
    });
    expect(betaStatus.result.isError).toBe(true);
  });
});
