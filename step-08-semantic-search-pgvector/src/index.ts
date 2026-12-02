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
    name: "learn-mcp-step-08",
    version: "0.1.0",
  });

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
  deps?: { txExecutor?: TxExecutor; embedder?: Embedder },
): Promise<Response> {
  return requestStorage.run(
    { env, tenant, txExecutor: deps?.txExecutor, embedder: deps?.embedder },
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
      return handleWithRetrievalDeps(request, env, ctx, tenant);
    }

    return new Response("Not Found", { status: 404 });
  },
};
