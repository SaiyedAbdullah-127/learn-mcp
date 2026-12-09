# Observability — Stockroom MCP Server (`learn-mcp-step-17`)

## 1. Structured OpenTelemetry Spans (`src/telemetry.ts`)
Every tool execution wraps its work in `withOtelSpan(tenant, name, fn)`, emitting structured JSON logs to stdout (collected by Cloudflare Workers Logs / Observability):

```json
{
  "otel": {
    "traceId": "req-...",
    "spanId": "16-hex-chars",
    "name": "tool:list_orders",
    "orgId": "org-...",
    "requestId": "req-...",
    "durationMs": 42,
    "status": "ok"
  }
}
```

### Privacy & Tenant Hygiene
- Every span is tagged with `orgId` and `requestId` so logs can be filtered per tenant without leaking PII.
- Emails, bearer tokens, connection strings, and HMAC secrets are never logged.

## 2. Cloudflare Workers Observability
- Enable **Workers Logs** (`wrangler tail` or Cloudflare Dashboard -> Workers & Pages -> Observability).
- Filter by `otel.orgId` to isolate a single company's latency or errors.
- Filter by `otel.status = "error"` to inspect failed DB transactions, abstained semantic searches, or rejected confirmations.

## 3. Alerting & SLO Targets
- **Availability:** > 99.5% non-5xx responses on `/mcp` and `/.well-known/*`.
- **Latency (p95):** < 800 ms for KV/D1 reads; < 1,500 ms for Hyperdrive + Neon queries.
- **Security:** Any spike in `401 Unauthorized` or `outcome: "denied"` audit entries triggers investigation.
