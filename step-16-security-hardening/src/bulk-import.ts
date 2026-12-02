import { kvKey, withTenantDb, type TenantEnvelope, type TxExecutor } from "./tenant";

export interface BulkOrderRow {
  customerId: number;
  sku: string;
  quantity: number;
}

export interface BulkImportMessage {
  importId: string;
  idempotencyKey: string;
  tenant: TenantEnvelope;
  rows: BulkOrderRow[];
}

export interface ImportJobStatus {
  importId: string;
  orgId: string;
  status: "queued" | "completed" | "duplicate_skipped" | "denied_revoked_authority";
  processedRows: number;
  reason?: string;
  updatedAt: string;
}

export type RoleChecker = (
  orgId: string,
  userId: string,
) => Promise<string | null>;

export async function defaultRoleChecker(
  db: D1Database,
  orgId: string,
  userId: string,
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT role FROM member WHERE organizationId = ? AND userId = ? LIMIT 1`,
    )
    .bind(orgId, userId)
    .first<{ role: string }>();
  return row?.role ?? null;
}

export async function processBulkImportBatch(
  messages: readonly { body: BulkImportMessage; ack: () => void; retry: () => void }[],
  env: Env,
  deps?: { roleChecker?: RoleChecker; txExecutor?: TxExecutor },
): Promise<ImportJobStatus[]> {
  const checkRole: RoleChecker =
    deps?.roleChecker ??
    ((orgId, userId) => defaultRoleChecker(env.AUTH_DB, orgId, userId));

  const results: ImportJobStatus[] = [];

  for (const msg of messages) {
    const { importId, idempotencyKey, tenant, rows } = msg.body;

    // Re-check current membership and role right before touching business data.
    const currentRole = await checkRole(tenant.orgId, tenant.userId);
    if (!currentRole || !["owner", "admin"].includes(currentRole)) {
      const denied: ImportJobStatus = {
        importId,
        orgId: tenant.orgId,
        status: "denied_revoked_authority",
        processedRows: 0,
        reason: currentRole
          ? `User role '${currentRole}' is no longer authorized for bulk imports.`
          : "User is no longer a member of this organization.",
        updatedAt: new Date().toISOString(),
      };
      await env.CONFIG_KV.put(kvKey(tenant.orgId, `import:${importId}`), JSON.stringify(denied));
      msg.ack();
      results.push(denied);
      continue;
    }

    // Idempotency guard: skip duplicate deliveries of the same idempotencyKey.
    const dedupKey = kvKey(tenant.orgId, `import-dedup:${idempotencyKey}`);
    const alreadyDone = await env.CONFIG_KV.get(dedupKey);
    if (alreadyDone) {
      const skipped: ImportJobStatus = {
        importId,
        orgId: tenant.orgId,
        status: "duplicate_skipped",
        processedRows: 0,
        reason: "Duplicate queue delivery skipped idempotently.",
        updatedAt: new Date().toISOString(),
      };
      await env.CONFIG_KV.put(kvKey(tenant.orgId, `import:${importId}`), JSON.stringify(skipped));
      msg.ack();
      results.push(skipped);
      continue;
    }

    const execTx: TxExecutor =
      deps?.txExecutor ?? ((ctx, fn) => withTenantDb(env, { ...ctx, role: currentRole, tier: "shared", config: { tier: "shared", maxOrdersPerDay: 500, currency: "USD" } }, fn));

    await execTx(
      {
        orgId: tenant.orgId,
        userId: tenant.userId,
        role: currentRole,
        tier: "shared",
        config: { tier: "shared", maxOrdersPerDay: 500, currency: "USD" },
        requestId: tenant.requestId,
      },
      async (tx) => {
        for (const r of rows) {
          const orderId = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
          const custId = `cust-${r.customerId}`;
          await tx.query(
            `INSERT INTO orders (org_id, order_id, customer_id, order_date, status, total_cents)
             VALUES ($1, $2, $3, CURRENT_DATE, 'pending', 0)`,
            [tenant.orgId, orderId, custId],
          );
        }
      },
    );

    await env.CONFIG_KV.put(dedupKey, importId, { expirationTtl: 86400 });
    const completed: ImportJobStatus = {
      importId,
      orgId: tenant.orgId,
      status: "completed",
      processedRows: rows.length,
      updatedAt: new Date().toISOString(),
    };
    await env.CONFIG_KV.put(kvKey(tenant.orgId, `import:${importId}`), JSON.stringify(completed));
    msg.ack();
    results.push(completed);
  }

  return results;
}
