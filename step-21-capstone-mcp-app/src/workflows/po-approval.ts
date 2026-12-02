import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { defaultRoleChecker } from "../bulk-import";
import { kvKey, withTenantDb, type TenantEnvelope } from "../tenant";

export interface PoApprovalParams {
  poId: number;
  supplierId: number;
  totalCents: number;
  tenant: TenantEnvelope;
}

export interface PoDecisionPayload {
  approved: boolean;
  approverUserId: string;
}

export class PurchaseOrderWorkflow extends WorkflowEntrypoint<
  Env,
  PoApprovalParams
> {
  async run(
    event: WorkflowEvent<PoApprovalParams>,
    step: WorkflowStep,
  ): Promise<{ status: string; poId: number }> {
    const { poId, totalCents, tenant } = event.payload;
    const statusKey = kvKey(tenant.orgId, `po-workflow:${event.instanceId}`);

    await step.do("record-pending-po", async () => {
      await this.env.CONFIG_KV.put(
        statusKey,
        JSON.stringify({
          instanceId: event.instanceId,
          poId,
          totalCents,
          status: "input_required",
          orgId: tenant.orgId,
        }),
      );
      return true;
    });

    const decisionEvent = await step.waitForEvent<PoDecisionPayload>(
      "wait-for-po-signoff",
      {
        type: "po-decision",
        timeout: "24 hours",
      },
    );

    const role = await step.do("recheck-po-approver-role", async () =>
      defaultRoleChecker(this.env.AUTH_DB, tenant.orgId, decisionEvent.payload.approverUserId),
    );

    if (!role || !["owner", "admin"].includes(role)) {
      await step.do("record-po-revoked", async () => {
        await this.env.CONFIG_KV.put(
          statusKey,
          JSON.stringify({
            instanceId: event.instanceId,
            poId,
            status: "denied_revoked_authority",
            orgId: tenant.orgId,
          }),
        );
      });
      return { status: "denied_revoked_authority", poId };
    }

    const finalStatus = decisionEvent.payload.approved ? "approved" : "rejected";
    await step.do("finalize-po-in-neon", async () => {
      await withTenantDb(
        this.env,
        {
          orgId: tenant.orgId,
          userId: decisionEvent.payload.approverUserId,
          role,
          tier: "shared",
          config: { tier: "shared", maxOrdersPerDay: 500, currency: "USD" },
          requestId: tenant.requestId,
        },
        async (tx) => {
          await tx.query(
            `UPDATE purchase_orders SET status = $1 WHERE po_id = $2`,
            [finalStatus, poId],
          );
        },
      );
      await this.env.CONFIG_KV.put(
        statusKey,
        JSON.stringify({
          instanceId: event.instanceId,
          poId,
          status: finalStatus,
          orgId: tenant.orgId,
        }),
      );
    });

    return { status: finalStatus, poId };
  }
}
