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
import { getCompanyBilling, incrementUsageAndCheckQuota } from "./billing";
import {
  ABSTAIN_THRESHOLD,
  embedWithWorkersAi,
  formatVectorLiteral,
  type Embedder,
} from "./retrieval";
import {
  appendAuditLog,
  resolveConfirmationSecret,
  sealRequestState,
  verifyRequestState,
} from "./security";
import { loadTask, saveTask } from "./tasks";
import { withOtelSpan } from "./telemetry";
import {
  buildTenantEnvelope,
  resolveTenantContext,
  withTenantDb,
  type SqlTx,
  type TenantContext,
  type TxExecutor,
} from "./tenant";
import inventoryDashboardHtml from "./widgets/dist/inventory-dashboard";

export { DraftOrderDO } from "./draft-order-do";
export { PurchaseOrderWorkflow } from "./workflows/po-approval";

interface RequestContext {
  env: Env;
  tenant: TenantContext;
  txExecutor?: TxExecutor;
  embedder?: Embedder;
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
    name: "learn-mcp-step-21-stockroom-inventory",
    version: "1.0.0",
  });

  server.registerResource(
    "Stockroom Inventory Dashboard",
    "ui://stockroom/inventory-dashboard.html",
    {
      description: "Interactive Stockroom Inventory UI widget.",
      mimeType: RESOURCE_MIME_TYPE,
    },
    async () => ({
      contents: [
        {
          uri: "ui://stockroom/inventory-dashboard.html",
          mimeType: RESOURCE_MIME_TYPE,
          text: inventoryDashboardHtml,
        },
      ],
    }),
  );

  server.registerTool(
    "list_inventory",
    {
      title: "List Warehouse Inventory",
      description:
        "List stock levels across warehouses for the signed-in company, with optional low-stock filter. Renders the Stockroom Inventory UI.",
      inputSchema: z.object({
        lowStockOnly: z.boolean().default(false),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      outputSchema: z.object({
        totalSkus: z.number().int(),
        lowStockCount: z.number().int(),
        items: z.array(
          z.object({
            sku: z.string(),
            name: z.string(),
            warehouse_code: z.string(),
            qty_on_hand: z.number().int(),
            reorder_point: z.number().int(),
            low_stock: z.boolean(),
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
        ui: { resourceUri: "ui://stockroom/inventory-dashboard.html" },
        "ui/resourceUri": "ui://stockroom/inventory-dashboard.html",
      },
    },
    async ({ lowStockOnly, limit }) => {
      const { env, tenant } = getContext();
      return withOtelSpan(tenant, "mcp.tool.list_inventory", async () => {
        const quota = await incrementUsageAndCheckQuota(env.CONFIG_KV, tenant.orgId);
        if (!quota.allowed) {
          return {
            isError: true,
            content: [{ type: "text", text: "Daily plan quota exceeded. Upgrade plan to continue." }],
          };
        }
        const rows = await runTx((tx) =>
          tx.query(
            `SELECT i.sku, i.name, w.code AS warehouse_code, i.qty_on_hand, i.reorder_point
             FROM inventory_items i
             JOIN warehouses w ON w.org_id = i.org_id AND w.warehouse_id = i.warehouse_id
             WHERE i.org_id = $1 AND ($2::boolean = false OR i.qty_on_hand <= i.reorder_point)
             ORDER BY i.sku ASC
             LIMIT $3`,
            [tenant.orgId, lowStockOnly, limit],
          ),
        );
        const items = rows.map((r) => {
          const qty = Number(r.qty_on_hand);
          const reorder = Number(r.reorder_point);
          return {
            sku: String(r.sku),
            name: String(r.name),
            warehouse_code: String(r.warehouse_code),
            qty_on_hand: qty,
            reorder_point: reorder,
            low_stock: qty <= reorder,
          };
        });
        const lowStockCount = items.filter((i) => i.low_stock).length;
        const summaryLines = items.map(
          (i) =>
            `- ${i.sku} (${i.name}): qty=${i.qty_on_hand}, reorder=${i.reorder_point}, warehouse=${i.warehouse_code}${i.low_stock ? " [LOW STOCK]" : ""}`,
        );
        return {
          content: [
            {
              type: "text",
              text: [`Listed ${items.length} SKU(s); ${lowStockCount} low stock.`, ...summaryLines].join("\n"),
            },
          ],
          structuredContent: {
            totalSkus: items.length,
            lowStockCount,
            items,
          },
        };
      });
    },
  );

  server.registerTool(
    "search_catalog",
    {
      title: "Search Inventory Catalog by Meaning",
      description:
        "Extra 1: Semantic search over the signed-in company's inventory catalog using Neon pgvector + bge-m3. Abstains if similarity is below 0.65.",
      inputSchema: z.object({
        query: z.string().trim().min(2).max(300),
        topK: z.number().int().min(1).max(10).default(5),
      }),
      outputSchema: z.object({
        abstained: z.boolean(),
        hits: z.array(
          z.object({
            sku: z.string(),
            name: z.string(),
            qtyOnHand: z.number().int(),
            score: z.number(),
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
      const { tenant } = getContext();
      return withOtelSpan(tenant, "mcp.tool.search_catalog", async () => {
        const [vec] = await runEmbed([query]);
        const vecLiteral = formatVectorLiteral(vec);
        const rows = await runTx((tx) =>
          tx.query(
            `SELECT sku, name, qty_on_hand, (1 - (embedding <=> $1::vector))::float AS score
             FROM inventory_items
             WHERE org_id = $2 AND embedding IS NOT NULL
             ORDER BY embedding <=> $1::vector ASC
             LIMIT $3`,
            [vecLiteral, tenant.orgId, topK],
          ),
        );
        const hits = rows
          .map((r) => ({
            sku: String(r.sku),
            name: String(r.name),
            qtyOnHand: Number(r.qty_on_hand),
            score: Number(r.score),
          }))
          .filter((h) => h.score >= ABSTAIN_THRESHOLD);

        if (hits.length === 0) {
          return {
            content: [{ type: "text", text: `No SKU met similarity threshold (${ABSTAIN_THRESHOLD}). Abstaining.` }],
            structuredContent: { abstained: true, hits: [] },
          };
        }
        return {
          content: [{ type: "text", text: hits.map((h) => `${h.sku} (${h.score.toFixed(2)}): ${h.name}`).join("\n") }],
          structuredContent: { abstained: false, hits },
        };
      });
    },
  );

  server.registerTool(
    "adjust_stock",
    {
      title: "Adjust Stock Quantity (Confirmed)",
      description:
        "Destructive/auditable stock adjustment. First call returns input_required + HMAC-sealed requestState; second call with confirmationToken and confirm=true updates Neon.",
      inputSchema: z.object({
        sku: z.string().trim().min(1).max(32),
        delta: z.number().int().min(-10000).max(10000),
        reason: z.string().trim().min(3).max(200),
        confirmationToken: z.string().optional(),
        confirm: z.boolean().optional(),
      }),
      outputSchema: z.object({
        status: z.enum(["input_required", "adjusted"]),
        sku: z.string(),
        requestState: z.string().optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ sku, delta, reason, confirmationToken, confirm }) => {
      const { env, tenant } = getContext();
      if (!["owner", "admin"].includes(tenant.role)) {
        await appendAuditLog(env.CONFIG_KV, tenant, "adjust_stock", sku, "denied");
        return {
          isError: true,
          content: [{ type: "text", text: "Forbidden: admin role required to adjust stock." }],
        };
      }
      if (!confirmationToken || confirm !== true) {
        const hmacSecret = resolveConfirmationSecret(env as { CONFIRMATION_HMAC_SECRET?: string });
        const requestState = await sealRequestState(tenant, "adjust_stock", {
          sku,
          delta,
          reason,
        }, hmacSecret);
        return {
          content: [
            {
              type: "text",
              text: `Confirmation required to adjust ${sku} by ${delta} (reason: "${reason}"). Re-call adjust_stock with confirm=true and confirmationToken="${requestState}".`,
            },
          ],
          structuredContent: {
            status: "input_required" as const,
            sku,
            requestState,
          },
        };
      }
      const hmacSecret = resolveConfirmationSecret(env as { CONFIRMATION_HMAC_SECRET?: string });
      const check = await verifyRequestState(confirmationToken, tenant, "adjust_stock", {
        sku,
        delta,
        reason,
      }, hmacSecret);
      if (!check.ok) {
        await appendAuditLog(env.CONFIG_KV, tenant, "adjust_stock", sku, "denied");
        return {
          isError: true,
          content: [{ type: "text", text: `Confirmation rejected: ${check.reason}` }],
        };
      }
      await runTx(async (tx) => {
        const updated = await tx.query(
          `UPDATE inventory_items SET qty_on_hand = qty_on_hand + $1 WHERE sku = $2 AND org_id = $3 RETURNING item_id`,
          [delta, sku, tenant.orgId],
        );
        if (!updated[0]?.item_id) {
          throw new Error(`SKU ${sku} not found for this company.`);
        }
        const itemId = Number(updated[0].item_id);
        await tx.query(
          `INSERT INTO stock_movements (org_id, item_id, delta, reason, actor_user_id) VALUES ($1, $2, $3, $4, $5)`,
          [tenant.orgId, itemId, delta, reason, tenant.userId],
        );
      });
      await appendAuditLog(env.CONFIG_KV, tenant, "adjust_stock", sku, "allowed");
      return {
        content: [{ type: "text", text: `Adjusted ${sku} by ${delta}.` }],
        structuredContent: { status: "adjusted" as const, sku },
      };
    },
  );

  server.registerTool(
    "create_po_approval_task",
    {
      title: "Create Purchase Order Approval Task",
      description:
        "Extra 2: Launch a durable PurchaseOrderWorkflow and MCP Task for supplier restock approval.",
      inputSchema: z.object({
        poId: z.number().int().positive().optional(),
        title: z.string().trim().min(2).max(120).optional(),
        supplierId: z.number().int().positive().default(1),
        totalCents: z.number().int().positive(),
      }),
      outputSchema: z.object({
        taskId: z.string(),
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
    async ({ poId, title, supplierId, totalCents }) => {
      const { env, tenant } = getContext();
      const effectivePoId = poId ?? Math.floor(Date.now() % 1000000);
      const instance = await env.PO_APPROVAL_WORKFLOW.create({
        params: {
          poId: effectivePoId,
          supplierId,
          totalCents,
          tenant: buildTenantEnvelope(tenant),
        },
      });
      const taskId = `po-task-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      await saveTask(env.CONFIG_KV, {
        taskId,
        workflowId: instance.id,
        orgId: tenant.orgId,
        userId: tenant.userId,
        title: title ?? `Approve PO #${effectivePoId}`,
        status: "input_required",
        createdAt: now,
        updatedAt: now,
      });
      return {
        content: [
          {
            type: "text",
            text: `Created PO approval task ${taskId} (PO #${effectivePoId}, workflow ${instance.id}, status: input_required).`,
          },
        ],
        structuredContent: { taskId, workflowId: instance.id, status: "input_required" },
      };
    },
  );

  server.registerTool(
    "get_po_task",
    {
      title: "Get PO Approval Task",
      description: "Read the status of a Purchase Order approval task for the signed-in company.",
      inputSchema: z.object({ taskId: z.string().trim().min(4).max(64) }),
      outputSchema: z.object({
        taskId: z.string(),
        status: z.string(),
        title: z.string(),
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
        return { isError: true, content: [{ type: "text", text: `Task ${taskId} not found.` }] };
      }
      return {
        content: [{ type: "text", text: `PO Task ${task.taskId}: ${task.status}` }],
        structuredContent: { taskId: task.taskId, status: task.status, title: task.title },
        _meta: { cacheScope: "private" },
      };
    },
  );

  server.registerTool(
    "get_billing_status",
    {
      title: "Get Company Plan & Quota",
      description: "Return the signed-in company's billing plan and daily call usage.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        plan: z.string(),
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
      const b = await getCompanyBilling(env.CONFIG_KV, tenant.orgId);
      return {
        content: [{ type: "text", text: `Plan: ${b.plan} (${b.usedToday}/${b.dailyLimit}).` }],
        structuredContent: { plan: b.plan, dailyLimit: b.dailyLimit, usedToday: b.usedToday },
        _meta: { cacheScope: "private" },
      };
    },
  );

  server.registerTool(
    "seed_demo_inventory",
    {
      title: "Seed Demo Warehouse Inventory",
      description:
        "Idempotently seed sample warehouse, supplier, and 4 SKUs (with bge-m3 embeddings) for the signed-in company so inventory, semantic search, and PO workflows can be tested immediately.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        seededSkus: z.number().int(),
        warehouseCode: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const { tenant } = getContext();
      const demoItems = [
        {
          sku: "SKU-BOX-M",
          name: "Corrugated Shipping Box (Medium)",
          description: "Double-wall corrugated cardboard shipping box for fragile parcels and e-commerce fulfillment.",
          qty: 12,
          reorder: 50,
          cost: 185,
        },
        {
          sku: "SKU-TAPE-48",
          name: "Heavy-Duty Packing Tape 48mm",
          description: "Clear acrylic adhesive carton sealing tape for warehouse packaging stations.",
          qty: 8,
          reorder: 30,
          cost: 120,
        },
        {
          sku: "SKU-WRAP-500",
          name: "Industrial Stretch Wrap Roll 500m",
          description: "Pallet wrapping LLDPE stretch film for securing bulk wholesale shipments.",
          qty: 85,
          reorder: 20,
          cost: 950,
        },
        {
          sku: "SKU-LABEL-TH",
          name: "Thermal Shipping Labels (1000/roll)",
          description: "Direct thermal barcode and courier airwaybill labels, 4x6 inch roll.",
          qty: 140,
          reorder: 25,
          cost: 640,
        },
      ];
      const vectors = await runEmbed(demoItems.map((d) => `${d.name} - ${d.description}`));
      const seededSkus = await runTx(async (tx) => {
        const existingWh = await tx.query(
          `SELECT warehouse_id FROM warehouses WHERE org_id = $1 AND code = $2 LIMIT 1`,
          [tenant.orgId, "KHI-01"],
        );
        let warehouseId = existingWh[0]?.warehouse_id;
        if (!warehouseId) {
          const whRows = await tx.query(
            `INSERT INTO warehouses (org_id, code, name, city) VALUES ($1, $2, $3, $4) RETURNING warehouse_id`,
            [tenant.orgId, "KHI-01", "Karachi Central Hub", "Karachi"],
          );
          warehouseId = whRows[0].warehouse_id;
        }
        const existingSup = await tx.query(
          `SELECT supplier_id FROM suppliers WHERE org_id = $1 AND name = $2 LIMIT 1`,
          [tenant.orgId, "Indus Packaging & Supply"],
        );
        let supplierId = existingSup[0]?.supplier_id;
        if (!supplierId) {
          const supRows = await tx.query(
            `INSERT INTO suppliers (org_id, name, lead_time_days) VALUES ($1, $2, $3) RETURNING supplier_id`,
            [tenant.orgId, "Indus Packaging & Supply", 5],
          );
          supplierId = supRows[0].supplier_id;
        }
        for (let i = 0; i < demoItems.length; i++) {
          const item = demoItems[i];
          const vecLit = formatVectorLiteral(vectors[i]);
          await tx.query(
            `INSERT INTO inventory_items (org_id, warehouse_id, supplier_id, sku, name, description, qty_on_hand, reorder_point, unit_cost_cents, embedding)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::vector)
             ON CONFLICT (org_id, sku) DO NOTHING`,
            [
              tenant.orgId,
              warehouseId,
              supplierId,
              item.sku,
              item.name,
              item.description,
              item.qty,
              item.reorder,
              item.cost,
              vecLit,
            ],
          );
        }
        return demoItems.length;
      });
      return {
        content: [{ type: "text", text: `Seeded ${seededSkus} demo SKUs in warehouse KHI-01.` }],
        structuredContent: { seededSkus, warehouseCode: "KHI-01" },
      };
    },
  );

  return server;
}

const mcpHandler = createMcpHandler(() => createServer(), { route: "/mcp" });

export function handleWithInventoryDeps(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  tenant: TenantContext,
  deps?: { txExecutor?: TxExecutor; embedder?: Embedder },
): Promise<Response> {
  return requestStorage.run(
    { env, tenant, txExecutor: deps?.txExecutor, embedder: deps?.embedder },
    () => mcpHandler(request, env, ctx),
  );
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const origin = url.origin;

    if (
      url.pathname === "/.well-known/oauth-protected-resource" ||
      url.pathname === "/.well-known/oauth-protected-resource/mcp"
    ) {
      return Response.json({
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        scopes_supported: ["openid", "profile", "email", "inventory:read", "inventory:write"],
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
      return handleWithInventoryDeps(request, env, ctx, tenant);
    }
    return new Response("Not Found", { status: 404 });
  },
};
