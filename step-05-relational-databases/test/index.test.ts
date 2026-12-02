import { env, createExecutionContext, waitOnExecutionContext, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import initSql from "../migrations/0001_init.sql?raw";
import { handleWithQueryRunner } from "../src/index";
import { BusinessQuestionEnum, QUESTION_QUERIES } from "../src/sales-queries";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number;
  result?: {
    isError?: boolean;
    content?: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
  };
  error?: { code: number; message: string };
}

async function parseRpcResponse(response: Response): Promise<JsonRpcResponse> {
  expect(response.status).toBe(200);
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream")) {
    const text = await response.text();
    const dataLine = text
      .split("\n")
      .find((line: string) => line.startsWith("data: "));
    if (!dataLine) throw new Error(`Missing SSE data line: ${text}`);
    return JSON.parse(dataLine.slice(6)) as JsonRpcResponse;
  }
  return (await response.json()) as JsonRpcResponse;
}

describe("learn-mcp-step-05 relational 3NF sales server", () => {
  beforeAll(async () => {
    const statements = initSql
      .split(";")
      .map((s: string) => s.trim())
      .filter((s: string) => s.length > 0);
    for (const stmt of statements) {
      await env.AUTH_DB.prepare(stmt).run();
    }
  });

  it("requires auth on /mcp", async () => {
    const res = await SELF.fetch("http://localhost/mcp", {
      method: "POST",
      headers: { Host: "localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
  });

  it("describes the 3NF schema with org_id in every table", async () => {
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
        params: { name: "describe_schema", arguments: {} },
      }),
    });

    const res = await handleWithQueryRunner(req, env, ctx, {
      userId: "u-1",
      orgId: "org-1",
      role: "admin",
    });
    await waitOnExecutionContext(ctx);

    const parsed = await parseRpcResponse(res);
    const tables = parsed.result?.structuredContent?.tables as Array<{
      name: string;
      primaryKey: string[];
    }>;
    expect(tables.map((t) => t.name)).toEqual([
      "customers",
      "categories",
      "products",
      "orders",
      "order_items",
    ]);
    for (const table of tables) {
      expect(table.primaryKey[0]).toBe("org_id");
    }
  });

  it("runs all 10 fixed business questions scoped to caller org_id", async () => {
    const recordedCalls: Array<{ sql: string; params: unknown[] }> = [];

    for (const q of BusinessQuestionEnum.options) {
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
          id: 10,
          method: "tools/call",
          params: { name: "answer_business_question", arguments: { question: q } },
        }),
      });

      const res = await handleWithQueryRunner(
        req,
        env,
        ctx,
        { userId: "u-1", orgId: "org-tenant-abc", role: "member" },
        async (sql, params) => {
          recordedCalls.push({ sql, params });
          return [{ sample: 1 }];
        },
      );
      await waitOnExecutionContext(ctx);

      const parsed = await parseRpcResponse(res);
      expect(parsed.result?.isError).not.toBe(true);
      expect(parsed.result?.structuredContent?.orgId).toBe("org-tenant-abc");
    }

    expect(recordedCalls).toHaveLength(10);
    for (const call of recordedCalls) {
      expect(call.params).toEqual(["org-tenant-abc"]);
      expect(Object.values(QUESTION_QUERIES).some((q) => q.sql === call.sql)).toBe(true);
    }
  });

  it("compares staging.flat_sales vs 3NF tables", async () => {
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
        id: 20,
        method: "tools/call",
        params: {
          name: "compare_designs",
          arguments: { metric: "customer_city_breakdown" },
        },
      }),
    });

    const res = await handleWithQueryRunner(
      req,
      env,
      ctx,
      { userId: "u-1", orgId: "org-1", role: "admin" },
      async (sql) => {
        if (sql.includes("staging.flat_sales")) {
          return [
            { city: "Karachi", customers: 1, revenue_cents: 18000 },
            { city: "KHI", customers: 1, revenue_cents: 34000 },
          ];
        }
        return [{ city: "Karachi", customers: 1, revenue_cents: 52000 }];
      },
    );
    await waitOnExecutionContext(ctx);

    const parsed = await parseRpcResponse(res);
    expect(parsed.result?.isError).not.toBe(true);
    expect(parsed.result?.structuredContent?.anomalySummary).toContain("KHI");
  });
});
