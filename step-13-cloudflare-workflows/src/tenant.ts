
export type TenantTier = "shared" | "enterprise";

export interface TenantConfig {
  tier: TenantTier;
  maxOrdersPerDay: number;
  currency: string;
}

export interface TenantContext {
  orgId: string;
  userId: string;
  role: string;
  tier: TenantTier;
  config: TenantConfig;
  requestId: string;
}

export interface TenantEnvelope {
  orgId: string;
  userId: string;
  requestId: string;
}

export interface SqlTx {
  query: (
    sql: string,
    params?: unknown[],
  ) => Promise<Array<Record<string, unknown>>>;
}

export type TxExecutor = <T>(
  ctx: TenantContext,
  fn: (tx: SqlTx) => Promise<T>,
) => Promise<T>;

const DEFAULT_CONFIG: TenantConfig = {
  tier: "shared",
  maxOrdersPerDay: 200,
  currency: "PKR",
};

function assertNonEmptyId(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label} must not be empty.`);
  }
  return trimmed;
}

/**
 * Build a tenant-scoped KV key (`org:<orgId>:...`).
 */
export function kvKey(orgId: string, ...segments: string[]): string {
  const safeOrg = assertNonEmptyId(orgId, "orgId");
  const safeSegments = segments.map((s) => assertNonEmptyId(s, "key segment"));
  return `org:${safeOrg}:${safeSegments.join(":")}`;
}

/**
 * Build a tenant-scoped Durable Object name (`org:<orgId>` or `org:<orgId>:user:<userId>`).
 */
export function doName(orgId: string, userId?: string): string {
  const safeOrg = assertNonEmptyId(orgId, "orgId");
  if (userId) {
    return `org:${safeOrg}:user:${assertNonEmptyId(userId, "userId")}`;
  }
  return `org:${safeOrg}`;
}

/**
 * Build a tenant envelope for Queues, Workflows, Tasks, and Events.
 */
export function buildTenantEnvelope(ctx: TenantContext): TenantEnvelope {
  return {
    orgId: assertNonEmptyId(ctx.orgId, "orgId"),
    userId: assertNonEmptyId(ctx.userId, "userId"),
    requestId: ctx.requestId,
  };
}

export async function getTenantConfig(
  kv: KVNamespace,
  orgId: string,
): Promise<TenantConfig> {
  const raw = await kv.get<Partial<TenantConfig>>(kvKey(orgId, "config"), "json");
  return {
    tier: raw?.tier === "enterprise" ? "enterprise" : "shared",
    maxOrdersPerDay: raw?.maxOrdersPerDay ?? DEFAULT_CONFIG.maxOrdersPerDay,
    currency: raw?.currency ?? DEFAULT_CONFIG.currency,
  };
}

/**
 * Resolve TenantContext once per request from the verified Bearer token,
 * re-checking membership and role in D1 on every call.
 */
export async function resolveTenantContext(
  request: Request,
  env: Env,
): Promise<TenantContext | null> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return null;
  }

  const nowIso = new Date().toISOString();
  let userId: string | null = null;
  let orgId: string | null = null;

  const oauthRow = await env.AUTH_DB.prepare(
    "SELECT userId, referenceId, expiresAt FROM oauthAccessToken WHERE token = ?1 LIMIT 1",
  )
    .bind(token)
    .first<{ userId: string | null; referenceId: string | null; expiresAt: string }>();

  if (oauthRow && oauthRow.userId && oauthRow.expiresAt > nowIso) {
    userId = oauthRow.userId;
    orgId = oauthRow.referenceId;
  } else {
    const sessionRow = await env.AUTH_DB.prepare(
      "SELECT userId, activeOrganizationId, expiresAt FROM session WHERE token = ?1 LIMIT 1",
    )
      .bind(token)
      .first<{
        userId: string;
        activeOrganizationId: string | null;
        expiresAt: string;
      }>();

    if (sessionRow && sessionRow.expiresAt > nowIso) {
      userId = sessionRow.userId;
      orgId = sessionRow.activeOrganizationId;
    } else if (token.split(".").length === 3) {
      const origin = new URL(request.url).origin;
      const { oauthProviderResourceClient } = await import(
        "@better-auth/oauth-provider/resource-client"
      );
      const { createAuth } = await import("./auth");
      const rc = oauthProviderResourceClient(createAuth(env, origin)).getActions();
      for (const aud of [`${origin}/mcp`, origin]) {
        try {
          const payload = (await rc.verifyBearerToken(token, {
            verifyOptions: { audience: aud, issuer: `${origin}/api/auth` },
          })) as { sub?: string; org_id?: string } | null;
          if (payload?.sub) {
            userId = payload.sub;
            orgId = payload.org_id ?? null;
            break;
          }
        } catch {
          // Try next audience
        }
      }
    }
  }

  if (!userId) {
    return null;
  }

  // Re-check membership and role in D1 on every request (immediate revocation/demotion)
  const memberRow = orgId
    ? await env.AUTH_DB.prepare(
        "SELECT organizationId, role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1",
      )
        .bind(userId, orgId)
        .first<{ organizationId: string; role: string }>()
    : await env.AUTH_DB.prepare(
        "SELECT organizationId, role FROM member WHERE userId = ?1 ORDER BY createdAt ASC LIMIT 1",
      )
        .bind(userId)
        .first<{ organizationId: string; role: string }>();

  if (!memberRow) {
    return null;
  }

  const config = await getTenantConfig(env.CONFIG_KV, memberRow.organizationId);

  return {
    orgId: memberRow.organizationId,
    userId,
    role: memberRow.role,
    tier: config.tier,
    config,
    requestId: crypto.randomUUID(),
  };
}

/**
 * Resolve the Hyperdrive connection string for the tenant's tier.
 */
export function resolveTenantConnectionString(
  env: Env,
  tier: TenantTier,
): string {
  const bindings = env as unknown as {
    HYPERDRIVE?: { connectionString?: string };
    HYPERDRIVE_ENTERPRISE?: { connectionString?: string };
    NEON_URL?: string;
  };
  if (tier === "enterprise" && bindings.HYPERDRIVE_ENTERPRISE?.connectionString) {
    return bindings.HYPERDRIVE_ENTERPRISE.connectionString;
  }
  if (bindings.HYPERDRIVE?.connectionString) {
    return bindings.HYPERDRIVE.connectionString;
  }
  if (bindings.NEON_URL) {
    return bindings.NEON_URL;
  }
  throw new Error("No database connection string configured.");
}

/**
 * Route queries to the shared RLS Neon DB or dedicated enterprise DB
 * inside a single transaction with `app.tenant_id` set locally.
 */
export async function withTenantDb<T>(
  env: Env,
  ctx: TenantContext,
  fn: (tx: SqlTx) => Promise<T>,
): Promise<T> {
  const safeOrg = assertNonEmptyId(ctx.orgId, "orgId");
  const { Pool } = await import("pg");
  const pool = new Pool({
    connectionString: resolveTenantConnectionString(env, ctx.tier),
  });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      safeOrg,
    ]);

    const tx: SqlTx = {
      async query(sql: string, params: unknown[] = []) {
        const res = await client.query(sql, params);
        return res.rows as Array<Record<string, unknown>>;
      },
    };

    const result = await fn(tx);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
