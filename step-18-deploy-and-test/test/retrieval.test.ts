import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handleWithRetrievalDeps } from "../src/index";
import { chunkByLines, EMBEDDING_DIMENSIONS } from "../src/retrieval";
import type { TenantContext } from "../src/tenant";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number;
  result?: {
    isError?: boolean;
    content?: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
  };
}

async function parseRpc(res: Response): Promise<JsonRpcResponse> {
  expect(res.status).toBe(200);
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("text/event-stream")) {
    const text = await res.text();
    const line = text.split("\n").find((l: string) => l.startsWith("data: "));
    if (!line) throw new Error(`Missing SSE line: ${text}`);
    return JSON.parse(line.slice(6)) as JsonRpcResponse;
  }
  return (await res.json()) as JsonRpcResponse;
}

const tenantA: TenantContext = {
  orgId: "org-alpha",
  userId: "u-alpha",
  role: "admin",
  tier: "shared",
  config: { tier: "shared", maxOrdersPerDay: 200, currency: "PKR" },
  requestId: "req-1",
};

describe("learn-mcp-step-08 pgvector retrieval & CI question set", () => {
  it("chunks documents with exact 1-based line numbers", () => {
    const text = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join("\n");
    const chunks = chunkByLines(text, 6, 2);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].lineStart).toBe(1);
    expect(chunks[0].lineEnd).toBe(6);
  });

  it("cites document and line numbers when similarity meets threshold", async () => {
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
        id: 1,
        method: "tools/call",
        params: {
          name: "search_knowledge_base",
          arguments: { query: "What is the return policy window?" },
        },
      }),
    });

    const res = await handleWithRetrievalDeps(req, { ...env, CONFIRMATION_HMAC_SECRET: (env as { CONFIRMATION_HMAC_SECRET?: string }).CONFIRMATION_HMAC_SECRET ?? "vitest-confirmation-hmac-secret-32b" } as typeof env, ctx, tenantA, {
      embedder: async (texts) =>
        texts.map(() => new Array(EMBEDDING_DIMENSIONS).fill(0.1)),
      txExecutor: async (tenant, fn) => {
        expect(tenant.orgId).toBe("org-alpha");
        return fn({
          async query() {
            return [
              {
                doc_id: "return-policy",
                title: "Return Policy",
                line_start: 4,
                line_end: 9,
                content: "Returns are accepted within 14 days of delivery.",
                score: 0.89,
              },
            ];
          },
        });
      },
    });
    await waitOnExecutionContext(ctx);

    const parsed = await parseRpc(res);
    expect(parsed.result?.structuredContent?.abstained).toBe(false);
    const hits = parsed.result?.structuredContent?.hits as Array<{ citation: string }>;
    expect(hits[0].citation).toBe("[return-policy:L4-L9]");
  });

  it("abstains when all passages fall below the similarity threshold", async () => {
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
        params: {
          name: "search_knowledge_base",
          arguments: { query: "How to repair a rocket engine?" },
        },
      }),
    });

    const res = await handleWithRetrievalDeps(req, { ...env, CONFIRMATION_HMAC_SECRET: (env as { CONFIRMATION_HMAC_SECRET?: string }).CONFIRMATION_HMAC_SECRET ?? "vitest-confirmation-hmac-secret-32b" } as typeof env, ctx, tenantA, {
      embedder: async (texts) =>
        texts.map(() => new Array(EMBEDDING_DIMENSIONS).fill(0.1)),
      txExecutor: async (_tenant, fn) =>
        fn({
          async query() {
            return [
              {
                doc_id: "return-policy",
                title: "Return Policy",
                line_start: 1,
                line_end: 3,
                content: "Unrelated text",
                score: 0.21,
              },
            ];
          },
        }),
    });
    await waitOnExecutionContext(ctx);

    const parsed = await parseRpc(res);
    expect(parsed.result?.structuredContent?.abstained).toBe(true);
    expect(parsed.result?.structuredContent?.hits).toEqual([]);
  });
});
