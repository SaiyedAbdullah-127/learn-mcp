import { DurableObject } from "cloudflare:workers";

export interface DraftItem {
  sku: string;
  quantity: number;
}

export interface DraftOrderState {
  customerId: number | null;
  items: DraftItem[];
  updatedAt: string;
}

const RATE_LIMIT_PER_MINUTE = 30;

export class DraftOrderDO extends DurableObject<Env> {
  private initSchema() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS draft_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        customer_id INTEGER,
        items_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rate_hits (
        ts INTEGER NOT NULL
      );
    `);
  }

  private checkRateLimit(now: number): { allowed: boolean; remaining: number } {
    const windowStart = now - 60_000;
    this.ctx.storage.sql.exec("DELETE FROM rate_hits WHERE ts < ?", windowStart);
    const rows = this.ctx.storage.sql
      .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM rate_hits")
      .toArray();
    const count = Number(rows[0]?.cnt ?? 0);
    if (count >= RATE_LIMIT_PER_MINUTE) {
      return { allowed: false, remaining: 0 };
    }
    this.ctx.storage.sql.exec("INSERT INTO rate_hits (ts) VALUES (?)", now);
    return { allowed: true, remaining: RATE_LIMIT_PER_MINUTE - count - 1 };
  }

  async getDraft(): Promise<DraftOrderState> {
    this.initSchema();
    const rows = this.ctx.storage.sql
      .exec<{ customer_id: number | null; items_json: string; updated_at: string }>(
        "SELECT customer_id, items_json, updated_at FROM draft_state WHERE id = 1",
      )
      .toArray();
    if (rows.length === 0) {
      return { customerId: null, items: [], updatedAt: new Date(0).toISOString() };
    }
    return {
      customerId: rows[0].customer_id,
      items: JSON.parse(rows[0].items_json) as DraftItem[],
      updatedAt: rows[0].updated_at,
    };
  }

  async saveDraft(
    customerId: number,
    items: DraftItem[],
  ): Promise<{ draft: DraftOrderState; remainingQuota: number }> {
    this.initSchema();
    const rate = this.checkRateLimit(Date.now());
    if (!rate.allowed) {
      throw new Error("Rate limit exceeded: max 30 draft updates per minute.");
    }
    const updatedAt = new Date().toISOString();
    this.ctx.storage.sql.exec(
      `INSERT INTO draft_state (id, customer_id, items_json, updated_at)
       VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         customer_id = excluded.customer_id,
         items_json = excluded.items_json,
         updated_at = excluded.updated_at`,
      customerId,
      JSON.stringify(items),
      updatedAt,
    );
    return {
      draft: { customerId, items, updatedAt },
      remainingQuota: rate.remaining,
    };
  }

  async clearDraft(): Promise<void> {
    this.initSchema();
    this.ctx.storage.sql.exec("DELETE FROM draft_state WHERE id = 1");
  }
}
