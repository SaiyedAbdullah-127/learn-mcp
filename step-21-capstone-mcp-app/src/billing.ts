import { sealRequestState, verifyRequestState } from "./security";
import { kvKey, type TenantContext } from "./tenant";

export type BillingPlan = "free" | "pro" | "enterprise";

export interface CompanyBillingState {
  orgId: string;
  plan: BillingPlan;
  dailyLimit: number;
  usedToday: number;
  stripeCustomerId: string | null;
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

export async function createStripeCheckoutElicitation(
  tenant: TenantContext,
  targetPlan: "pro" | "enterprise",
  hmacSecret: string,
): Promise<{ checkoutUrl: string; requestState: string }> {
  const requestState = await sealRequestState(
    tenant,
    "create_checkout_session",
    { targetPlan },
    hmacSecret,
  );
  // Stripe Test Mode checkout link format (sandboxed URL-mode elicitation)
  const checkoutUrl = `https://checkout.stripe.com/c/pay/cs_test_${encodeURIComponent(
    tenant.orgId,
  )}?plan=${targetPlan}&state=${encodeURIComponent(requestState)}`;
  return { checkoutUrl, requestState };
}

export async function activateCompanyPlan(
  kv: KVNamespace,
  tenant: TenantContext,
  targetPlan: "pro" | "enterprise",
  confirmationToken: string,
  hmacSecret: string,
): Promise<{ ok: true; billing: CompanyBillingState } | { ok: false; reason: string }> {
  const check = await verifyRequestState(
    confirmationToken,
    tenant,
    "create_checkout_session",
    { targetPlan },
    hmacSecret,
  );
  if (!check.ok) return check;

  await kv.put(
    kvKey(tenant.orgId, "billing:plan"),
    JSON.stringify({
      plan: targetPlan,
      stripeCustomerId: `cus_test_${tenant.orgId}`,
      updatedAt: new Date().toISOString(),
    }),
  );
  const billing = await getCompanyBilling(kv, tenant.orgId);
  return { ok: true, billing };
}
