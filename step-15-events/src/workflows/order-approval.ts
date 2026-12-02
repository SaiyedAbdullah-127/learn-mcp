import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { defaultRoleChecker } from "../bulk-import";
import { kvKey, withTenantDb, type TenantEnvelope } from "../tenant";

export interface OrderApprovalParams {
  orderId: number;
  amountCents: number;
  tenant: TenantEnvelope;
}

export interface ApprovalDecisionPayload {
  approved: boolean;
  approverUserId: string;
  reason?: string;
}

export class OrderApprovalWorkflow extends WorkflowEntrypoint<
  Env,
  OrderApprovalParams
> {
  async run(
    event: WorkflowEvent<OrderApprovalParams>,
    step: WorkflowStep,
  ): Promise<{ status: string; orderId: number }> {
    const { orderId, amountCents, tenant } = event.payload;
    const statusKey = kvKey(tenant.orgId, `workflow:${event.instanceId}`);

    await step.do("record-pending", async () => {
      await this.env.CONFIG_KV.put(
        statusKey,
        JSON.stringify({
          instanceId: event.instanceId,
          orderId,
          amountCents,
          status: "waiting_approval",
          orgId: tenant.orgId,
        }),
      );
      return true;
    });

    const decisionEvent = await step.waitForEvent<ApprovalDecisionPayload>(
      "wait-for-manager-approval",
      {
        type: "approval-decision",
        timeout: "24 hours",
      },
    );

    const decision = decisionEvent.payload;

    // Re-check approver's current membership & admin role right before finalizing.
    const approverRole = await step.do("recheck-approver-authority", async () => {
      return defaultRoleChecker(this.env.AUTH_DB, tenant.orgId, decision.approverUserId);
    });

    if (!approverRole || !["owner", "admin"].includes(approverRole)) {
      await step.do("record-revoked", async () => {
        await this.env.CONFIG_KV.put(
          statusKey,
          JSON.stringify({
            instanceId: event.instanceId,
            orderId,
            status: "denied_revoked_authority",
            orgId: tenant.orgId,
          }),
        );
      });
      return { status: "denied_revoked_authority", orderId };
    }

    await step.sleep("audit-settle-delay", "1 second");

    const finalStatus = decision.approved ? "paid" : "cancelled";
    await step.do("finalize-order-in-neon", async () => {
      await withTenantDb(
        this.env,
        {
          orgId: tenant.orgId,
          userId: decision.approverUserId,
          role: approverRole,
          tier: "shared",
          config: { tier: "shared", maxOrdersPerDay: 500, currency: "USD" },
          requestId: tenant.requestId,
        },
        async (tx) => {
          await tx.query(
            `UPDATE orders SET status = $1 WHERE order_id = $2`,
            [finalStatus, orderId],
          );
        },
      );
      await this.env.CONFIG_KV.put(
        statusKey,
        JSON.stringify({
          instanceId: event.instanceId,
          orderId,
          status: finalStatus,
          orgId: tenant.orgId,
          approvedBy: decision.approverUserId,
        }),
      );
    });

    return { status: finalStatus, orderId };
  }
}
