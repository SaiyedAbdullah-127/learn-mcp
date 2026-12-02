import { z } from "zod";
import { AsyncLocalStorage } from "node:async_hooks";
import { McpServer } from "@modelcontextprotocol/server";
import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { neon } from "@neondatabase/serverless";
import { createMcpHandler } from "agents/mcp/server";
import { createAuth } from "./auth";
import { renderConsentPage, renderSignInPage } from "./auth-pages";
import {
  BusinessQuestionEnum,
  FLAT_COMPARISON_SQL,
  QUESTION_QUERIES,
  SCHEMA_SUMMARY,
  type QueryRunner,
} from "./sales-queries";

export interface CallerContext {
  userId: string;
  orgId: string;
  role: string;
}

interface RequestContext {
  env: Env;
  caller: CallerContext;
  queryRunner?: QueryRunner;
}

const requestStorage = new AsyncLocalStorage<RequestContext>();

function getContext(): RequestContext {
  const ctx = requestStorage.getStore();
  if (!ctx) {
    throw new Error("Request context is missing.");
  }
  return ctx;
}

async function runNeonQuery(
  sql: string,
  params: unknown[],
): Promise<Array<Record<string, unknown>>> {
  const { env, queryRunner } = getContext();
  if (queryRunner) {
    return queryRunner(sql, params);
  }
  const neonUrl = (env as unknown as { NEON_URL?: string }).NEON_URL;
  if (!neonUrl) {
    throw new Error(
      "NEON_URL secret is not configured. Set it in .dev.vars or with `wrangler secret put NEON_URL`.",
    );
  }
  const client = neon(neonUrl);
  const rows = await client.query(sql, params);
  return rows as Array<Record<string, unknown>>;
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
    name: "learn-mcp-step-05",
    version: "0.1.0",
  });

  server.registerTool(
    "describe_schema",
    {
      title: "Describe Sales Database Schema",
      description:
        "Return the normalized 3NF sales database schema (tables, columns, composite primary keys, and foreign keys) in Neon Postgres.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        normalForm: z.string(),
        tables: z.array(
          z.object({
            name: z.string(),
            primaryKey: z.array(z.string()),
            columns: z.array(z.string()),
            foreignKeys: z.array(z.string()),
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
    async () => ({
      content: [
        {
          type: "text",
          text: `Stockroom 3NF schema has ${SCHEMA_SUMMARY.tables.length} tables: ${SCHEMA_SUMMARY.tables.map((t) => t.name).join(", ")}. Every table carries org_id in its primary and foreign keys.`,
        },
      ],
      structuredContent: SCHEMA_SUMMARY,
    }),
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer Sales Business Question",
      description:
        "Run one of ten fixed, parameterized SQL reports against the normalized 3NF Neon sales tables, scoped strictly to the signed-in user's company.",
      inputSchema: z.object({
        question: BusinessQuestionEnum.describe(
          "Named business report to run: monthly_revenue, top_products, best_customers, revenue_by_category, average_order_value, order_count_by_status, recent_orders, customer_city_breakdown, products_never_ordered, or repeat_customers.",
        ),
      }),
      outputSchema: z.object({
        question: BusinessQuestionEnum,
        description: z.string(),
        orgId: z.string(),
        rowCount: z.number().int(),
        rows: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ question }) => {
      const { caller } = getContext();
      const spec = QUESTION_QUERIES[question];

      try {
        const rows = await runNeonQuery(spec.sql, [caller.orgId]);
        return {
          content: [
            {
              type: "text",
              text: `${spec.description} Returned ${rows.length} row(s) for company ${caller.orgId}.`,
            },
          ],
          structuredContent: {
            question,
            description: spec.description,
            orgId: caller.orgId,
            rowCount: rows.length,
            rows,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unable to query Neon sales data: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare Flat Spreadsheet vs 3NF Design",
      description:
        "Run the same sales question against staging.flat_sales and the normalized 3NF tables to highlight spreadsheet anomalies (1NF multi-value cells, inconsistent customer cities).",
      inputSchema: z.object({
        metric: z
          .enum(["customer_city_breakdown", "top_products"])
          .default("customer_city_breakdown")
          .describe("Comparison metric to evaluate across flat vs 3NF tables."),
      }),
      outputSchema: z.object({
        metric: z.string(),
        orgId: z.string(),
        flatRows: z.array(z.record(z.string(), z.unknown())),
        normalizedRows: z.array(z.record(z.string(), z.unknown())),
        anomalySummary: z.string(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ metric }) => {
      const { caller } = getContext();
      try {
        const [flatRows, normalizedRows] = await Promise.all([
          runNeonQuery(FLAT_COMPARISON_SQL[metric], [caller.orgId]),
          runNeonQuery(QUESTION_QUERIES[metric].sql, [caller.orgId]),
        ]);

        const anomalySummary =
          metric === "customer_city_breakdown"
            ? `Flat table returned ${flatRows.length} city group(s) (e.g. 'Karachi' vs 'KHI' split one customer across two cities), while 3NF returned ${normalizedRows.length} consistent city group(s).`
            : `Flat table mixes multiple products in one cell (breaking 1NF), while 3NF aggregates each SKU accurately across ${normalizedRows.length} product(s).`;

        return {
          content: [{ type: "text", text: anomalySummary }],
          structuredContent: {
            metric,
            orgId: caller.orgId,
            flatRows,
            normalizedRows,
            anomalySummary,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unable to compare designs: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List Company Members (Admin Only)",
      description:
        "List all members and roles in the caller's company from D1. Requires the admin or owner role.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        orgId: z.string(),
        members: z.array(
          z.object({
            userId: z.string(),
            name: z.string(),
            email: z.string(),
            role: z.string(),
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
    async () => {
      const { env, caller } = getContext();
      if (caller.role !== "admin" && caller.role !== "owner") {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `403 Forbidden: Your role ("${caller.role}") cannot list company members.`,
            },
          ],
        };
      }

      const rows = await env.AUTH_DB.prepare(
        `SELECT m.userId, u.name, u.email, m.role
         FROM member m
         JOIN user u ON u.id = m.userId
         WHERE m.organizationId = ?1
         ORDER BY m.createdAt ASC`,
      )
        .bind(caller.orgId)
        .all<{ userId: string; name: string; email: string; role: string }>();

      const members = rows.results ?? [];
      return {
        content: [
          {
            type: "text",
            text: `Company ${caller.orgId} has ${members.length} member(s).`,
          },
        ],
        structuredContent: { orgId: caller.orgId, members },
      };
    },
  );

  return server;
}

const mcpHandler = createMcpHandler(() => createServer(), {
  route: "/mcp",
});

export function handleWithQueryRunner(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  caller: CallerContext,
  queryRunner?: QueryRunner,
): Promise<Response> {
  return requestStorage.run({ env, caller, queryRunner }, () =>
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
        scopes_supported: ["openid", "profile", "email", "sales:read"],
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
      return handleWithQueryRunner(request, env, ctx, caller);
    }

    return new Response("Not Found", { status: 404 });
  },
};
