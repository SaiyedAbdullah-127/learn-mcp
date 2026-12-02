import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number;
  result?: {
    isError?: boolean;
    content?: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
    resources?: Array<{ uri: string; name: string }>;
    contents?: Array<{ uri: string; text: string }>;
    prompts?: Array<{ name: string }>;
    messages?: Array<{ role: string; content: { type: string; text: string } }>;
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
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });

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

describe("learn-mcp-step-03 resources and prompts", () => {
  it("lists and reads notes as note://{id} resources", async () => {
    const created = await callMcp(1, "tools/call", {
      name: "create_note",
      arguments: {
        title: "Lahore Traders - Delivery",
        body: "Confirm Tuesday pallet delivery.",
        category: "follow-up",
        tags: ["lahore"],
      },
    });
    const id = created.result?.structuredContent?.id as string;

    const listed = await callMcp(2, "resources/list");
    const uris = listed.result?.resources?.map((r) => r.uri) ?? [];
    expect(uris).toContain(`note://${id}`);

    const read = await callMcp(3, "resources/read", {
      uri: `note://${id}`,
    });
    expect(read.result?.contents?.[0]?.text).toContain("Lahore Traders - Delivery");
    expect(read.result?.contents?.[0]?.text).toContain("Confirm Tuesday pallet delivery.");
  });

  it("lists and resolves the summarize_notes prompt", async () => {
    const prompts = await callMcp(4, "prompts/list");
    expect(prompts.result?.prompts?.map((p) => p.name)).toContain(
      "summarize_notes",
    );

    const resolved = await callMcp(5, "prompts/get", {
      name: "summarize_notes",
      arguments: { tag: "lahore" },
    });
    expect(resolved.result?.messages?.[0]?.content?.text).toContain('tagged "lahore"');
  });
});
