import { kvKey, type TenantContext } from "./tenant";

export type BillingPlan = "free" | "pro" | "enterprise";

export interface CompanyBillingState {
  orgId: string;
  plan: BillingPlan;
  dailyLimit: number;
  usedToday: number;
  stripeCustomerId: string | null;
}

export interface StripeEnv {
  CONFIG_KV: KVNamespace;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRO_PRICE_ID?: string;
  STRIPE_ENTERPRISE_PRICE_ID?: string;
}

const PLAN_LIMITS: Record<BillingPlan, number> = {
  free: 25,
  pro: 500,
  enterprise: 100_000,
};

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function getCompanyBilling(
  kv: KVNamespace,
  orgId: string,
): Promise<CompanyBillingState> {
  const planRaw = (await kv.get(kvKey(orgId, "billing:plan"), "json")) as {
    plan?: BillingPlan;
    stripeCustomerId?: string;
  } | null;
  const plan: BillingPlan = planRaw?.plan ?? "free";
  const usedRaw = await kv.get(kvKey(orgId, `usage:${todayKey()}`));
  const usedToday = usedRaw ? Number(usedRaw) : 0;

  return {
    orgId,
    plan,
    dailyLimit: PLAN_LIMITS[plan],
    usedToday,
    stripeCustomerId: planRaw?.stripeCustomerId ?? null,
  };
}

export async function incrementUsageAndCheckQuota(
  kv: KVNamespace,
  orgId: string,
): Promise<{ allowed: boolean; billing: CompanyBillingState }> {
  const billing = await getCompanyBilling(kv, orgId);
  if (billing.usedToday >= billing.dailyLimit) {
    return { allowed: false, billing };
  }
  const next = billing.usedToday + 1;
  await kv.put(kvKey(orgId, `usage:${todayKey()}`), String(next), {
    expirationTtl: 86400 * 2,
  });
  return {
    allowed: true,
    billing: { ...billing, usedToday: next },
  };
}

export async function createStripeCheckoutSession(
  env: StripeEnv,
  tenant: TenantContext,
  targetPlan: "pro" | "enterprise",
  origin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ sessionId: string; checkoutUrl: string }> {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error("STRIPE_SECRET_KEY is not configured.");
  }
  const priceId =
    targetPlan === "enterprise"
      ? env.STRIPE_ENTERPRISE_PRICE_ID?.trim()
      : env.STRIPE_PRO_PRICE_ID?.trim();
  if (!priceId) {
    throw new Error(`Stripe Price ID is not configured for plan "${targetPlan}".`);
  }

  const form = new URLSearchParams({
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/billing/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/billing/cancel`,
    client_reference_id: tenant.orgId,
    "metadata[orgId]": tenant.orgId,
    "metadata[userId]": tenant.userId,
    "metadata[targetPlan]": targetPlan,
    "subscription_data[metadata][orgId]": tenant.orgId,
    "subscription_data[metadata][targetPlan]": targetPlan,
  });

  const res = await fetchImpl("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Stripe Checkout API failed (${res.status}): ${errText}`);
  }

  const session = (await res.json()) as { id?: string; url?: string | null };
  if (!session.id || !session.url) {
    throw new Error("Stripe Checkout response missing id or url.");
  }

  // Persist our own checkout record so the webhook identifies company and plan
  // from server-owned state rather than trusting Stripe event metadata alone.
  await env.CONFIG_KV.put(
    `stripe:checkout:${session.id}`,
    JSON.stringify({
      orgId: tenant.orgId,
      userId: tenant.userId,
      targetPlan,
      createdAt: new Date().toISOString(),
    }),
    { expirationTtl: 86400 },
  );

  return { sessionId: session.id, checkoutUrl: session.url };
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyStripeWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!signatureHeader || !webhookSecret?.trim()) return false;
  const parts = signatureHeader.split(",").map((p) => p.trim());
  const timestampStr = parts.find((p) => p.startsWith("t="))?.slice(2);
  const v1Sigs = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!timestampStr || v1Sigs.length === 0) return false;

  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp) || Math.abs(nowSec - timestamp) > 300) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(webhookSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signedPayload = `${timestampStr}.${rawBody}`;
  const sigBytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedPayload)),
  );
  const expectedHex = Array.from(sigBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return v1Sigs.some((sig) => timingSafeHexEqual(sig.toLowerCase(), expectedHex));
}

export async function handleStripeWebhook(
  request: Request,
  env: StripeEnv,
): Promise<Response> {
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    return Response.json({ error: "STRIPE_WEBHOOK_SECRET is not configured." }, { status: 500 });
  }

  const rawBody = await request.text();
  const sigHeader = request.headers.get("stripe-signature");
  const valid = await verifyStripeWebhookSignature(rawBody, sigHeader, webhookSecret);
  if (!valid) {
    return Response.json({ error: "Invalid Stripe signature." }, { status: 400 });
  }

  const event = JSON.parse(rawBody) as {
    id?: string;
    type?: string;
    data?: {
      object?: {
        id?: string;
        customer?: string;
        subscription?: string;
        client_reference_id?: string;
        payment_status?: string;
        metadata?: { orgId?: string; targetPlan?: string };
      };
    };
  };

  if (!event.id || !event.type) {
    return Response.json({ error: "Malformed Stripe event." }, { status: 400 });
  }

  const dedupKey = `stripe:event:${event.id}`;
  if (await env.CONFIG_KV.get(dedupKey)) {
    return Response.json({ received: true, duplicate: true });
  }

  const obj = event.data?.object;
  const checkoutRecord = obj?.id
    ? ((await env.CONFIG_KV.get(`stripe:checkout:${obj.id}`, "json")) as {
        orgId?: string;
        targetPlan?: string;
      } | null)
    : null;
  const orgId = checkoutRecord?.orgId ?? obj?.metadata?.orgId ?? obj?.client_reference_id;

  if (event.type === "checkout.session.completed" && orgId) {
    const resolvedPlan = checkoutRecord?.targetPlan ?? obj?.metadata?.targetPlan;
    const plan = resolvedPlan === "enterprise" ? "enterprise" : "pro";
    await env.CONFIG_KV.put(
      kvKey(orgId, "billing:plan"),
      JSON.stringify({
        plan,
        stripeCustomerId: obj?.customer ?? null,
        stripeSubscriptionId: obj?.subscription ?? null,
        stripeSessionId: obj?.id ?? null,
        updatedAt: new Date().toISOString(),
      }),
    );
  } else if (event.type === "customer.subscription.deleted" && orgId) {
    await env.CONFIG_KV.put(
      kvKey(orgId, "billing:plan"),
      JSON.stringify({
        plan: "free",
        stripeCustomerId: obj?.customer ?? null,
        updatedAt: new Date().toISOString(),
      }),
    );
  }

  await env.CONFIG_KV.put(dedupKey, "1", { expirationTtl: 86400 * 7 });
  return Response.json({ received: true });
}
