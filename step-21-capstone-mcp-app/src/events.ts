import { buildTenantEnvelope, kvKey, type TenantContext, type TenantEnvelope } from "./tenant";

export type StockroomEventType =
  | "order.created"
  | "order.approved"
  | "order.cancelled"
  | "inventory.low";

export interface CompanyEvent {
  seq: number;
  eventId: string;
  type: StockroomEventType;
  tenant: TenantEnvelope;
  payload: Record<string, unknown>;
  timestamp: string;
}

export async function emitCompanyEvent(
  kv: KVNamespace,
  tenant: TenantContext,
  type: StockroomEventType,
  payload: Record<string, unknown>,
): Promise<CompanyEvent> {
  const key = kvKey(tenant.orgId, "events:log");
  const existing = ((await kv.get(key, "json")) as CompanyEvent[] | null) ?? [];
  const nextSeq = (existing[existing.length - 1]?.seq ?? 0) + 1;
  const event: CompanyEvent = {
    seq: nextSeq,
    eventId: `evt-${crypto.randomUUID().slice(0, 8)}`,
    type,
    tenant: buildTenantEnvelope(tenant),
    payload,
    timestamp: new Date().toISOString(),
  };
  const updated = [...existing.slice(-99), event];
  await kv.put(key, JSON.stringify(updated));
  return event;
}

export async function pollCompanyEvents(
  kv: KVNamespace,
  orgId: string,
  sinceSeq = 0,
  types?: StockroomEventType[],
): Promise<CompanyEvent[]> {
  const key = kvKey(orgId, "events:log");
  const existing = ((await kv.get(key, "json")) as CompanyEvent[] | null) ?? [];
  return existing.filter(
    (e) => e.seq > sinceSeq && (!types || types.length === 0 || types.includes(e.type)),
  );
}
