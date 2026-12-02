import { describe, expect, it } from "vitest";
import { withOtelSpan, type OtelSpanRecord } from "../src/telemetry";
import type { TenantContext } from "../src/tenant";

const tenant: TenantContext = {
  orgId: "org-alpha",
  userId: "user-1",
  role: "admin",
  tier: "shared",
  config: { tier: "shared", maxOrdersPerDay: 500, currency: "USD" },
  requestId: "trace-1234",
};

describe("Step 17 Testing & Observability", () => {
  it("emits OpenTelemetry-compatible spans with tenant metadata", async () => {
    const recorded: OtelSpanRecord[] = [];
    const value = await withOtelSpan(
      tenant,
      "mcp.tool.list_orders",
      async () => 42,
      (s) => recorded.push(s),
    );
    expect(value).toBe(42);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].orgId).toBe("org-alpha");
    expect(recorded[0].traceId).toBe("trace-1234");
    expect(recorded[0].status).toBe("ok");
  });
});
