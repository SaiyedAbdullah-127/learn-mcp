import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number;
  result?: {
    isError?: boolean;
    content?: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
    tools?: Array<{ name: string }>;
  };
  error?: { code: number; message: string };
}

async function callMcp(
  id: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<JsonRpcResponse> {
  const response = await SELF.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      Host: "localhost",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params,
    }),
  });

  expect(response.status).toBe(200);
  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("text/event-stream")) {
    const text = await response.text();
    const dataLine = text
      .split("\n")
      .find((line: string) => line.startsWith("data: "));
    if (!dataLine) {
      throw new Error(`No SSE data line in response: ${text}`);
    }
    return JSON.parse(dataLine.slice(6)) as JsonRpcResponse;
  }

  return (await response.json()) as JsonRpcResponse;
}

describe("learn-mcp-step-01 stateless MCP server", () => {
  it("lists greet and get_time tools", async () => {
    const res = await callMcp(1, "tools/list");
    const toolNames = res.result?.tools?.map((t) => t.name) ?? [];
    expect(toolNames).toContain("greet");
    expect(toolNames).toContain("get_time");
  });

  it("handles 20 concurrent greet calls without leaking state between requests", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `User-${i + 1}`);

    const responses = await Promise.all(
      names.map((name, idx) =>
        callMcp(idx + 10, "tools/call", {
          name: "greet",
          arguments: { name },
        }),
      ),
    );

    responses.forEach((res, idx) => {
      const expectedName = names[idx];
      expect(res.error).toBeUndefined();
      expect(res.result?.isError).not.toBe(true);
      expect(res.result?.content?.[0]?.text).toContain(expectedName);
      expect(res.result?.structuredContent?.name).toBe(expectedName);
    });
  });

  it("returns formatted time for a valid IANA timezone and recoverable error for an invalid one", async () => {
    const valid = await callMcp(100, "tools/call", {
      name: "get_time",
      arguments: { timezone: "Asia/Karachi" },
    });
    expect(valid.result?.isError).not.toBe(true);
    expect(valid.result?.structuredContent?.timezone).toBe("Asia/Karachi");

    const invalid = await callMcp(101, "tools/call", {
      name: "get_time",
      arguments: { timezone: "Mars/Olympus" },
    });
    expect(invalid.result?.isError).toBe(true);
    expect(invalid.result?.content?.[0]?.text).toContain("Invalid IANA timezone");
  });
});
