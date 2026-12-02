
export interface SqlTx {
  query: (
    sql: string,
    params?: unknown[],
  ) => Promise<Array<Record<string, unknown>>>;
}

export type TxExecutor = <T>(
  orgId: string,
  fn: (tx: SqlTx) => Promise<T>,
) => Promise<T>;

/**
 * Resolve the Postgres connection string, preferring Cloudflare Hyperdrive
 * (with query caching disabled in Hyperdrive config) and falling back to NEON_URL.
 */
export function resolveConnectionString(env: Env): string {
  const hd = (env as unknown as { HYPERDRIVE?: { connectionString?: string } })
    .HYPERDRIVE;
  if (hd?.connectionString) {
    return hd.connectionString;
  }
  const neonUrl = (env as unknown as { NEON_URL?: string }).NEON_URL;
  if (neonUrl) {
    return neonUrl;
  }
  throw new Error(
    "Neither HYPERDRIVE nor NEON_URL is configured for Postgres access.",
  );
}

/**
 * Execute work inside a single Postgres transaction with `app.tenant_id`
 * scoped strictly to this transaction (`is_local = true`).
 * Fails closed if orgId is empty.
 */
export async function withTenantTransaction<T>(
  env: Env,
  orgId: string,
  fn: (tx: SqlTx) => Promise<T>,
): Promise<T> {
  if (!orgId || orgId.trim().length === 0) {
    throw new Error("Tenant orgId is required for database access.");
  }

  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: resolveConnectionString(env) });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);

    const tx: SqlTx = {
      async query(sql: string, params: unknown[] = []) {
        const res = await client.query(sql, params);
        return res.rows as Array<Record<string, unknown>>;
      },
    };

    const result = await fn(tx);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
