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

  it("handles MCP Tasks JSON-RPC protocol (tools/call+task, tasks/get, tasks/list, tasks/result, tasks/cancel)", async () => {
    const alpha = makeTenant("org-alpha-rpc", "admin");
    const beta = makeTenant("org-beta-rpc", "admin");

    const started = await mcpCall(alpha, "tools/call", {
      name: "create_order_approval_task",
      arguments: { orderId: 888, amountCents: 125000 },
      task: { ttl: 60000 },
    });
    const taskId = started.result.task.taskId as string;
    expect(started.result.task.status).toBe("input_required");

    const fetched = await mcpCall(alpha, "tasks/get", { taskId });
    expect(fetched.result.taskId).toBe(taskId);

    const listed = await mcpCall(alpha, "tasks/list", {});
    expect(listed.result.tasks.some((t: { taskId: string }) => t.taskId === taskId)).toBe(true);

    const payload = await mcpCall(alpha, "tasks/result", { taskId });
    expect(payload.result.structuredContent.taskId).toBe(taskId);

    const crossTenant = await mcpCall(beta, "tasks/get", { taskId });
    expect(crossTenant.error.code).toBe(-32602);

    const cancelled = await mcpCall(alpha, "tasks/cancel", { taskId });
    expect(cancelled.result.status).toBe("cancelled");
  });
});
