import { AsyncLocalStorage } from "node:async_hooks";
import { McpServer } from "@modelcontextprotocol/server";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { createAuth, ensureOAuthResource, OAUTH_SCOPES } from "./auth";
import { renderConsentPage, renderSignInPage } from "./auth-pages";
export { DraftOrderDO } from "./draft-order-do";
export { OrderApprovalWorkflow } from "./workflows/order-approval";
import { doName, buildTenantEnvelope, kvKey } from "./tenant";
import { processBulkImportBatch, type BulkImportMessage } from "./bulk-import";
import { listCompanyTasks, loadTask, saveTask } from "./tasks";
import { emitCompanyEvent, pollCompanyEvents } from "./events";
import {
  appendAuditLog,
  listAuditLogs,
  resolveConfirmationSecret,
  sealRequestState,
  verifyRequestState,
} from "./security";
import {
  createStripeCheckoutSession,
  getCompanyBilling,
  handleStripeWebhook,
  incrementUsageAndCheckQuota,
  type StripeEnv,
} from "./billing";
import {
  COMPANY_PLAYBOOK_URI,
  SHARED_MONTHLY_SALES_REVIEW_MD,
  SHARED_SKILL_URI,
  getCompanyPlaybook,
  listAvailableSkills,
  renderCompanyPlaybookSkill,
  saveCompanyPlaybook,
} from "./skills";
import ordersTableHtml from "./widgets/dist/orders-table";
import salesChartHtml from "./widgets/dist/sales-chart";
import orderFormHtml from "./widgets/dist/order-form";
import salesDashboardHtml from "./widgets/dist/sales-dashboard";
import {
  ABSTAIN_THRESHOLD,
  chunkByLines,
  embedWithWorkersAi,
  formatVectorLiteral,
  type Embedder,
  type SearchHit,
} from "./retrieval";
import {
  resolveTenantContext,
  withTenantDb,
  type SqlTx,
  type TenantContext,
  type TxExecutor,
} from "./tenant";

interface RequestContext {
  env: Env;
  tenant: TenantContext;
  txExecutor?: TxExecutor;
  embedder?: Embedder;
  origin?: string;
  stripeFetch?: typeof fetch;
}

const requestStorage = new AsyncLocalStorage<RequestContext>();

function getContext(): RequestContext {
  const ctx = requestStorage.getStore();
  if (!ctx) throw new Error("Request context is missing.");
  return ctx;
}

function runTx<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T> {
  const { env, tenant, txExecutor } = getContext();
  if (txExecutor) return txExecutor(tenant, fn);
  return withTenantDb(env, tenant, fn);
}

function runEmbed(texts: string[]): Promise<number[][]> {
  const { env, embedder } = getContext();
  if (embedder) return embedder(texts);
  return embedWithWorkersAi(env.AI, texts);
}

export function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-20",
    version: "0.1.0",
  });

  server.registerTool(
    "get_billing_status",
    {
      title: "Get Company Billing & Quota",
      description:
        "Return the signed-in company's current Stripe plan (free, pro, enterprise) and daily tool usage quota.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        cacheScope: z.literal("private"),
        orgId: z.string(),
        plan: z.enum(["free", "pro", "enterprise"]),
        dailyLimit: z.number().int(),
        usedToday: z.number().int(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { cacheScope: "private" },
    },
    async () => {
      const { env, tenant } = getContext();
      const { billing } = await incrementUsageAndCheckQuota(env.CONFIG_KV, tenant.orgId);
      return {
        content: [
          {
            type: "text",
            text: `Plan: ${billing.plan} (${billing.usedToday}/${billing.dailyLimit} calls today).`,
          },
        ],
        structuredContent: {
          cacheScope: "private" as const,
          orgId: billing.orgId,
          plan: billing.plan,
          dailyLimit: billing.dailyLimit,
          usedToday: billing.usedToday,
        },
        _meta: { cacheScope: "private" },
      };
    },
  );

  server.registerTool(
    "create_checkout_session",
    {
      title: "Upgrade Company Plan (Stripe Test Mode)",
      description:
        "Admin-only: initiate a Stripe Test Mode checkout session via URL-mode elicitation. The company plan upgrades only after Stripe completes payment and delivers a verified webhook to /webhooks/stripe.",
      inputSchema: z.object({
        targetPlan: z.enum(["pro", "enterprise"]),
      }),
      outputSchema: z.object({
        status: z.literal("input_required"),
        plan: z.enum(["free", "pro", "enterprise"]),
        sessionId: z.string(),
        checkoutUrl: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ targetPlan }) => {
      const { env, tenant, origin, stripeFetch } = getContext();
      if (!["owner", "admin"].includes(tenant.role)) {
        return {
          isError: true,
          content: [{ type: "text", text: "Forbidden: only company admins can manage billing." }],
        };
      }

      const stripeEnv = env as unknown as StripeEnv;
      const missingStripe =
        !stripeEnv.STRIPE_SECRET_KEY?.trim() ||
        !(targetPlan === "enterprise"
          ? stripeEnv.STRIPE_ENTERPRISE_PRICE_ID?.trim()
          : stripeEnv.STRIPE_PRO_PRICE_ID?.trim());

      if (missingStripe) {
        const baseOrigin = origin ?? "https://learn-mcp-step-20.abdullah-fde.workers.dev";
        const setupUrl = `${baseOrigin}/billing/setup?plan=${targetPlan}`;
        const current = await getCompanyBilling(env.CONFIG_KV, tenant.orgId);
        return {
          content: [
            {
              type: "text",
              text: `Stripe Test Mode keys are not configured yet. Your company (${tenant.orgId}) remains on the Basic (${current.plan}) plan (${current.dailyLimit} calls/day). View setup status: ${setupUrl}`,
            },
          ],
          structuredContent: {
            status: "input_required" as const,
            plan: current.plan,
            sessionId: "stripe_keys_not_configured",
            checkoutUrl: setupUrl,
          },
        };
      }

      try {
        const { sessionId, checkoutUrl } = await createStripeCheckoutSession(
          env,
          tenant,
          targetPlan,
          origin ?? "https://learn-mcp-step-20.abdullah-fde.workers.dev",
          stripeFetch,
        );
        const current = await getCompanyBilling(env.CONFIG_KV, tenant.orgId);
        return {
          content: [
            {
              type: "text",
              text: `Open Stripe Test Checkout to upgrade ${tenant.orgId} to ${targetPlan}: ${checkoutUrl} (Session ${sessionId}). Your plan will upgrade automatically once Stripe's verified webhook arrives.`,
            },
          ],
          structuredContent: {
            status: "input_required" as const,
            plan: current.plan,
            sessionId,
            checkoutUrl,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Stripe Checkout failed: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  server.registerResource(
    "Stockroom Sales Dashboard",
    "ui://stockroom/sales-dashboard.html",
    {
      description: "Intent-driven composable Stockroom sales dashboard.",
      mimeType: RESOURCE_MIME_TYPE,
    },
    async () => ({
      contents: [
        {
          uri: "ui://stockroom/sales-dashboard.html",
          mimeType: RESOURCE_MIME_TYPE,
          text: salesDashboardHtml,
        },
      ],
    }),
  );

  server.registerTool(
    "get_sales_dashboard",
    {
      title: "Get Sales Dashboard",
      description:
        "Render an intent-driven composable sales dashboard (overview, orders, revenue, or alerts) for the signed-in company.",
      inputSchema: z.object({
        intent: z.enum(["overview", "orders", "revenue", "alerts"]).default("overview"),
      }),
      outputSchema: z.object({
        intent: z.enum(["overview", "orders", "revenue", "alerts"]),
        totalOrders: z.number().int(),
        totalRevenueCents: z.number().int(),
        byStatus: z.array(
          z.object({
            status: z.string(),
            order_count: z.number().int(),
            revenue_cents: z.number().int(),
          }),
        ),
        recentOrders: z.array(
          z.object({
            order_id: z.union([z.string(), z.number().int()]),
            customer_name: z.string(),
            status: z.string(),
            total_cents: z.number().int(),
          }),
        ),
        alerts: z.array(z.string()),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: "ui://stockroom/sales-dashboard.html" },
        "ui/resourceUri": "ui://stockroom/sales-dashboard.html",
      },
    },
    async ({ intent }) => {
      try {
        const statusRows = await runTx((tx) =>
          tx.query(
            `SELECT status, COUNT(*)::int AS order_count, COALESCE(SUM(total_cents), 0)::int AS revenue_cents
             FROM orders
             GROUP BY status
             ORDER BY revenue_cents DESC`,
          ),
        );
        const orderRows = await runTx((tx) =>
          tx.query(
            `SELECT o.order_id, c.name AS customer_name, o.status, o.total_cents
             FROM orders o
             JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
             ORDER BY o.order_id DESC
             LIMIT 5`,
          ),
        );
        const byStatus = statusRows.map((r) => ({
          status: String(r.status),
          order_count: Number(r.order_count),
          revenue_cents: Number(r.revenue_cents),
        }));
        const recentOrders = orderRows.map((r) => ({
          order_id: Number.isFinite(Number(r.order_id)) ? Number(r.order_id) : String(r.order_id),
          customer_name: String(r.customer_name),
          status: String(r.status),
          total_cents: Number(r.total_cents),
        }));
        const totalOrders = byStatus.reduce((s, b) => s + b.order_count, 0);
        const totalRevenueCents = byStatus.reduce((s, b) => s + b.revenue_cents, 0);
        const alerts =
          totalOrders === 0
            ? ["No orders recorded yet for this company."]
            : ["All high-value orders require admin approval."];
        return {
          content: [
            {
              type: "text",
              text: `Dashboard (${intent}): ${totalOrders} orders, $${(totalRevenueCents / 100).toFixed(2)} revenue.`,
            },
          ],
          structuredContent: {
            intent,
            totalOrders,
            totalRevenueCents,
            byStatus,
            recentOrders,
            alerts,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Dashboard failed: ${err instanceof Error ? err.message : String(err)}` }],
        };
      }
    },
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order (Confirmed)",
      description:
        "Destructive: cancel an order in Neon. First call without confirmationToken returns input_required with an HMAC-sealed requestState; second call with confirmationToken and confirm=true executes the cancellation.",
      inputSchema: z.object({
        orderId: z.number().int().positive(),
        reason: z.string().trim().min(3).max(200),
        confirmationToken: z.string().optional(),
        confirm: z.boolean().optional(),
      }),
      outputSchema: z.object({
        status: z.enum(["input_required", "cancelled"]),
        orderId: z.union([z.string(), z.number().int()]),
        requestState: z.string().optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ orderId, reason, confirmationToken, confirm }) => {
      const { env, tenant } = getContext();
      if (!["owner", "admin"].includes(tenant.role)) {
        await appendAuditLog(env.CONFIG_KV, tenant, "cancel_order", `order:${orderId}`, "denied");
        return {
          isError: true,
          content: [{ type: "text", text: "Forbidden: only admins can cancel orders." }],
        };
      }

      if (!confirmationToken || confirm !== true) {
        const hmacSecret = resolveConfirmationSecret(env as { CONFIRMATION_HMAC_SECRET?: string });
        const requestState = await sealRequestState(tenant, "cancel_order", {
          orderId,
          reason,
        }, hmacSecret);
        return {
          content: [
            {
              type: "text",
              text: `Confirmation required to cancel Order #${orderId}. Re-call with confirmationToken and confirm=true.`,
            },
          ],
          structuredContent: {
            status: "input_required" as const,
            orderId,
            requestState,
          },
        };
      }

      const hmacSecret = resolveConfirmationSecret(env as { CONFIRMATION_HMAC_SECRET?: string });
      const check = await verifyRequestState(confirmationToken, tenant, "cancel_order", {
        orderId,
        reason,
      }, hmacSecret);
      if (!check.ok) {
        await appendAuditLog(env.CONFIG_KV, tenant, "cancel_order", `order:${orderId}`, "denied");
        return {
          isError: true,
          content: [{ type: "text", text: `Confirmation rejected: ${check.reason}` }],
        };
      }

      await runTx(async (tx) => {
        await tx.query(`UPDATE orders SET status = 'cancelled' WHERE order_id = $1`, [
          orderId,
        ]);
      });
      await appendAuditLog(env.CONFIG_KV, tenant, "cancel_order", `order:${orderId}`, "allowed");

      return {
        content: [{ type: "text", text: `Order #${orderId} cancelled (${reason}).` }],
        structuredContent: {
          status: "cancelled" as const,
          orderId,
        },
      };
    },
  );

  server.registerTool(
    "get_audit_log",
    {
      title: "Get Company Audit Log",
      description: "Read the security audit log for the signed-in company.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        cacheScope: z.literal("private"),
        entries: z.array(
          z.object({
            id: z.string(),
            userId: z.string(),
            action: z.string(),
            target: z.string(),
            outcome: z.enum(["allowed", "denied"]),
            timestamp: z.string(),
          }),
        ),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { cacheScope: "private" },
    },
    async () => {
      const { env, tenant } = getContext();
      const entries = await listAuditLogs(env.CONFIG_KV, tenant.orgId);
      return {
        content: [{ type: "text", text: `${entries.length} audit entry(ies) for ${tenant.orgId}.` }],
        structuredContent: {
          cacheScope: "private" as const,
          entries: entries.map((e) => ({
            id: e.id,
            userId: e.userId,
            action: e.action,
            target: e.target,
            outcome: e.outcome,
            timestamp: e.timestamp,
          })),
        },
        _meta: { cacheScope: "private" },
      };
    },
  );

  server.registerTool(
    "publish_order_event",
    {
      title: "Publish Company Event",
      description:
        "Emit a tenant-scoped Stockroom MCP event (order.created, order.approved, order.cancelled, or inventory.low).",
      inputSchema: z.object({
        type: z.enum(["order.created", "order.approved", "order.cancelled", "inventory.low"]),
        orderId: z.number().int().positive().optional(),
        summary: z.string().trim().min(1).max(200),
      }),
      outputSchema: z.object({
        seq: z.number().int(),
        eventId: z.string(),
        type: z.string(),
        orgId: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ type, orderId, summary }) => {
      const { env, tenant } = getContext();
      const evt = await emitCompanyEvent(env.CONFIG_KV, tenant, type, {
        orderId: orderId ?? null,
        summary,
      });
      return {
        content: [{ type: "text", text: `Emitted ${evt.type} (#${evt.seq}) for ${tenant.orgId}.` }],
        structuredContent: {
          seq: evt.seq,
          eventId: evt.eventId,
          type: evt.type,
          orgId: tenant.orgId,
        },
      };
    },
  );

  server.registerTool(
    "poll_events",
    {
      title: "Poll Company Events",
      description:
        "Read recent tenant-scoped MCP events after sinceSeq for the signed-in company.",
      inputSchema: z.object({
        sinceSeq: z.number().int().min(0).default(0),
        types: z
          .array(z.enum(["order.created", "order.approved", "order.cancelled", "inventory.low"]))
          .optional(),
      }),
      outputSchema: z.object({
        cacheScope: z.literal("private"),
        events: z.array(
          z.object({
            seq: z.number().int(),
            eventId: z.string(),
            type: z.string(),
            timestamp: z.string(),
          }),
        ),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { cacheScope: "private" },
    },
    async ({ sinceSeq, types }) => {
      const { env, tenant } = getContext();
      const events = await pollCompanyEvents(env.CONFIG_KV, tenant.orgId, sinceSeq, types);
      return {
        content: [
          {
            type: "text",
            text: `Returned ${events.length} event(s) for ${tenant.orgId} since seq ${sinceSeq}.`,
          },
        ],
        structuredContent: {
          cacheScope: "private" as const,
          events: events.map((e) => ({
            seq: e.seq,
            eventId: e.eventId,
            type: e.type,
            timestamp: e.timestamp,
          })),
        },
        _meta: { cacheScope: "private" },
      };
    },
  );

  server.registerTool(
    "create_order_approval_task",
    {
      title: "Create Order Approval Task",
      description:
        "Start a long-running MCP Task backed by OrderApprovalWorkflow for high-value order sign-off.",
      inputSchema: z.object({
        orderId: z.number().int().positive(),
        amountCents: z.number().int().positive(),
      }),
      outputSchema: z.object({
        taskId: z.string(),
        workflowId: z.string(),
        status: z.enum(["working", "input_required", "completed", "failed", "cancelled"]),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ orderId, amountCents }) => {
      const { env, tenant } = getContext();
      const instance = await env.ORDER_APPROVAL_WORKFLOW.create({
        params: {
          orderId,
          amountCents,
          tenant: buildTenantEnvelope(tenant),
        },
      });
      const taskId = `task-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      await saveTask(env.CONFIG_KV, {
        taskId,
        workflowId: instance.id,
        orgId: tenant.orgId,
        userId: tenant.userId,
        title: `Approve Order #${orderId}`,
        status: "input_required",
        statusMessage: "Waiting for manager approval decision.",
        createdAt: now,
        updatedAt: now,
      });
      return {
        content: [
          {
            type: "text",
            text: `Created MCP Task ${taskId} (Workflow ${instance.id}), status: input_required.`,
          },
        ],
        structuredContent: {
          taskId,
          workflowId: instance.id,
          status: "input_required" as const,
        },
      };
    },
  );

  server.registerTool(
    "get_task",
    {
      title: "Get MCP Task Status",
      description: "Fetch the status of an MCP Task belonging to the signed-in company.",
      inputSchema: z.object({
        taskId: z.string().trim().min(4).max(64),
      }),
      outputSchema: z.object({
        taskId: z.string(),
        workflowId: z.string(),
        status: z.string(),
        title: z.string(),
        statusMessage: z.string().optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { cacheScope: "private" },
    },
    async ({ taskId }) => {
      const { env, tenant } = getContext();
      const task = await loadTask(env.CONFIG_KV, tenant.orgId, taskId);
      if (!task) {
        return {
          isError: true,
          content: [{ type: "text", text: `Task ${taskId} not found for ${tenant.orgId}.` }],
        };
      }
      return {
        content: [{ type: "text", text: `Task ${task.taskId}: ${task.status}` }],
        structuredContent: {
          taskId: task.taskId,
          workflowId: task.workflowId,
          status: task.status,
          title: task.title,
          statusMessage: task.statusMessage,
        },
        _meta: { cacheScope: "private" },
      };
    },
  );

  server.registerTool(
    "list_tasks",
    {
      title: "List Company MCP Tasks",
      description: "List recent MCP Tasks for the signed-in company.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        cacheScope: z.literal("private"),
        tasks: z.array(
          z.object({
            taskId: z.string(),
            workflowId: z.string(),
            title: z.string(),
            status: z.string(),
          }),
        ),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { cacheScope: "private" },
    },
    async () => {
      const { env, tenant } = getContext();
      const tasks = await listCompanyTasks(env.CONFIG_KV, tenant);
      return {
        content: [{ type: "text", text: `Found ${tasks.length} task(s) for ${tenant.orgId}.` }],
        structuredContent: {
          cacheScope: "private" as const,
          tasks: tasks.map((t) => ({
            taskId: t.taskId,
            workflowId: t.workflowId,
            title: t.title,
            status: t.status,
          })),
        },
        _meta: { cacheScope: "private" },
      };
    },
  );

  server.registerTool(
    "cancel_task",
    {
      title: "Cancel MCP Task",
      description: "Cancel an active MCP Task for the signed-in company.",
      inputSchema: z.object({
        taskId: z.string().trim().min(4).max(64),
      }),
      outputSchema: z.object({
        taskId: z.string(),
        status: z.literal("cancelled"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ taskId }) => {
      const { env, tenant } = getContext();
      const task = await loadTask(env.CONFIG_KV, tenant.orgId, taskId);
      if (!task) {
        return {
          isError: true,
          content: [{ type: "text", text: `Task ${taskId} not found for ${tenant.orgId}.` }],
        };
      }
      task.status = "cancelled";
      task.statusMessage = `Cancelled by ${tenant.userId}`;
      task.updatedAt = new Date().toISOString();
      await saveTask(env.CONFIG_KV, task);
      return {
        content: [{ type: "text", text: `Cancelled task ${taskId}.` }],
        structuredContent: { taskId, status: "cancelled" as const },
      };
    },
  );

  server.registerTool(
    "start_order_approval",
    {
      title: "Start Order Approval Workflow",
      description:
        "Launch a durable Cloudflare Workflow for a high-value order that waits for manager approval.",
      inputSchema: z.object({
        orderId: z.number().int().positive(),
        amountCents: z.number().int().positive(),
      }),
      outputSchema: z.object({
        workflowId: z.string(),
        status: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ orderId, amountCents }) => {
      const { env, tenant } = getContext();
      const instance = await env.ORDER_APPROVAL_WORKFLOW.create({
        params: {
          orderId,
          amountCents,
          tenant: buildTenantEnvelope(tenant),
        },
      });
      await env.CONFIG_KV.put(
        kvKey(tenant.orgId, `workflow:${instance.id}`),
        JSON.stringify({
          instanceId: instance.id,
          orderId,
          amountCents,
          status: "waiting_approval",
          orgId: tenant.orgId,
        }),
      );
      return {
        content: [
          {
            type: "text",
            text: `Started OrderApprovalWorkflow ${instance.id} for Order #${orderId}.`,
          },
        ],
        structuredContent: {
          workflowId: instance.id,
          status: "waiting_approval",
        },
      };
    },
  );

  server.registerTool(
    "get_approval_status",
    {
      title: "Get Order Approval Workflow Status",
      description: "Check the current status of a durable order approval workflow.",
      inputSchema: z.object({
        workflowId: z.string().trim().min(1).max(128),
      }),
      outputSchema: z.object({
        workflowId: z.string(),
        status: z.string(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ workflowId }) => {
      const { env, tenant } = getContext();
      const cached = await env.CONFIG_KV.get(
        kvKey(tenant.orgId, `workflow:${workflowId}`),
        "json",
      );
      if (!cached || typeof cached !== "object") {
        return {
          isError: true,
          content: [{ type: "text", text: `Workflow ${workflowId} not found for ${tenant.orgId}.` }],
        };
      }
      const record = cached as { status: string };
      return {
        content: [{ type: "text", text: `Workflow ${workflowId}: ${record.status}` }],
        structuredContent: { workflowId, status: record.status },
      };
    },
  );

  server.registerTool(
    "send_approval_decision",
    {
      title: "Approve or Reject Order Workflow",
      description: "Admin-only: deliver an approval decision event to a waiting OrderApprovalWorkflow.",
      inputSchema: z.object({
        workflowId: z.string().trim().min(1).max(128),
        approved: z.boolean(),
        reason: z.string().trim().max(200).optional(),
      }),
      outputSchema: z.object({
        workflowId: z.string(),
        delivered: z.boolean(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ workflowId, approved, reason }) => {
      const { env, tenant } = getContext();
      if (!["owner", "admin"].includes(tenant.role)) {
        return {
          isError: true,
          content: [{ type: "text", text: "Forbidden: only admins can approve orders." }],
        };
      }
      const cached = await env.CONFIG_KV.get(kvKey(tenant.orgId, `workflow:${workflowId}`));
      if (!cached) {
        return {
          isError: true,
          content: [{ type: "text", text: `Workflow ${workflowId} not found for ${tenant.orgId}.` }],
        };
      }
      const instance = await env.ORDER_APPROVAL_WORKFLOW.get(workflowId);
      await instance.sendEvent({
        type: "approval-decision",
        payload: {
          approved,
          approverUserId: tenant.userId,
          reason,
        },
      });
      return {
        content: [
          {
            type: "text",
            text: `Sent ${approved ? "approval" : "rejection"} to workflow ${workflowId}.`,
          },
        ],
        structuredContent: { workflowId, delivered: true },
      };
    },
  );

  server.registerTool(
    "bulk_import_orders",
    {
      title: "Bulk Import Orders (Queued)",
      description:
        "Admin-only: enqueue a batch of CSV order rows to Cloudflare Queues with a tenant envelope and idempotency key.",
      inputSchema: z.object({
        idempotencyKey: z.string().trim().min(4).max(80),
        rows: z
          .array(
            z.object({
              customerId: z.number().int().positive(),
              sku: z.string().trim().min(1).max(32),
              quantity: z.number().int().min(1).max(1000),
            }),
          )
          .min(1)
          .max(100),
      }),
      outputSchema: z.object({
        importId: z.string(),
        status: z.literal("queued"),
        queuedRows: z.number().int(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ idempotencyKey, rows }) => {
      const { env, tenant } = getContext();
      if (!["owner", "admin"].includes(tenant.role)) {
        return {
          isError: true,
          content: [{ type: "text", text: "Forbidden: admin role required for bulk imports." }],
        };
      }
      const importId = `imp-${crypto.randomUUID().slice(0, 8)}`;
      const message: BulkImportMessage = {
        importId,
        idempotencyKey,
        tenant: buildTenantEnvelope(tenant),
        rows,
      };
      await env.CONFIG_KV.put(
        kvKey(tenant.orgId, `import:${importId}`),
        JSON.stringify({
          importId,
          orgId: tenant.orgId,
          status: "queued",
          processedRows: 0,
          updatedAt: new Date().toISOString(),
        }),
      );
      const q = (env as unknown as { BULK_IMPORT_QUEUE?: Queue<unknown> }).BULK_IMPORT_QUEUE;
      if (q) {
        await q.send(message);
      } else {
        await processBulkImportBatch([{ body: message, ack() {}, retry() {} }], env, { txExecutor: getContext().txExecutor });
      }
      return {
        content: [
          { type: "text", text: `Queued bulk import ${importId} (${rows.length} rows).` },
        ],
        structuredContent: {
          importId,
          status: "queued" as const,
          queuedRows: rows.length,
        },
      };
    },
  );

  server.registerTool(
    "get_import_status",
    {
      title: "Get Bulk Import Status",
      description: "Check the status of a queued bulk import job for the signed-in company.",
      inputSchema: z.object({
        importId: z.string().trim().min(4).max(64),
      }),
      outputSchema: z.object({
        importId: z.string(),
        status: z.string(),
        processedRows: z.number().int(),
        reason: z.string().optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ importId }) => {
      const { env, tenant } = getContext();
      const raw = await env.CONFIG_KV.get(kvKey(tenant.orgId, `import:${importId}`), "json");
      if (!raw || typeof raw !== "object") {
        return {
          isError: true,
          content: [{ type: "text", text: `Import job ${importId} not found for ${tenant.orgId}.` }],
        };
      }
      const job = raw as {
        importId: string;
        status: string;
        processedRows: number;
        reason?: string;
      };
      return {
        content: [{ type: "text", text: `Import ${job.importId}: ${job.status} (${job.processedRows} rows).` }],
        structuredContent: job,
      };
    },
  );

  function getDraftStub() {
    const { env, tenant } = getContext();
    const id = env.DRAFT_ORDER_DO.idFromName(doName(tenant.orgId, tenant.userId));
    return env.DRAFT_ORDER_DO.get(id);
  }

  server.registerTool(
    "save_draft_order",
    {
      title: "Save Draft Order",
      description:
        "Save or update the caller's strongly consistent draft order in a per-user SQLite Durable Object.",
      inputSchema: z.object({
        customerId: z.number().int().positive(),
        items: z
          .array(
            z.object({
              sku: z.string().trim().min(1).max(32),
              quantity: z.number().int().min(1).max(1000),
            }),
          )
          .min(1)
          .max(20),
      }),
      outputSchema: z.object({
        customerId: z.number().int().nullable(),
        items: z.array(z.object({ sku: z.string(), quantity: z.number().int() })),
        updatedAt: z.string(),
        remainingQuota: z.number().int(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ customerId, items }) => {
      try {
        const stub = getDraftStub();
        const result = await stub.saveDraft(customerId, items);
        return {
          content: [
            {
              type: "text",
              text: `Saved draft with ${items.length} line(s). Remaining minute quota: ${result.remainingQuota}.`,
            },
          ],
          structuredContent: {
            ...result.draft,
            remainingQuota: result.remainingQuota,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        };
      }
    },
  );

  server.registerTool(
    "get_draft_order",
    {
      title: "Get Draft Order",
      description: "Read the caller's current draft order from their Durable Object.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        customerId: z.number().int().nullable(),
        items: z.array(z.object({ sku: z.string(), quantity: z.number().int() })),
        updatedAt: z.string(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const stub = getDraftStub();
      const draft = await stub.getDraft();
      return {
        content: [
          {
            type: "text",
            text: draft.items.length
              ? `Draft has ${draft.items.length} line(s) for customer ${draft.customerId}.`
              : "No active draft order.",
          },
        ],
        structuredContent: draft,
      };
    },
  );

  server.registerTool(
    "submit_draft_order",
    {
      title: "Submit Draft Order",
      description:
        "Persist the caller's draft order into Neon Postgres inside a tenant-scoped transaction and clear the Durable Object draft.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        orderId: z.union([z.string(), z.number().int()]),
        totalCents: z.number().int(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      const { tenant } = getContext();
      const stub = getDraftStub();
      const draft = await stub.getDraft();
      if (!draft.customerId || draft.items.length === 0) {
        return {
          isError: true,
          content: [{ type: "text", text: "Cannot submit an empty draft order." }],
        };
      }

      try {
        const created = await runTx(async (tx) => {
          const custRows = await tx.query(
            `SELECT customer_id FROM customers WHERE org_id = $1 AND (customer_id = $2 OR customer_id = $3) LIMIT 1`,
            [tenant.orgId, String(draft.customerId), `cust-${draft.customerId}`],
          );
          const resolvedCustomerId = String(custRows[0]?.customer_id ?? `cust-${draft.customerId}`);
          const generatedOrderId = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
          const orderRows = await tx.query(
            `INSERT INTO orders (org_id, order_id, customer_id, order_date, status, total_cents)
             VALUES ($1, $2, $3, CURRENT_DATE, 'pending', 0)
             RETURNING order_id`,
            [tenant.orgId, generatedOrderId, resolvedCustomerId],
          );
          const rawOrderId = orderRows[0]?.order_id ?? generatedOrderId;
          const orderId = Number.isFinite(Number(rawOrderId)) ? Number(rawOrderId) : String(rawOrderId);
          let totalCents = 0;
          let lineNum = 1;
          for (const item of draft.items) {
            const prodRows = await tx.query(
              `SELECT product_id, catalog_price_cents AS unit_price_cents FROM products WHERE org_id = $1 AND sku = $2 LIMIT 1`,
              [tenant.orgId, item.sku],
            );
            const prod = prodRows[0];
            if (!prod) throw new Error(`Unknown SKU: ${item.sku}`);
            const unitPrice = Number(prod.unit_price_cents);
            totalCents += unitPrice * item.quantity;
            await tx.query(
              `INSERT INTO order_items (org_id, order_id, line_number, product_id, quantity, unit_price_cents)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [tenant.orgId, orderId, lineNum++, String(prod.product_id), item.quantity, unitPrice],
            );
          }
          await tx.query(`UPDATE orders SET total_cents = $1 WHERE org_id = $2 AND order_id = $3`, [
            totalCents,
            tenant.orgId,
            orderId,
          ]);
          return { orderId, totalCents };
        });

        await stub.clearDraft();
        return {
          content: [
            {
              type: "text",
              text: `Submitted draft as Order #${created.orderId} ($${(created.totalCents / 100).toFixed(2)}).`,
            },
          ],
          structuredContent: created,
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Submit failed: ${err instanceof Error ? err.message : String(err)}` }],
        };
      }
    },
  );

  server.registerResource(
    "Skill: monthly-sales-review",
    SHARED_SKILL_URI,
    {
      description: "Shared Stockroom playbook for preparing a monthly sales review.",
      mimeType: "text/markdown",
      _meta: { cacheScope: "public" },
    },
    async () => ({
      contents: [
        {
          uri: SHARED_SKILL_URI,
          mimeType: "text/markdown",
          text: SHARED_MONTHLY_SALES_REVIEW_MD,
          _meta: { cacheScope: "public" },
        },
      ],
    }),
  );

  server.registerResource(
    "Skill: company-playbook",
    COMPANY_PLAYBOOK_URI,
    {
      description: "Company-specific sales targets, payment terms, and sign-off rules.",
      mimeType: "text/markdown",
      _meta: { cacheScope: "private" },
    },
    async () => {
      const { env, tenant } = getContext();
      const playbook = await getCompanyPlaybook(env.CONFIG_KV, tenant.orgId);
      return {
        contents: [
          {
            uri: COMPANY_PLAYBOOK_URI,
            mimeType: "text/markdown",
            text: renderCompanyPlaybookSkill(tenant.orgId, playbook),
            _meta: { cacheScope: "private" },
          },
        ],
      };
    },
  );

  server.registerTool(
    "list_skills",
    {
      title: "List Available Skills",
      description:
        "List the shared and company-private skills available to the signed-in caller.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        cacheScope: z.literal("private"),
        skills: z.array(
          z.object({
            name: z.string(),
            uri: z.string(),
            description: z.string(),
            cacheScope: z.enum(["public", "private"]),
            version: z.string(),
          }),
        ),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { cacheScope: "private" },
    },
    async () => {
      const { tenant } = getContext();
      const skills = listAvailableSkills(tenant);
      return {
        content: [
          {
            type: "text",
            text: skills.map((s) => `${s.name} (${s.cacheScope}): ${s.uri}`).join("\n"),
          },
        ],
        structuredContent: { cacheScope: "private" as const, skills },
        _meta: { cacheScope: "private" },
      };
    },
  );

  server.registerTool(
    "update_company_playbook",
    {
      title: "Update Company Playbook",
      description:
        "Admin-only: update the signed-in company's monthly sales target, payment terms, and sign-off rule for its private company-playbook skill.",
      inputSchema: z.object({
        monthlyTargetCents: z.number().int().min(1000).max(1_000_000_000),
        paymentTerms: z.string().trim().min(2).max(120),
        signOffRule: z.string().trim().min(2).max(200),
      }),
      outputSchema: z.object({
        orgId: z.string(),
        cacheScope: z.literal("private"),
        monthlyTargetCents: z.number().int(),
        paymentTerms: z.string(),
        signOffRule: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { cacheScope: "private" },
    },
    async ({ monthlyTargetCents, paymentTerms, signOffRule }) => {
      const { env, tenant } = getContext();
      if (tenant.role !== "admin") {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Forbidden: only a company admin can update the company playbook.",
            },
          ],
        };
      }
      const saved = await saveCompanyPlaybook(env.CONFIG_KV, tenant, {
        monthlyTargetCents,
        paymentTerms,
        signOffRule,
      });
      return {
        content: [
          {
            type: "text",
            text: `Updated company-playbook for ${tenant.orgId}.`,
          },
        ],
        structuredContent: {
          orgId: tenant.orgId,
          cacheScope: "private" as const,
          monthlyTargetCents: saved.monthlyTargetCents,
          paymentTerms: saved.paymentTerms,
          signOffRule: saved.signOffRule,
        },
        _meta: { cacheScope: "private" },
      };
    },
  );

  const widgets = [
    {
      name: "Stockroom Orders Table",
      uri: "ui://stockroom/orders-table.html",
      description: "Interactive table of company orders with status filter.",
      html: ordersTableHtml,
    },
    {
      name: "Stockroom Sales Chart",
      uri: "ui://stockroom/sales-chart.html",
      description: "Revenue-by-status summary cards and bar chart.",
      html: salesChartHtml,
    },
    {
      name: "Stockroom Order Form",
      uri: "ui://stockroom/order-form.html",
      description: "Interactive form to place a new Stockroom order.",
      html: orderFormHtml,
    },
  ];

  for (const w of widgets) {
    server.registerResource(
      w.name,
      w.uri,
      {
        description: w.description,
        mimeType: RESOURCE_MIME_TYPE,
      },
      async () => ({
        contents: [
          {
            uri: w.uri,
            mimeType: RESOURCE_MIME_TYPE,
            text: w.html,
          },
        ],
      }),
    );
  }

  server.registerTool(
    "list_orders",
    {
      title: "List Company Orders",
      description:
        "List recent orders for the signed-in company with cursor pagination and optional status filter. Renders the interactive Stockroom Orders Table UI.",
      inputSchema: z.object({
        status: z.enum(["pending", "paid", "fulfilled", "cancelled"]).optional(),
        cursor: z.union([z.string().min(1), z.number().int().positive()]).optional(),
        limit: z.number().int().min(1).max(50).default(10),
      }),
      outputSchema: z.object({
        items: z.array(
          z.object({
            order_id: z.union([z.string(), z.number().int()]),
            customer_name: z.string(),
            status: z.string(),
            total_cents: z.number().int(),
            created_at: z.string(),
          }),
        ),
        nextCursor: z.union([z.string(), z.number().int()]).nullable(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: "ui://stockroom/orders-table.html" },
        "ui/resourceUri": "ui://stockroom/orders-table.html",
      },
    },
    async ({ status, cursor, limit }) => {
      try {
        const rows = await runTx((tx) =>
          tx.query(
            `SELECT o.order_id, c.name AS customer_name, o.status, o.total_cents, o.created_at::text
             FROM orders o
             JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
             WHERE ($1::text IS NULL OR o.status = $1)
               AND ($2::text IS NULL OR o.order_id::text < $2::text)
             ORDER BY o.order_id DESC
             LIMIT $3`,
            [status ?? null, cursor != null ? String(cursor) : null, limit + 1],
          ),
        );
        const hasMore = rows.length > limit;
        const items = (hasMore ? rows.slice(0, limit) : rows).map((r) => ({
          order_id: Number.isFinite(Number(r.order_id)) ? Number(r.order_id) : String(r.order_id),
          customer_name: String(r.customer_name),
          status: String(r.status),
          total_cents: Number(r.total_cents),
          created_at: String(r.created_at),
        }));
        const nextCursor = hasMore ? items[items.length - 1].order_id : null;
        return {
          content: [{ type: "text", text: `Returned ${items.length} order(s).` }],
          structuredContent: { items, nextCursor },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Failed to list orders: ${err instanceof Error ? err.message : String(err)}` }],
        };
      }
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      title: "Get Sales Summary",
      description:
        "Return total orders, total revenue, and breakdown by order status for the signed-in company. Renders the Stockroom Sales Chart UI.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        totalOrders: z.number().int(),
        totalRevenueCents: z.number().int(),
        byStatus: z.array(
          z.object({
            status: z.string(),
            order_count: z.number().int(),
            revenue_cents: z.number().int(),
          }),
        ),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: "ui://stockroom/sales-chart.html" },
        "ui/resourceUri": "ui://stockroom/sales-chart.html",
      },
    },
    async () => {
      try {
        const rows = await runTx((tx) =>
          tx.query(
            `SELECT status, COUNT(*)::int AS order_count, COALESCE(SUM(total_cents), 0)::int AS revenue_cents
             FROM orders
             GROUP BY status
             ORDER BY revenue_cents DESC`,
          ),
        );
        const byStatus = rows.map((r) => ({
          status: String(r.status),
          order_count: Number(r.order_count),
          revenue_cents: Number(r.revenue_cents),
        }));
        const totalOrders = byStatus.reduce((sum, b) => sum + b.order_count, 0);
        const totalRevenueCents = byStatus.reduce((sum, b) => sum + b.revenue_cents, 0);
        return {
          content: [
            {
              type: "text",
              text: `${totalOrders} total orders, $${(totalRevenueCents / 100).toFixed(2)} revenue.`,
            },
          ],
          structuredContent: { totalOrders, totalRevenueCents, byStatus },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Failed to summarize sales: ${err instanceof Error ? err.message : String(err)}` }],
        };
      }
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create Sales Order",
      description:
        "Create a new order for a customer in the signed-in company inside a single transaction. Renders the Stockroom Order Form UI.",
      inputSchema: z.object({
        customerId: z.number().int().positive(),
        items: z
          .array(
            z.object({
              sku: z.string().trim().min(1).max(32),
              quantity: z.number().int().min(1).max(1000),
            }),
          )
          .min(1)
          .max(20),
      }),
      outputSchema: z.object({
        orderId: z.union([z.string(), z.number().int()]),
        totalCents: z.number().int(),
        status: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: "ui://stockroom/order-form.html" },
        "ui/resourceUri": "ui://stockroom/order-form.html",
      },
    },
    async ({ customerId, items }) => {
      const { tenant } = getContext();
      try {
        const created = await runTx(async (tx) => {
          const custRows = await tx.query(
            `SELECT customer_id FROM customers WHERE org_id = $1 AND (customer_id = $2 OR customer_id = $3) LIMIT 1`,
            [tenant.orgId, String(customerId), `cust-${customerId}`],
          );
          const resolvedCustomerId = String(custRows[0]?.customer_id ?? `cust-${customerId}`);
          const generatedOrderId = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
          const orderRows = await tx.query(
            `INSERT INTO orders (org_id, order_id, customer_id, order_date, status, total_cents)
             VALUES ($1, $2, $3, CURRENT_DATE, 'pending', 0)
             RETURNING order_id`,
            [tenant.orgId, generatedOrderId, resolvedCustomerId],
          );
          const rawOrderId = orderRows[0]?.order_id ?? generatedOrderId;
          const orderId = Number.isFinite(Number(rawOrderId)) ? Number(rawOrderId) : String(rawOrderId);
          let totalCents = 0;
          let lineNum = 1;
          for (const item of items) {
            const prodRows = await tx.query(
              `SELECT product_id, catalog_price_cents AS unit_price_cents FROM products WHERE org_id = $1 AND sku = $2 LIMIT 1`,
              [tenant.orgId, item.sku],
            );
            const prod = prodRows[0];
            if (!prod) throw new Error(`Unknown SKU: ${item.sku}`);
            const unitPrice = Number(prod.unit_price_cents);
            totalCents += unitPrice * item.quantity;
            await tx.query(
              `INSERT INTO order_items (org_id, order_id, line_number, product_id, quantity, unit_price_cents)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [tenant.orgId, orderId, lineNum++, String(prod.product_id), item.quantity, unitPrice],
            );
          }
          await tx.query(`UPDATE orders SET total_cents = $1 WHERE org_id = $2 AND order_id = $3`, [
            totalCents,
            tenant.orgId,
            orderId,
          ]);
          return { orderId, totalCents, status: "pending" };
        });
        return {
          content: [
            {
              type: "text",
              text: `Order #${created.orderId} created ($${(created.totalCents / 100).toFixed(2)}).`,
            },
          ],
          structuredContent: created,
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Failed to create order: ${err instanceof Error ? err.message : String(err)}` }],
        };
      }
    },
  );

  server.registerTool(
    "index_document",
    {
      title: "Index Company Knowledge Document",
      description:
        "Chunk a company policy, catalog, or sales SOP by line numbers, generate bge-m3 embeddings on Workers AI, and store them in Neon pgvector under the caller's company.",
      inputSchema: z.object({
        docId: z.string().trim().min(1).max(64),
        title: z.string().trim().min(1).max(160),
        content: z.string().trim().min(1).max(50000),
      }),
      outputSchema: z.object({
        docId: z.string(),
        chunksIndexed: z.number().int(),
        orgId: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ docId, title, content }) => {
      const { tenant } = getContext();
      const chunks = chunkByLines(content);
      if (chunks.length === 0) {
        return {
          isError: true,
          content: [{ type: "text", text: "Document content produced no indexable chunks." }],
        };
      }

      try {
        const embeddings = await runEmbed(chunks.map((c) => c.content));

        await runTx(async (tx) => {
          await tx.query("DELETE FROM document_passages WHERE doc_id = $1", [
            docId,
          ]);
          for (let i = 0; i < chunks.length; i++) {
            const c = chunks[i];
            const vecLiteral = formatVectorLiteral(embeddings[i]);
            await tx.query(
              `INSERT INTO document_passages
                 (org_id, doc_id, chunk_index, title, line_start, line_end, content, embedding)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector)`,
              [
                tenant.orgId,
                docId,
                c.chunkIndex,
                title,
                c.lineStart,
                c.lineEnd,
                c.content,
                vecLiteral,
              ],
            );
          }
        });

        return {
          content: [
            {
              type: "text",
              text: `Indexed "${title}" (${docId}) into ${chunks.length} passage(s) for ${tenant.orgId}.`,
            },
          ],
          structuredContent: {
            docId,
            chunksIndexed: chunks.length,
            orgId: tenant.orgId,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Failed to index document: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "search_knowledge_base",
    {
      title: "Search Knowledge Base by Meaning",
      description:
        "Search the signed-in company's documents by meaning using pgvector + bge-m3. Returns passages with document and line citations, or abstains if no passage meets the confidence threshold.",
      inputSchema: z.object({
        query: z.string().trim().min(2).max(500),
        topK: z.number().int().min(1).max(10).default(3),
      }),
      outputSchema: z.object({
        abstained: z.boolean(),
        reason: z.string().optional(),
        hits: z.array(
          z.object({
            docId: z.string(),
            title: z.string(),
            lineStart: z.number().int(),
            lineEnd: z.number().int(),
            content: z.string(),
            score: z.number(),
            citation: z.string(),
          }),
        ),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ query, topK }) => {
      try {
        const [queryEmbedding] = await runEmbed([query]);
        const vecLiteral = formatVectorLiteral(queryEmbedding);

        const rows = await runTx(async (tx) =>
          tx.query(
            `SELECT doc_id, title, line_start, line_end, content,
                    (1 - (embedding <=> $1::vector))::float AS score
             FROM document_passages
             ORDER BY embedding <=> $1::vector ASC
             LIMIT $2`,
            [vecLiteral, topK],
          ),
        );

        const hits: SearchHit[] = rows
          .map((r) => ({
            docId: String(r.doc_id),
            title: String(r.title),
            lineStart: Number(r.line_start),
            lineEnd: Number(r.line_end),
            content: String(r.content),
            score: Number(r.score),
            citation: `[${String(r.doc_id)}:L${Number(r.line_start)}-L${Number(r.line_end)}]`,
          }))
          .filter((h) => h.score >= ABSTAIN_THRESHOLD);

        if (hits.length === 0) {
          const reason = `No passage met the minimum similarity threshold (${ABSTAIN_THRESHOLD}). Abstaining rather than guessing.`;
          return {
            content: [{ type: "text", text: reason }],
            structuredContent: { abstained: true, reason, hits: [] },
          };
        }

        const summary = hits
          .map((h) => `${h.citation} (${h.score.toFixed(2)}): ${h.content}`)
          .join("\n\n");

        return {
          content: [{ type: "text", text: summary }],
          structuredContent: { abstained: false, hits },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Knowledge base search failed: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  return server;
}

const mcpHandler = createMcpHandler(() => createServer(), {
  route: "/mcp",
});

export function handleWithRetrievalDeps(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  tenant: TenantContext,
  deps?: { txExecutor?: TxExecutor; embedder?: Embedder; stripeFetch?: typeof fetch },
): Promise<Response> {
  const origin = new URL(request.url).origin;
  return requestStorage.run(
    {
      env,
      tenant,
      txExecutor: deps?.txExecutor,
      embedder: deps?.embedder,
      origin,
      stripeFetch: deps?.stripeFetch,
    },
    () => mcpHandler(request, env, ctx),
  );
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const origin = url.origin;

    if (url.pathname === "/webhooks/stripe" && request.method === "POST") {
      return handleStripeWebhook(request, env);
    }

    if (url.pathname === "/billing/setup") {
      const plan = url.searchParams.get("plan") === "enterprise" ? "Enterprise" : "Pro";
      return new Response(
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Stockroom Billing Setup</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b1020; color: #e2e8f0; font-family: system-ui, -apple-system, sans-serif; }
    .card { max-width: 460px; padding: 28px; border-radius: 16px; background: #131b31; border: 1px solid #263354; box-shadow: 0 20px 50px rgba(0,0,0,.45); text-align: center; }
    .spinner { width: 40px; height: 40px; margin: 0 auto 18px; border: 3px solid #263354; border-top-color: #60a5fa; border-radius: 50%; animation: spin 0.9s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    h1 { font-size: 1.2rem; margin: 0 0 10px; color: #f8fafc; }
    p { font-size: 0.94rem; line-height: 1.5; color: #94a3b8; margin: 0 0 14px; }
    code { display: block; text-align: left; background: #0b1020; border: 1px solid #263354; padding: 10px 12px; border-radius: 8px; font-size: 0.8rem; color: #93c5fd; }
  </style>
</head>
<body>
  <div class="card">
    <div class="spinner" aria-hidden="true"></div>
    <h1>Stripe Keys Not Configured Yet</h1>
    <p>Upgrading to <strong>${plan}</strong> is currently paused because Stripe Test Mode secrets have not been added to this Worker yet. You remain on the <strong>Basic (Free)</strong> plan.</p>
    <code>wrangler secret put STRIPE_SECRET_KEY<br/>wrangler secret put STRIPE_WEBHOOK_SECRET<br/>wrangler secret put STRIPE_PRO_PRICE_ID<br/>wrangler secret put STRIPE_ENTERPRISE_PRICE_ID</code>
  </div>
</body>
</html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    if (url.pathname === "/billing/success") {
      return new Response(
        "<html><body><h1>Payment Received</h1><p>Your Stockroom plan will update as soon as Stripe confirms the webhook. Return to Claude or ChatGPT and run get_billing_status.</p></body></html>",
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    if (url.pathname === "/billing/cancel") {
      return new Response(
        "<html><body><h1>Checkout Cancelled</h1><p>No charge was made. Return to Claude or ChatGPT whenever you are ready.</p></body></html>",
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }

    if (
      url.pathname === "/.well-known/oauth-protected-resource" ||
      url.pathname === "/.well-known/oauth-protected-resource/mcp"
    ) {
      return Response.json({
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        scopes_supported: ["openid", "profile", "email", "sales:read", "sales:write"],
        bearer_methods_supported: ["header"],
      });
    }

    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return oauthProviderAuthServerMetadata(createAuth(env, origin))(request);
    }

    if (url.pathname === "/.well-known/openid-configuration") {
      return oauthProviderOpenIdConfigMetadata(createAuth(env, origin))(request);
    }

    if (url.pathname === "/sign-in") {
      return new Response(renderSignInPage(url.search), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    if (url.pathname === "/consent") {
      return new Response(renderConsentPage(url.search), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    if (url.pathname.startsWith("/api/auth")) {
      if (url.pathname.startsWith("/api/auth/oauth2/authorize")) {
        await ensureOAuthResource(env.AUTH_DB, origin, OAUTH_SCOPES);
      }
      return createAuth(env, origin).handler(request);
    }

    if (url.pathname === "/mcp") {
      const tenant = await resolveTenantContext(request, env);
      if (!tenant) {
        return new Response(JSON.stringify({ error: "unauthorized" }), {
          status: 401,
          headers: {
            "Content-Type": "application/json",
            "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
          },
        });
      }
      return handleWithRetrievalDeps(request, env, ctx, tenant);
    }

    return new Response("Not Found", { status: 404 });
  },
  async queue(batch: MessageBatch<BulkImportMessage>, env: Env): Promise<void> {
    await processBulkImportBatch(batch.messages, env);
  },
};
