import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number;
  result?: {
    isError?: boolean;
    content?: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
    tools?: Array<{
      name: string;
      annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
    }>;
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

describe("learn-mcp-step-02 notes tools", () => {
  it("exposes well-annotated notes tools", async () => {
    const res = await callMcp(1, "tools/list");
    const tools = res.result?.tools ?? [];
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

    expect(Object.keys(byName)).toEqual(
      expect.arrayContaining([
        "list_notes",
        "get_note",
        "create_note",
        "delete_note",
      ]),
    );
    expect(byName.list_notes.annotations?.readOnlyHint).toBe(true);
    expect(byName.get_note.annotations?.readOnlyHint).toBe(true);
    expect(byName.delete_note.annotations?.destructiveHint).toBe(true);
  });

  it("creates, lists, reads, and deletes a note in Workers KV", async () => {
    const created = await callMcp(2, "tools/call", {
      name: "create_note",
      arguments: {
        title: "Karachi Foods - Price List",
        body: "Called Ali at Karachi Foods; send updated Friday price list.",
        category: "sales-call",
        tags: ["karachi-foods", "friday"],
      },
    });
    expect(created.result?.isError).not.toBe(true);
    const id = created.result?.structuredContent?.id as string;
    expect(id).toBeTruthy();

    const listed = await callMcp(3, "tools/call", {
      name: "list_notes",
      arguments: { tag: "karachi-foods" },
    });
    expect(listed.result?.structuredContent?.count).toBe(1);

    const fetched = await callMcp(4, "tools/call", {
      name: "get_note",
      arguments: { id },
    });
    expect(fetched.result?.structuredContent?.title).toBe(
      "Karachi Foods - Price List",
    );

    const deleted = await callMcp(5, "tools/call", {
      name: "delete_note",
      arguments: { id },
    });
    expect(deleted.result?.structuredContent?.deleted).toBe(true);
  });

  it("returns recoverable errors for missing note IDs", async () => {
    const res = await callMcp(6, "tools/call", {
      name: "get_note",
      arguments: { id: "does-not-exist" },
    });
    expect(res.result?.isError).toBe(true);
    expect(res.result?.content?.[0]?.text).toContain("list_notes");
  });
});
