import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { handleWithRetrievalDeps } from "../src/index";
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

  const res = await handleWithRetrievalDeps(req, { ...env, CONFIRMATION_HMAC_SECRET: (env as { CONFIRMATION_HMAC_SECRET?: string }).CONFIRMATION_HMAC_SECRET ?? "vitest-confirmation-hmac-secret-32b" } as typeof env, ctx, tenant, {
    txExecutor: async (_t, fn) => fn({ query: async () => [] }),
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  return dataLine ? JSON.parse(dataLine.slice(6)) : JSON.parse(text);
}

describe("Step 16 Security Hardening", () => {
  it("requires HMAC-sealed requestState and blocks cross-tenant or tampered replay", async () => {
    const alphaAdmin = makeTenant("org-alpha", "user-1", "admin");
    const betaAdmin = makeTenant("org-beta", "user-2", "admin");

    const step1 = await mcpCall(alphaAdmin, "tools/call", {
      name: "cancel_order",
      arguments: { orderId: 88, reason: "Customer requested cancellation" },
    });
    expect(step1.result.structuredContent.status).toBe("input_required");
    const token = step1.result.structuredContent.requestState as string;
    expect(token).toContain(".");

    // Cross-company replay must fail.
    const replay = await mcpCall(betaAdmin, "tools/call", {
      name: "cancel_order",
      arguments: {
        orderId: 88,
        reason: "Customer requested cancellation",
        confirmationToken: token,
        confirm: true,
      },
    });
    expect(replay.result.isError).toBe(true);
    expect(replay.result.content[0].text).toContain("different user or company");

    // Valid caller confirmation succeeds and writes to audit log.
    const confirmed = await mcpCall(alphaAdmin, "tools/call", {
      name: "cancel_order",
      arguments: {
        orderId: 88,
        reason: "Customer requested cancellation",
        confirmationToken: token,
        confirm: true,
      },
    });
    expect(confirmed.result.structuredContent.status).toBe("cancelled");

    const audit = await mcpCall(alphaAdmin, "tools/call", {
      name: "get_audit_log",
      arguments: {},
    });
    expect(audit.result.structuredContent.entries.some((e: { target: string; outcome: string }) => e.target === "order:88" && e.outcome === "allowed")).toBe(true);
  });
});
