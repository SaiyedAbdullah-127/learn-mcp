import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import initSql from "../migrations/0001_init.sql?raw";
import {
  buildTenantEnvelope,
  doName,
  kvKey,
  resolveTenantConnectionString,
  resolveTenantContext,
} from "../src/tenant";

describe("step-17-testing-and-observability cross-tenant isolation suite", () => {
  beforeAll(async () => {
    const statements = initSql
      .split(";")
      .map((s: string) => s.trim())
      .filter((s: string) => s.length > 0);
    for (const stmt of statements) {
      await env.AUTH_DB.prepare(stmt.replace(/CREATE TABLE (?!IF NOT EXISTS )/i, "CREATE TABLE IF NOT EXISTS ")).run();
    }

    const now = "2026-11-27T00:00:00.000Z";
    const future = "2027-11-27T00:00:00.000Z";

    await env.AUTH_DB.batch([
      env.AUTH_DB.prepare(
        "INSERT OR IGNORE INTO organization (id, name, slug, createdAt) VALUES ('org-shared', 'Shared Co', 'shared-co', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT OR IGNORE INTO organization (id, name, slug, createdAt) VALUES ('org-ent', 'Enterprise Co', 'ent-co', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT OR IGNORE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u-shared', 'Ali', 'ali@shared.test', 1, ?1, ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT OR IGNORE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u-ent', 'Zara', 'zara@ent.test', 1, ?1, ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT OR REPLACE INTO member (id, organizationId, userId, role, createdAt) VALUES ('m-shared', 'org-shared', 'u-shared', 'admin', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT OR REPLACE INTO member (id, organizationId, userId, role, createdAt) VALUES ('m-ent', 'org-ent', 'u-ent', 'admin', ?1)",
      ).bind(now),
      env.AUTH_DB.prepare(
        "INSERT OR REPLACE INTO oauthAccessToken (id, token, clientId, userId, referenceId, expiresAt, scopes) VALUES ('t-shared', 'tok-shared', 'c1', 'u-shared', 'org-shared', ?1, 'sales:read sales:write')",
      ).bind(future),
      env.AUTH_DB.prepare(
        "INSERT OR REPLACE INTO oauthAccessToken (id, token, clientId, userId, referenceId, expiresAt, scopes) VALUES ('t-ent', 'tok-ent', 'c1', 'u-ent', 'org-ent', ?1, 'sales:read sales:write')",
      ).bind(future),
    ]);
  });

  it("refuses unauthenticated MCP requests with 401", async () => {
    const res = await SELF.fetch("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
  });

  it("enforces non-empty orgId in tenant helpers and routes shared vs enterprise DBs", () => {
    expect(kvKey("org-shared", "config")).toBe("org:org-shared:config");
    expect(doName("org-shared", "u-shared")).toBe("org:org-shared:user:u-shared");
    expect(() => kvKey("", "config")).toThrow("orgId must not be empty");

    const envelope = buildTenantEnvelope({
      orgId: "org-shared",
      userId: "u-shared",
      role: "admin",
      tier: "shared",
      config: { tier: "shared", maxOrdersPerDay: 200, currency: "USD" },
      requestId: "req-ct-1",
    });
    expect(envelope).toEqual({ orgId: "org-shared", userId: "u-shared", requestId: "req-ct-1" });

    const sharedConn = resolveTenantConnectionString(env, "shared");
    const entConn = resolveTenantConnectionString(env, "enterprise");
    expect(sharedConn).not.toBe(entConn);
  });

  it("re-checks D1 membership and role on every request (demotion + removal)", async () => {
    const req = new Request("http://localhost/mcp", {
      headers: { Authorization: "Bearer tok-shared" },
    });
    const before = await resolveTenantContext(req, env);
    expect(before?.orgId).toBe("org-shared");
    expect(before?.role).toBe("admin");

    await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE id = 'm-shared'").run();
    const demoted = await resolveTenantContext(req, env);
    expect(demoted?.role).toBe("member");

    await env.AUTH_DB.prepare("DELETE FROM member WHERE id = 'm-shared'").run();
    const removed = await resolveTenantContext(req, env);
    expect(removed).toBeNull();
  });

  it("isolates KV state strictly by company prefix", async () => {
    await env.CONFIG_KV.put(kvKey("org-shared", "secret-note"), "alpha-only");
    await env.CONFIG_KV.put(kvKey("org-ent", "secret-note"), "beta-only");
    expect(await env.CONFIG_KV.get(kvKey("org-shared", "secret-note"))).toBe("alpha-only");
    expect(await env.CONFIG_KV.get(kvKey("org-ent", "secret-note"))).toBe("beta-only");
  });
  it("blocks cross-tenant replay of HMAC-sealed confirmation state", async () => {
    const { sealRequestState, verifyRequestState } = await import("../src/security");
    const secret = "vitest-confirmation-hmac-secret-32b";
    const alpha = {
      orgId: "org-shared",
      userId: "u-shared",
      role: "admin",
      tier: "shared" as const,
      config: { tier: "shared" as const, maxOrdersPerDay: 500, currency: "USD" },
      requestId: "req-alpha",
    };
    const beta = { ...alpha, orgId: "org-ent", userId: "u-ent", requestId: "req-beta" };
    const token = await sealRequestState(alpha, "cancel_order", { orderId: "ORD-1" }, secret);
    const sameOrg = await verifyRequestState(token, alpha, "cancel_order", { orderId: "ORD-1" }, secret);
    expect(sameOrg.ok).toBe(true);
    const crossOrg = await verifyRequestState(token, beta, "cancel_order", { orderId: "ORD-1" }, secret);
    expect(crossOrg.ok).toBe(false);
  });
});
