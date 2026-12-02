import { createExecutionContext, env, SELF, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import initSql from "../migrations/0001_init.sql?raw";
import { handleWithTenant } from "../src/index";
import {
  buildTenantEnvelope,
  doName,
  kvKey,
  resolveTenantConnectionString,
  resolveTenantContext,
} from "../src/tenant";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number;
  result?: {
    isError?: boolean;
    content?: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
  };
}

async function callMcpWithToken(
  token: string,
  id: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<JsonRpcResponse> {
  const res = await SELF.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      Host: "localhost",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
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

describe("learn-mcp-step-07 cross-tenant isolation suite", () => {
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

    await env.AUTH_DB.batch([
      env.AUTH_DB.prepare(
        "INSERT INTO organization (id, name, slug, createdAt) VALUES ('org-shared', 'Shared Co', 'shared-co', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO organization (id, name, slug, createdAt) VALUES ('org-ent', 'Enterprise Co', 'ent-co', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u-shared', 'Ali', 'ali@shared.test', 1, ?1, ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u-ent', 'Zara', 'zara@ent.test', 1, ?1, ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES ('m-shared', 'org-shared', 'u-shared', 'admin', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES ('m-ent', 'org-ent', 'u-ent', 'admin', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT INTO oauthAccessToken (id, token, clientId, userId, referenceId, expiresAt, scopes) VALUES ('t-shared', 'tok-shared', 'c1', 'u-shared', 'org-shared', ?1, 'sales:read sales:write')",
      ).bind(future),
      env.AUTH_DB.prepare(
        "INSERT INTO oauthAccessToken (id, token, clientId, userId, referenceId, expiresAt, scopes) VALUES ('t-ent', 'tok-ent', 'c1', 'u-ent', 'org-ent', ?1, 'sales:read sales:write')",
      ).bind(future),
    ]);

    await env.CONFIG_KV.put(
      kvKey("org-ent", "config"),
      JSON.stringify({ tier: "enterprise", currency: "USD", maxOrdersPerDay: 5000 }),
    );
  });

  it("enforces non-empty orgId in tenant helpers", () => {
    expect(kvKey("org-1", "config")).toBe("org:org-1:config");
    expect(doName("org-1", "u-1")).toBe("org:org-1:user:u-1");
    expect(() => kvKey("", "config")).toThrow("orgId must not be empty");
    const envl = buildTenantEnvelope({
      orgId: "org-1",
      userId: "u-1",
      role: "admin",
      tier: "shared",
      config: { tier: "shared", maxOrdersPerDay: 200, currency: "PKR" },
      requestId: "req-1",
    });
    expect(envl).toEqual({ orgId: "org-1", userId: "u-1", requestId: "req-1" });
  });

  it("isolates company settings in KV between tenants", async () => {
    await callMcpWithToken("tok-shared", 1, "tools/call", {
      name: "update_company_settings",
      arguments: { currency: "EUR", maxOrdersPerDay: 50 },
    });

    const entProfile = await callMcpWithToken("tok-ent", 2, "tools/call", {
      name: "get_tenant_profile",
      arguments: {},
    });
    expect(entProfile.result?.structuredContent?.orgId).toBe("org-ent");
    expect(entProfile.result?.structuredContent?.tier).toBe("enterprise");
    expect(entProfile.result?.structuredContent?.currency).toBe("USD");
  });

  it("routes shared vs enterprise tenants to their respective Hyperdrive DB", () => {
    const sharedUrl = resolveTenantConnectionString(env, "shared");
    const entUrl = resolveTenantConnectionString(env, "enterprise");
    expect(sharedUrl).not.toBe(entUrl);
    expect(entUrl).toContain("enterprise");
  });

  it("reflects member demotion and removal immediately on next request", async () => {
    await env.AUTH_DB.prepare(
      "UPDATE member SET role = 'member' WHERE id = 'm-shared'",
    ).run();

    const demotedRes = await callMcpWithToken("tok-shared", 3, "tools/call", {
      name: "update_company_settings",
      arguments: { currency: "USD" },
    });
    expect(demotedRes.result?.isError).toBe(true);
    expect(demotedRes.result?.content?.[0]?.text).toContain("403 Forbidden");

    await env.AUTH_DB.prepare("DELETE FROM member WHERE id = 'm-shared'").run();

    const req = new Request("http://localhost/mcp", {
      headers: { Authorization: "Bearer tok-shared" },
    });
    const ctx = await resolveTenantContext(req, env);
    expect(ctx).toBeNull();
  });

  it("passes tenant context to DB router without leaking across tenants", async () => {
    const seenOrgs: string[] = [];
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
        params: { name: "list_orders", arguments: { limit: 5 } },
      }),
    });

    const res = await handleWithTenant(
      req,
      env,
      ctx,
      {
        orgId: "org-ent",
        userId: "u-ent",
        role: "admin",
        tier: "enterprise",
        config: { tier: "enterprise", currency: "USD", maxOrdersPerDay: 5000 },
        requestId: "req-ent",
      },
      async (tenant, fn) => {
        seenOrgs.push(tenant.orgId);
        return fn({ async query() { return []; } });
      },
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    expect(seenOrgs).toEqual(["org-ent"]);
  });
});
