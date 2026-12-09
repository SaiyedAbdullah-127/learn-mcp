import { describe, expect, it } from "vitest";
import { env, SELF } from "cloudflare:test";
import { handleWithRetrievalDeps } from "../src/index";
import { handleStripeWebhook } from "../src/billing";
import type { TenantContext } from "../src/tenant";

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

function makeTenant(orgId: string, role = "admin"): TenantContext {
  return {
    orgId,
    userId: `user-${orgId}`,
    role,
    tier: "shared",
    config: { tier: "shared", maxOrdersPerDay: 500, currency: "USD" },
    requestId: `req-${orgId}`,
  };
}

async function signStripePayload(rawBody: string, secret: string, timestamp: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`)),
  );
  const hex = Array.from(sigBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `t=${timestamp},v1=${hex}`;
}

async function mcpCall(
  tenant: TenantContext,
  method: string,
  params: Record<string, unknown> = {},
  stripeFetch?: typeof fetch,
) {
  const req = new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      Host: "localhost",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

  const testEnv = {
    ...env,
    CONFIRMATION_HMAC_SECRET: "vitest-confirmation-hmac-secret-32b",
    STRIPE_SECRET_KEY: "sk_test_vitest_mock",
    STRIPE_WEBHOOK_SECRET: "whsec_vitest_mock",
    STRIPE_PRO_PRICE_ID: "price_test_pro",
    STRIPE_ENTERPRISE_PRICE_ID: "price_test_ent",
  } as unknown as typeof env;

  const res = await handleWithRetrievalDeps(req, testEnv, ctx, tenant, { stripeFetch });
  expect(res.status).toBe(200);
  const text = await res.text();
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  return dataLine ? JSON.parse(dataLine.slice(6)) : JSON.parse(text);
}

describe("Step 20 Billing & Stripe Webhook", () => {
  it("creates real Stripe Checkout session without self-upgrading, then upgrades only on verified webhook", async () => {
    const alpha = makeTenant("org-alpha-billing", "admin");
    const beta = makeTenant("org-beta-billing", "admin");

    const before = await mcpCall(alpha, "tools/call", {
      name: "get_billing_status",
      arguments: {},
    });
    expect(before.result.structuredContent.plan).toBe("free");

    let capturedBody = "";
    const mockStripeFetch: typeof fetch = async (_url, init) => {
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          id: "cs_test_a1B2c3",
          url: "https://checkout.stripe.com/c/pay/cs_test_a1B2c3",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const checkout = await mcpCall(
      alpha,
      "tools/call",
      { name: "create_checkout_session", arguments: { targetPlan: "pro" } },
      mockStripeFetch,
    );
    expect(checkout.result.structuredContent.status).toBe("input_required");
    expect(checkout.result.structuredContent.sessionId).toBe("cs_test_a1B2c3");
    expect(capturedBody).toContain("metadata%5BorgId%5D=org-alpha-billing");

    // Still free until Stripe webhook arrives.
    const stillFree = await mcpCall(alpha, "tools/call", {
      name: "get_billing_status",
      arguments: {},
    });
    expect(stillFree.result.structuredContent.plan).toBe("free");

    // Forged webhook signature must be rejected with 400.
    const payload = JSON.stringify({
      id: "evt_test_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test_a1B2c3",
          customer: "cus_test_alpha",
          subscription: "sub_test_alpha",
          metadata: { orgId: "org-alpha-billing", targetPlan: "pro" },
        },
      },
    });
    const webhookEnv = {
      CONFIG_KV: env.CONFIG_KV,
      STRIPE_WEBHOOK_SECRET: "whsec_vitest_mock",
    };
    const badRes = await handleStripeWebhook(
      new Request("http://localhost/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": "t=1,v1=deadbeef" },
        body: payload,
      }),
      webhookEnv,
    );
    expect(badRes.status).toBe(400);

    // Valid Stripe webhook upgrades ONLY alpha, leaving beta on free.
    const nowSec = Math.floor(Date.now() / 1000);
    const sig = await signStripePayload(payload, "whsec_vitest_mock", nowSec);
    const okRes = await handleStripeWebhook(
      new Request("http://localhost/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": sig },
        body: payload,
      }),
      webhookEnv,
    );
    expect(okRes.status).toBe(200);

    const alphaAfter = await mcpCall(alpha, "tools/call", {
      name: "get_billing_status",
      arguments: {},
    });
    expect(alphaAfter.result.structuredContent.plan).toBe("pro");

    const betaAfter = await mcpCall(beta, "tools/call", {
      name: "get_billing_status",
      arguments: {},
    });
    expect(betaAfter.result.structuredContent.plan).toBe("free");

    // Unauthenticated SELF.fetch to /webhooks/stripe without secret fails closed.
    const unconfiguredRes = await SELF.fetch("http://localhost/webhooks/stripe", {
      method: "POST",
      body: payload,
    });
    expect([400, 500]).toContain(unconfiguredRes.status);
  });

  it("prefers server-owned checkout record over metadata and deduplicates replayed events", async () => {
    await env.CONFIG_KV.put(
      "stripe:checkout:cs_owned_record",
      JSON.stringify({
        orgId: "org-alpha-billing",
        userId: "user-alpha",
        targetPlan: "enterprise",
        createdAt: new Date().toISOString(),
      }),
    );

    const payload = JSON.stringify({
      id: "evt_replay_check_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_owned_record",
          customer: "cus_owned",
          subscription: "sub_owned",
          metadata: { orgId: "org-beta-billing", targetPlan: "pro" },
        },
      },
    });
    const webhookEnv = {
      CONFIG_KV: env.CONFIG_KV,
      STRIPE_WEBHOOK_SECRET: "whsec_vitest_mock",
    };
    const sig = await signStripePayload(payload, "whsec_vitest_mock", Math.floor(Date.now() / 1000));

    const first = await handleStripeWebhook(
      new Request("http://localhost/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": sig },
        body: payload,
      }),
      webhookEnv,
    );
    expect(first.status).toBe(200);
    const firstJson = (await first.json()) as { duplicate?: boolean };
    expect(firstJson.duplicate).toBeUndefined();

    // Verify alpha (from server checkout record) upgraded to enterprise, NOT beta (from metadata)
    const alphaPlan = (await env.CONFIG_KV.get("org:org-alpha-billing:billing:plan", "json")) as { plan?: string } | null;
    expect(alphaPlan?.plan).toBe("enterprise");

    // Replayed event with same event.id is ignored as duplicate
    const replay = await handleStripeWebhook(
      new Request("http://localhost/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": sig },
        body: payload,
      }),
      webhookEnv,
    );
    expect(replay.status).toBe(200);
    const replayJson = (await replay.json()) as { duplicate?: boolean };
    expect(replayJson.duplicate).toBe(true);
  });
});
