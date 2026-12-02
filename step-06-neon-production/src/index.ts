import { z } from "zod";
import { AsyncLocalStorage } from "node:async_hooks";
import { McpServer } from "@modelcontextprotocol/server";
import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { createAuth } from "./auth";
import { renderConsentPage, renderSignInPage } from "./auth-pages";
import { withTenantTransaction, type SqlTx, type TxExecutor } from "./db";

export interface CallerContext {
  userId: string;
  orgId: string;
  role: string;
}

interface RequestContext {
  env: Env;
  caller: CallerContext;
  txExecutor?: TxExecutor;
}

const requestStorage = new AsyncLocalStorage<RequestContext>();

function getContext(): RequestContext {
  const ctx = requestStorage.getStore();
  if (!ctx) {
    throw new Error("Request context is missing.");
  }
  return ctx;
}

function runTx<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T> {
  const { env, caller, txExecutor } = getContext();
  if (txExecutor) {
    return txExecutor(caller.orgId, fn);
  }
  return withTenantTransaction(env, caller.orgId, fn);
}

async function authenticateRequest(
  request: Request,
  env: Env,
): Promise<CallerContext | null> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return null;
  }

  const nowIso = new Date().toISOString();
  let userId: string | null = null;
  let orgId: string | null = null;

  const oauthRow = await env.AUTH_DB.prepare(
    "SELECT userId, referenceId, expiresAt FROM oauthAccessToken WHERE token = ?1 LIMIT 1",
  )
    .bind(token)
    .first<{ userId: string | null; referenceId: string | null; expiresAt: string }>();

  if (oauthRow && oauthRow.userId && oauthRow.expiresAt > nowIso) {
    userId = oauthRow.userId;
    orgId = oauthRow.referenceId;
  } else {
    const sessionRow = await env.AUTH_DB.prepare(
      "SELECT userId, activeOrganizationId, expiresAt FROM session WHERE token = ?1 LIMIT 1",
    )
      .bind(token)
      .first<{
        userId: string;
        activeOrganizationId: string | null;
        expiresAt: string;
      }>();

    if (sessionRow && sessionRow.expiresAt > nowIso) {
      userId = sessionRow.userId;
      orgId = sessionRow.activeOrganizationId;
    } else if (token.split(".").length === 3) {
      const origin = new URL(request.url).origin;
      const { oauthProviderResourceClient } = await import(
        "@better-auth/oauth-provider/resource-client"
      );
      const { createAuth } = await import("./auth");
      const rc = oauthProviderResourceClient(createAuth(env, origin)).getActions();
      for (const aud of [`${origin}/mcp`, origin]) {
        try {
          const payload = (await rc.verifyBearerToken(token, {
            verifyOptions: { audience: aud, issuer: `${origin}/api/auth` },
          })) as { sub?: string; org_id?: string } | null;
          if (payload?.sub) {
            userId = payload.sub;
            orgId = payload.org_id ?? null;
            break;
          }
        } catch {
          // Try next audience
        }
      }
    }
  }

  if (!userId) {
    return null;
  }

  const memberRow = orgId
    ? await env.AUTH_DB.prepare(
        "SELECT organizationId, role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1",
      )
        .bind(userId, orgId)
        .first<{ organizationId: string; role: string }>()
    : await env.AUTH_DB.prepare(
        "SELECT organizationId, role FROM member WHERE userId = ?1 ORDER BY createdAt ASC LIMIT 1",
      )
        .bind(userId)
        .first<{ organizationId: string; role: string }>();

  if (!memberRow) {
    return null;
  }

  return {
    userId,
    orgId: memberRow.organizationId,
    role: memberRow.role,
  };
}

export function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-06",
    version: "0.1.0",
  });

  server.registerTool(
    "list_orders",
    {
      title: "List Orders (Paginated)",
      description:
        "List orders for the signed-in user's company with optional status filter and cursor pagination.",
      inputSchema: z.object({
        status: z
          .enum(["pending", "confirmed", "completed", "cancelled"])
          .optional()
          .describe("Optional order status filter."),
        cursor: z
          .string()
          .trim()
          .max(64)
          .optional()
          .describe("Opaque cursor (last order_id from previous page)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(10)
          .describe("Number of orders per page (1-50, default 10)."),
      }),
      outputSchema: z.object({
        orders: z.array(z.record(z.string(), z.unknown())),
        nextCursor: z.string().nullable(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ status, cursor, limit }) => {
      try {
        const rows = await runTx(async (tx) => {
          const conditions: string[] = [];
          const params: unknown[] = [];

          if (status) {
            params.push(status);
            conditions.push(`o.status = $${params.length}`);
          }
          if (cursor) {
            params.push(cursor);
            conditions.push(`o.order_id > $${params.length}`);
          }

          params.push(limit + 1);
          const whereClause =
            conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

          return tx.query(
            `SELECT o.order_id, o.customer_id, c.name AS customer_name, o.order_date, o.status,
                    COALESCE(SUM(oi.quantity * oi.unit_price_cents), 0)::INTEGER AS total_cents
             FROM orders o
             JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
             LEFT JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
             ${whereClause}
             GROUP BY o.order_id, o.customer_id, c.name, o.order_date, o.status
             ORDER BY o.order_id ASC
             LIMIT $${params.length}`,
            params,
          );
        });

        const hasMore = rows.length > limit;
        const page = hasMore ? rows.slice(0, limit) : rows;
        const nextCursor = hasMore
          ? String(page[page.length - 1]?.order_id ?? "")
          : null;

        return {
          content: [
            {
              type: "text",
              text: `Returned ${page.length} order(s).${nextCursor ? ` Next cursor: ${nextCursor}` : ""}`,
            },
          ],
          structuredContent: { orders: page, nextCursor },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Failed to list orders: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      title: "Get Sales Summary",
      description:
        "Return aggregated sales totals grouped by month, product, or customer for the caller's company.",
      inputSchema: z.object({
        groupBy: z
          .enum(["month", "product", "customer"])
          .default("month")
          .describe("Grouping dimension: month, product, or customer."),
      }),
      outputSchema: z.object({
        groupBy: z.enum(["month", "product", "customer"]),
        rows: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ groupBy }) => {
      const sqlByGroup: Record<"month" | "product" | "customer", string> = {
        month: `SELECT TO_CHAR(o.order_date, 'YYYY-MM') AS bucket,
                       COUNT(DISTINCT o.order_id)::INTEGER AS order_count,
                       SUM(oi.quantity * oi.unit_price_cents)::INTEGER AS revenue_cents
                FROM orders o
                JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
                GROUP BY 1 ORDER BY 1 DESC LIMIT 24`,
        product: `SELECT p.sku AS bucket, p.name,
                         SUM(oi.quantity)::INTEGER AS units_sold,
                         SUM(oi.quantity * oi.unit_price_cents)::INTEGER AS revenue_cents
                  FROM order_items oi
                  JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
                  GROUP BY p.sku, p.name ORDER BY revenue_cents DESC LIMIT 20`,
        customer: `SELECT c.customer_id AS bucket, c.name,
                          COUNT(DISTINCT o.order_id)::INTEGER AS order_count,
                          SUM(oi.quantity * oi.unit_price_cents)::INTEGER AS revenue_cents
                   FROM customers c
                   JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
                   JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
                   GROUP BY c.customer_id, c.name ORDER BY revenue_cents DESC LIMIT 20`,
      };

      try {
        const rows = await runTx((tx) => tx.query(sqlByGroup[groupBy]));
        return {
          content: [
            {
              type: "text",
              text: `Sales summary by ${groupBy}: ${rows.length} group(s).`,
            },
          ],
          structuredContent: { groupBy, rows },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Failed to compute sales summary: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create Sales Order",
      description:
        "Create a new order and its line items atomically inside a tenant-scoped Postgres transaction.",
      inputSchema: z.object({
        customerId: z.string().trim().min(1).max(64),
        orderDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format.")
          .optional(),
        items: z
          .array(
            z.object({
              productId: z.string().trim().min(1).max(64),
              quantity: z.number().int().min(1).max(10000),
            }),
          )
          .min(1)
          .max(25),
      }),
      outputSchema: z.object({
        orderId: z.string(),
        totalCents: z.number().int(),
        lineCount: z.number().int(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ customerId, orderDate, items }) => {
      const { caller } = getContext();
      const orderId = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const dateStr = orderDate ?? new Date().toISOString().slice(0, 10);

      try {
        const result = await runTx(async (tx) => {
          const custRows = await tx.query(
            "SELECT customer_id FROM customers WHERE customer_id = $1 LIMIT 1",
            [customerId],
          );
          if (custRows.length === 0) {
            throw new Error(`Customer "${customerId}" was not found.`);
          }

          await tx.query(
            "INSERT INTO orders (org_id, order_id, customer_id, order_date, status) VALUES ($1, $2, $3, $4, 'pending')",
            [caller.orgId, orderId, customerId, dateStr],
          );

          let totalCents = 0;
          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const prodRows = await tx.query(
              "SELECT catalog_price_cents FROM products WHERE product_id = $1 LIMIT 1",
              [item.productId],
            );
            if (prodRows.length === 0) {
              throw new Error(`Product "${item.productId}" was not found.`);
            }
            const unitPriceCents = Number(prodRows[0].catalog_price_cents);
            totalCents += unitPriceCents * item.quantity;

            await tx.query(
              "INSERT INTO order_items (org_id, order_id, line_number, product_id, quantity, unit_price_cents) VALUES ($1, $2, $3, $4, $5, $6)",
              [
                caller.orgId,
                orderId,
                i + 1,
                item.productId,
                item.quantity,
                unitPriceCents,
              ],
            );
          }

          return { orderId, totalCents, lineCount: items.length };
        });

        return {
          content: [
            {
              type: "text",
              text: `Created order ${result.orderId} (${result.lineCount} line(s), total ${result.totalCents} cents).`,
            },
          ],
          structuredContent: result,
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Order creation rolled back: ${err instanceof Error ? err.message : String(err)}`,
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

export function handleWithTxExecutor(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  caller: CallerContext,
  txExecutor?: TxExecutor,
): Promise<Response> {
  return requestStorage.run({ env, caller, txExecutor }, () =>
    mcpHandler(request, env, ctx),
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
      return createAuth(env, origin).handler(request);
    }

    if (url.pathname === "/mcp") {
      const caller = await authenticateRequest(request, env);
      if (!caller) {
        return new Response(JSON.stringify({ error: "unauthorized" }), {
          status: 401,
          headers: {
            "Content-Type": "application/json",
            "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
          },
        });
      }
      return handleWithTxExecutor(request, env, ctx, caller);
    }

    return new Response("Not Found", { status: 404 });
  },
};
