import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { processBulkImportBatch, type BulkImportMessage } from "../src/bulk-import";
import type { TxExecutor } from "../src/tenant";

describe("Step 12 Queues + Runtime Authority Re-check", () => {
  it("processes valid batch idempotently and skips duplicate deliveries", async () => {
    let dbWrites = 0;
    const msg: BulkImportMessage = {
      importId: "imp-100",
      idempotencyKey: "key-100",
      tenant: { orgId: "org-alpha", userId: "admin-1", requestId: "req-1" },
      rows: [
        { customerId: 1, sku: "SKU-1", quantity: 2 },
        { customerId: 2, sku: "SKU-2", quantity: 1 },
      ],
    };

    const txExecutor: TxExecutor = async (_t, fn) =>
      fn({
        query: async () => {
          dbWrites++;
          return [];
        },
      });

    const deps = {
      roleChecker: async () => "admin",
      txExecutor,
    };

    const first = await processBulkImportBatch(
      [{ body: msg, ack: () => {}, retry: () => {} }],
      env,
      deps,
    );
    expect(first[0].status).toBe("completed");
    expect(first[0].processedRows).toBe(2);
    expect(dbWrites).toBe(2);

    const dup = await processBulkImportBatch(
      [{ body: msg, ack: () => {}, retry: () => {} }],
      env,
      deps,
    );
    expect(dup[0].status).toBe("duplicate_skipped");
    expect(dbWrites).toBe(2);
  });

  it("stops and writes nothing if user was removed or demoted mid-run", async () => {
    let dbWrites = 0;
    const baseMsg: BulkImportMessage = {
      importId: "imp-revoked",
      idempotencyKey: "key-revoked",
      tenant: { orgId: "org-alpha", userId: "ex-admin", requestId: "req-2" },
      rows: [{ customerId: 1, sku: "SKU-1", quantity: 1 }],
    };

    const txExecutor: TxExecutor = async (_t, fn) =>
      fn({
        query: async () => {
          dbWrites++;
          return [];
        },
      });

    const removed = await processBulkImportBatch(
      [{ body: baseMsg, ack: () => {}, retry: () => {} }],
      env,
      {
        roleChecker: async () => null,
        txExecutor,
      },
    );
    expect(removed[0].status).toBe("denied_revoked_authority");
    expect(dbWrites).toBe(0);

    const demoted = await processBulkImportBatch(
      [
        {
          body: { ...baseMsg, importId: "imp-demoted", idempotencyKey: "key-demoted" },
          ack: () => {},
          retry: () => {},
        },
      ],
      env,
      {
        roleChecker: async () => "member",
        txExecutor,
      },
    );
    expect(demoted[0].status).toBe("denied_revoked_authority");
    expect(dbWrites).toBe(0);
  });
});
