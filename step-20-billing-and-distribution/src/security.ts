import { kvKey, type TenantContext } from "./tenant";

export interface SealedStatePayload {
  orgId: string;
  userId: string;
  tool: string;
  argsDigest: string;
  exp: number;
}

export interface AuditEntry {
  id: string;
  orgId: string;
  userId: string;
  action: string;
  target: string;
  outcome: "allowed" | "denied";
  timestamp: string;
}

export function resolveConfirmationSecret(env: { CONFIRMATION_HMAC_SECRET?: string }): string {
  const secret = env.CONFIRMATION_HMAC_SECRET?.trim();
  if (!secret) {
    throw new Error("CONFIRMATION_HMAC_SECRET secret is not configured.");
  }
  return secret;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array<ArrayBuffer> {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function digestArgs(args: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(args));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return toBase64Url(new Uint8Array(hash));
}

export async function sealRequestState(
  tenant: TenantContext,
  tool: string,
  args: unknown,
  secret: string,
  ttlMs = 5 * 60_000,
): Promise<string> {
  if (!secret?.trim()) throw new Error("CONFIRMATION_HMAC_SECRET is required.");
  const payload: SealedStatePayload = {
    orgId: tenant.orgId,
    userId: tenant.userId,
    tool,
    argsDigest: await digestArgs(args),
    exp: Date.now() + ttlMs,
  };
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64)),
  );
  return `${payloadB64}.${toBase64Url(sig)}`;
}

export async function verifyRequestState(
  token: string,
  tenant: TenantContext,
  tool: string,
  args: unknown,
  secret: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!secret?.trim()) return { ok: false, reason: "Confirmation secret is not configured." };
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false, reason: "Malformed confirmation token." };
  const [payloadB64, sigB64] = parts;

  try {
    const key = await importHmacKey(secret);
    const sigBytes = fromBase64Url(sigB64);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(payloadB64),
    );
    if (!valid) return { ok: false, reason: "Invalid confirmation token signature." };

    const payload = JSON.parse(
      new TextDecoder().decode(fromBase64Url(payloadB64)),
    ) as SealedStatePayload;

    if (Date.now() > payload.exp) return { ok: false, reason: "Confirmation token expired." };
    if (payload.orgId !== tenant.orgId || payload.userId !== tenant.userId) {
      return { ok: false, reason: "Confirmation token belongs to a different user or company." };
    }
    if (payload.tool !== tool) return { ok: false, reason: "Confirmation token tool mismatch." };
    const expectedDigest = await digestArgs(args);
    if (payload.argsDigest !== expectedDigest) {
      return { ok: false, reason: "Confirmation token arguments do not match." };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "Failed to verify confirmation token." };
  }
}

export async function appendAuditLog(
  kv: KVNamespace,
  tenant: TenantContext,
  action: string,
  target: string,
  outcome: "allowed" | "denied",
): Promise<AuditEntry> {
  const key = kvKey(tenant.orgId, "audit:log");
  const existing = ((await kv.get(key, "json")) as AuditEntry[] | null) ?? [];
  const entry: AuditEntry = {
    id: `aud-${crypto.randomUUID().slice(0, 8)}`,
    orgId: tenant.orgId,
    userId: tenant.userId,
    action,
    target,
    outcome,
    timestamp: new Date().toISOString(),
  };
  await kv.put(key, JSON.stringify([...existing.slice(-99), entry]));
  return entry;
}

export async function listAuditLogs(
  kv: KVNamespace,
  orgId: string,
): Promise<AuditEntry[]> {
  const key = kvKey(orgId, "audit:log");
  return ((await kv.get(key, "json")) as AuditEntry[] | null) ?? [];
}
