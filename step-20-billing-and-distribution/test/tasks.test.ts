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

describe("Step 14 MCP Tasks", () => {
  it("creates, lists, and cancels tasks with strict tenant isolation", async () => {
    const alpha = makeTenant("org-alpha", "admin");
    const beta = makeTenant("org-beta", "admin");

    const created = await mcpCall(alpha, "tools/call", {
      name: "create_order_approval_task",
      arguments: { orderId: 777, amountCents: 900000 },
    });
    const taskId = created.result.structuredContent.taskId as string;
    expect(created.result.structuredContent.status).toBe("input_required");

    const alphaList = await mcpCall(alpha, "tools/call", {
      name: "list_tasks",
      arguments: {},
    });
    expect(alphaList.result.structuredContent.cacheScope).toBe("private");
    expect(alphaList.result.structuredContent.tasks.some((t: { taskId: string }) => t.taskId === taskId)).toBe(true);

    const betaGet = await mcpCall(beta, "tools/call", {
      name: "get_task",
      arguments: { taskId },
    });
    expect(betaGet.result.isError).toBe(true);

    const cancelled = await mcpCall(alpha, "tools/call", {
      name: "cancel_task",
      arguments: { taskId },
    });
    expect(cancelled.result.structuredContent.status).toBe("cancelled");
  });
});
