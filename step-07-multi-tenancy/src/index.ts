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
import {
  kvKey,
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
  const { env, tenant, txExecutor } = getContext();
  if (txExecutor) {
    return txExecutor(tenant, fn);
  }
  return withTenantDb(env, tenant, fn);
}

export function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-07",
    version: "0.1.0",
  });

  server.registerTool(
    "get_tenant_profile",
    {
      title: "Get Current Company Profile",
      description:
        "Return the authenticated user's active company ID, role, isolation tier, and company-specific limits.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        orgId: z.string(),
        userId: z.string(),
        role: z.string(),
        tier: z.enum(["shared", "enterprise"]),
        currency: z.string(),
        maxOrdersPerDay: z.number().int(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const { tenant } = getContext();
      return {
        content: [
          {
            type: "text",
            text: `Company ${tenant.orgId} (tier: ${tenant.tier}, role: ${tenant.role}, currency: ${tenant.config.currency}).`,
          },
        ],
        structuredContent: {
          orgId: tenant.orgId,
          userId: tenant.userId,
          role: tenant.role,
          tier: tenant.tier,
          currency: tenant.config.currency,
          maxOrdersPerDay: tenant.config.maxOrdersPerDay,
        },
      };
    },
  );

  server.registerTool(
    "update_company_settings",
    {
      title: "Update Company Settings (Admin Only)",
      description:
        "Update company-specific currency or daily order limit in KV. Requires admin or owner role.",
      inputSchema: z.object({
        currency: z.enum(["PKR", "USD", "EUR", "GBP"]).optional(),
        maxOrdersPerDay: z.number().int().min(1).max(10000).optional(),
      }),
      outputSchema: z.object({
        orgId: z.string(),
        currency: z.string(),
        maxOrdersPerDay: z.number().int(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ currency, maxOrdersPerDay }) => {
      const { env, tenant } = getContext();
      if (tenant.role !== "admin" && tenant.role !== "owner") {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `403 Forbidden: Role "${tenant.role}" cannot change company settings.`,
            },
          ],
        };
      }

      const updated = {
        tier: tenant.tier,
        currency: currency ?? tenant.config.currency,
        maxOrdersPerDay: maxOrdersPerDay ?? tenant.config.maxOrdersPerDay,
      };
      await env.CONFIG_KV.put(
        kvKey(tenant.orgId, "config"),
        JSON.stringify(updated),
      );

      return {
        content: [
          {
            type: "text",
            text: `Updated settings for ${tenant.orgId}: ${updated.currency}, max ${updated.maxOrdersPerDay} orders/day.`,
          },
        ],
        structuredContent: {
          orgId: tenant.orgId,
          currency: updated.currency,
          maxOrdersPerDay: updated.maxOrdersPerDay,
        },
      };
    },
  );

  server.registerTool(
    "list_orders",
    {
      title: "List Orders (Paginated)",
      description:
        "List orders for the signed-in user's company, routed transparently to shared or enterprise DB.",
      inputSchema: z.object({
        cursor: z.string().trim().max(64).optional(),
        limit: z.number().int().min(1).max(50).default(10),
      }),
      outputSchema: z.object({
        orgId: z.string(),
        tier: z.enum(["shared", "enterprise"]),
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
    async ({ cursor, limit }) => {
      const { tenant } = getContext();
      try {
        const rows = await runTx(async (tx) => {
          const params: unknown[] = [];
          let where = "";
          if (cursor) {
            params.push(cursor);
            where = `WHERE o.order_id > $1`;
          }
          params.push(limit + 1);
          return tx.query(
            `SELECT o.order_id, o.order_date, o.status, c.name AS customer_name
             FROM orders o
             JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
             ${where}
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
              text: `Returned ${page.length} order(s) for ${tenant.orgId}.`,
            },
          ],
          structuredContent: {
            orgId: tenant.orgId,
            tier: tenant.tier,
            orders: page,
            nextCursor,
          },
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

  return server;
}

const mcpHandler = createMcpHandler(() => createServer(), {
  route: "/mcp",
});

export function handleWithTenant(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  tenant: TenantContext,
  txExecutor?: TxExecutor,
): Promise<Response> {
  return requestStorage.run({ env, tenant, txExecutor }, () =>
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
      return handleWithTenant(request, env, ctx, tenant);
    }

    return new Response("Not Found", { status: 404 });
  },
};
