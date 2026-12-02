import type { TenantContext } from "./tenant";

export interface OtelSpanRecord {
  traceId: string;
  spanId: string;
  name: string;
  orgId: string;
  requestId: string;
  durationMs: number;
  status: "ok" | "error";
  error?: string;
}

export async function withOtelSpan<T>(
  tenant: TenantContext,
  name: string,
  fn: () => Promise<T>,
  sink: (span: OtelSpanRecord) => void = (span) => console.log(JSON.stringify({ otel: span })),
): Promise<T> {
  const start = Date.now();
  const traceId = tenant.requestId;
  const spanId = crypto.randomUUID().slice(0, 16);
  try {
    const result = await fn();
    sink({
      traceId,
      spanId,
      name,
      orgId: tenant.orgId,
      requestId: tenant.requestId,
      durationMs: Date.now() - start,
      status: "ok",
    });
    return result;
  } catch (err) {
    sink({
      traceId,
      spanId,
      name,
      orgId: tenant.orgId,
      requestId: tenant.requestId,
      durationMs: Date.now() - start,
      status: "error",
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
