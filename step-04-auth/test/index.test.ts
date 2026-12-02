import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import initSql from "../migrations/0001_init.sql?raw";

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

async function callMcpWithToken(
  token: string,
  id: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<JsonRpcResponse> {
  const response = await SELF.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      Host: "localhost",
      Authorization: `Bearer ${token}`,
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

describe("learn-mcp-step-04 auth & multi-company isolation", () => {
  beforeAll(async () => {
    const statements = initSql
      .split(";")
      .map((s: string) => s.trim())
      .filter((s: string) => s.length > 0);
    for (const stmt of statements) {
      await env.AUTH_DB.prepare(stmt).run();
    }

    const now = "2026-11-27T00:00:00.000Z";
    const future = "2027-11-27T00:00:00.000Z";

    // Seed two companies and three users
    await env.AUTH_DB.batch([
      env.AUTH_DB.prepare(
        "INSERT INTO organization (id, name, slug, createdAt) VALUES ('org-1', 'Karachi Foods', 'karachi-foods', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO organization (id, name, slug, createdAt) VALUES ('org-2', 'Lahore Traders', 'lahore-traders', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u-1', 'Ali Admin', 'ali@karachi.test', 1, ?1, ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u-2', 'Sara Member', 'sara@karachi.test', 1, ?1, ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u-3', 'Bilal OtherOrg', 'bilal@lahore.test', 1, ?1, ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES ('m-1', 'org-1', 'u-1', 'admin', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES ('m-2', 'org-1', 'u-2', 'member', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES ('m-3', 'org-2', 'u-3', 'admin', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO oauthAccessToken (id, token, clientId, userId, referenceId, expiresAt, scopes) VALUES ('t-1', 'tok-ali-admin', 'c1', 'u-1', 'org-1', ?1, 'notes:read notes:write')",
      ).bind(future),
      env.AUTH_DB.prepare(
        "INSERT INTO oauthAccessToken (id, token, clientId, userId, referenceId, expiresAt, scopes) VALUES ('t-2', 'tok-sara-member', 'c1', 'u-2', 'org-1', ?1, 'notes:read notes:write')",
      ).bind(future),
      env.AUTH_DB.prepare(
        "INSERT INTO oauthAccessToken (id, token, clientId, userId, referenceId, expiresAt, scopes) VALUES ('t-3', 'tok-bilal-org2', 'c1', 'u-3', 'org-2', ?1, 'notes:read notes:write')",
      ).bind(future),
    ]);
  });

  it("rejects unauthenticated /mcp requests with 401 and discovery metadata", async () => {
    const res = await SELF.fetch("http://localhost/mcp", {
      method: "POST",
      headers: { Host: "localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(
      "/.well-known/oauth-protected-resource",
    );

    const meta = await SELF.fetch(
      "http://localhost/.well-known/oauth-protected-resource",
      { headers: { Host: "localhost" } },
    );
    expect(meta.status).toBe(200);
    const json = (await meta.json()) as { resource: string };
    expect(json.resource).toBe("http://localhost/mcp");
  });

  it("isolates notes per company and per user", async () => {
    const created = await callMcpWithToken("tok-ali-admin", 10, "tools/call", {
      name: "create_note",
      arguments: {
        title: "Ali Secret Note",
        body: "Private pricing margin 18%",
      },
    });
    const noteId = created.result?.structuredContent?.id as string;
    expect(noteId).toBeTruthy();

    // Sara (same company, different user) cannot see or read Ali's note
    const saraList = await callMcpWithToken("tok-sara-member", 11, "tools/call", {
      name: "list_notes",
      arguments: {},
    });
    expect(saraList.result?.structuredContent?.count).toBe(0);

    const saraGet = await callMcpWithToken("tok-sara-member", 12, "tools/call", {
      name: "get_note",
      arguments: { id: noteId },
    });
    expect(saraGet.result?.isError).toBe(true);

    // Bilal (different company) cannot see or read Ali's note
    const bilalGet = await callMcpWithToken("tok-bilal-org2", 13, "tools/call", {
      name: "get_note",
      arguments: { id: noteId },
    });
    expect(bilalGet.result?.isError).toBe(true);
  });

  it("enforces admin role on list_company_members and scopes to caller's company", async () => {
    const memberTry = await callMcpWithToken("tok-sara-member", 20, "tools/call", {
      name: "list_company_members",
      arguments: {},
    });
    expect(memberTry.result?.isError).toBe(true);
    expect(memberTry.result?.content?.[0]?.text).toContain("403 Forbidden");

    const adminTry = await callMcpWithToken("tok-ali-admin", 21, "tools/call", {
      name: "list_company_members",
      arguments: {},
    });
    expect(adminTry.result?.isError).not.toBe(true);
    expect(adminTry.result?.structuredContent?.orgId).toBe("org-1");
    const members = adminTry.result?.structuredContent?.members as Array<{
      userId: string;
    }>;
    expect(members.map((m) => m.userId)).toEqual(["u-1", "u-2"]);
  });
});
