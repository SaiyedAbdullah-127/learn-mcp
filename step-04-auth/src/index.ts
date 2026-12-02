import { z } from "zod";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  McpServer,
  ResourceNotFoundError,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { createAuth } from "./auth";
import { renderConsentPage, renderSignInPage } from "./auth-pages";

export interface Note {
  id: string;
  orgId: string;
  userId: string;
  title: string;
  body: string;
  tags: string[];
  category: "sales-call" | "follow-up" | "pricing" | "general";
  createdAt: string;
}

export interface CallerContext {
  userId: string;
  orgId: string;
  role: string;
}

interface RequestContext {
  env: Env;
  caller: CallerContext;
}

const NoteCategory = z.enum(["sales-call", "follow-up", "pricing", "general"]);
const requestStorage = new AsyncLocalStorage<RequestContext>();

function getContext(): RequestContext {
  const ctx = requestStorage.getStore();
  if (!ctx) {
    throw new Error("Request context is missing.");
  }
  return ctx;
}

function userNotePrefix(orgId: string, userId: string): string {
  return `org:${orgId}:user:${userId}:note:`;
}

function noteKey(orgId: string, userId: string, id: string): string {
  return `${userNotePrefix(orgId, userId)}${id}`;
}

async function listUserNotes(
  NOTES: KVNamespace,
  orgId: string,
  userId: string,
): Promise<Note[]> {
  const listed = await NOTES.list({
    prefix: userNotePrefix(orgId, userId),
    limit: 100,
  });
  const raw = await Promise.all(
    listed.keys.map((k) => NOTES.get<Note>(k.name, "json")),
  );
  return raw
    .filter((n): n is Note => n !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Resolve caller identity from a Bearer token and re-verify current
 * organization membership & role in D1 on every request.
 */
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

  // Check OAuth access tokens first, then Better Auth session tokens.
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

  // Re-check membership and current role against D1 on every request.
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

function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-04",
    version: "0.1.0",
  });

  server.registerTool(
    "list_notes",
    {
      title: "List My Account Notes",
      description:
        "List account notes owned by the signed-in user in their active company.",
      inputSchema: z.object({
        tag: z.string().trim().min(1).max(40).optional(),
        category: NoteCategory.optional(),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      outputSchema: z.object({
        count: z.number().int(),
        notes: z.array(
          z.object({
            id: z.string(),
            title: z.string(),
            category: NoteCategory,
            tags: z.array(z.string()),
            createdAt: z.string(),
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
    async ({ tag, category, limit }) => {
      const { env, caller } = getContext();
      let notes = await listUserNotes(env.NOTES, caller.orgId, caller.userId);

      if (tag) {
        const lower = tag.toLowerCase();
        notes = notes.filter((n) =>
          n.tags.some((t) => t.toLowerCase() === lower),
        );
      }
      if (category) {
        notes = notes.filter((n) => n.category === category);
      }

      const sliced = notes.slice(0, limit).map((n) => ({
        id: n.id,
        title: n.title,
        category: n.category,
        tags: n.tags,
        createdAt: n.createdAt,
      }));

      return {
        content: [
          {
            type: "text",
            text:
              sliced.length === 0
                ? "No matching notes found for your account."
                : `Found ${sliced.length} note(s): ${sliced.map((n) => `${n.title} (${n.id})`).join(", ")}.`,
          },
        ],
        structuredContent: { count: sliced.length, notes: sliced },
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get My Account Note",
      description:
        "Fetch one of the signed-in user's notes by exact ID. Never returns another user's or another company's note.",
      inputSchema: z.object({
        id: z.string().trim().min(1).max(64),
      }),
      outputSchema: z.object({
        id: z.string(),
        title: z.string(),
        body: z.string(),
        category: NoteCategory,
        tags: z.array(z.string()),
        createdAt: z.string(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const { env, caller } = getContext();
      const note = await env.NOTES.get<Note>(
        noteKey(caller.orgId, caller.userId, id),
        "json",
      );

      if (!note) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Note "${id}" was not found for your account. Call list_notes to see your notes.`,
            },
          ],
        };
      }

      return {
        content: [
          { type: "text", text: `[${note.category}] ${note.title}\n${note.body}` },
        ],
        structuredContent: {
          id: note.id,
          title: note.title,
          body: note.body,
          category: note.category,
          tags: note.tags,
          createdAt: note.createdAt,
        },
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create Account Note",
      description:
        "Save a new account note scoped to the signed-in user and their company.",
      inputSchema: z.object({
        title: z.string().trim().min(1).max(120),
        body: z.string().trim().min(1).max(4000),
        category: NoteCategory.default("general"),
        tags: z.array(z.string().trim().min(1).max(30)).max(10).default([]),
      }),
      outputSchema: z.object({
        id: z.string(),
        title: z.string(),
        category: NoteCategory,
        tags: z.array(z.string()),
        createdAt: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ title, body, category, tags }) => {
      const { env, caller } = getContext();
      const id = crypto.randomUUID().slice(0, 8);
      const note: Note = {
        id,
        orgId: caller.orgId,
        userId: caller.userId,
        title,
        body,
        category,
        tags,
        createdAt: new Date().toISOString(),
      };

      await env.NOTES.put(
        noteKey(caller.orgId, caller.userId, id),
        JSON.stringify(note),
      );

      return {
        content: [
          { type: "text", text: `Saved note "${note.title}" with ID ${note.id}.` },
        ],
        structuredContent: {
          id: note.id,
          title: note.title,
          category: note.category,
          tags: note.tags,
          createdAt: note.createdAt,
        },
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete My Account Note",
      description:
        "Permanently delete one of the signed-in user's notes by ID.",
      inputSchema: z.object({
        id: z.string().trim().min(1).max(64),
      }),
      outputSchema: z.object({
        deleted: z.boolean(),
        id: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const { env, caller } = getContext();
      const key = noteKey(caller.orgId, caller.userId, id);
      const existing = await env.NOTES.get(key);
      if (!existing) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Cannot delete note "${id}" because it was not found in your account.`,
            },
          ],
        };
      }

      await env.NOTES.delete(key);
      return {
        content: [{ type: "text", text: `Deleted note "${id}".` }],
        structuredContent: { deleted: true, id },
      };
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List Company Members (Admin Only)",
      description:
        "List all members and roles in the caller's company. Requires the admin or owner role.",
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
              text: `403 Forbidden: Your role ("${caller.role}") cannot list company members. Ask a company admin.`,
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
            text: `Company ${caller.orgId} has ${members.length} member(s): ${members.map((m) => `${m.name} (${m.role})`).join(", ")}.`,
          },
        ],
        structuredContent: {
          orgId: caller.orgId,
          members,
        },
      };
    },
  );

  server.registerResource(
    "account-note",
    new ResourceTemplate("note://{id}", {
      list: async () => {
        const { env, caller } = getContext();
        const notes = await listUserNotes(
          env.NOTES,
          caller.orgId,
          caller.userId,
        );
        return {
          resources: notes.map((n) => ({
            uri: `note://${n.id}`,
            name: n.title,
            description: `[${n.category}]`,
            mimeType: "text/plain",
          })),
        };
      },
    }),
    {
      title: "My Account Note",
      description: "Per-user Stockroom account note.",
      mimeType: "text/plain",
    },
    async (uri, { id }) => {
      const { env, caller } = getContext();
      const noteId = Array.isArray(id) ? id[0] : id;
      const note = await env.NOTES.get<Note>(
        noteKey(caller.orgId, caller.userId, noteId),
        "json",
      );
      if (!note) {
        throw new ResourceNotFoundError(`Note "${noteId}" not found.`);
      }
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text: `Title: ${note.title}\nCategory: ${note.category}\n\n${note.body}`,
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize My Notes",
      description: "Summarize the signed-in user's Stockroom account notes.",
      argsSchema: z.object({
        tag: z.string().trim().min(1).max(40).optional(),
      }),
    },
    ({ tag }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: tag
              ? `Summarize my Stockroom notes tagged "${tag}" using list_notes and get_note.`
              : `Summarize my recent Stockroom notes using list_notes and get_note.`,
          },
        },
      ],
    }),
  );

  return server;
}

const mcpHandler = createMcpHandler(() => createServer(), {
  route: "/mcp",
});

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
        scopes_supported: ["openid", "profile", "email", "notes:read", "notes:write"],
        bearer_methods_supported: ["header"],
      });
    }

    if (url.pathname === "/.well-known/oauth-authorization-server") {
      const auth = createAuth(env, origin);
      return oauthProviderAuthServerMetadata(auth)(request);
    }

    if (url.pathname === "/.well-known/openid-configuration") {
      const auth = createAuth(env, origin);
      return oauthProviderOpenIdConfigMetadata(auth)(request);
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
      const auth = createAuth(env, origin);
      return auth.handler(request);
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
      return requestStorage.run({ env, caller }, () =>
        mcpHandler(request, env, ctx),
      );
    }

    return new Response("Not Found", { status: 404 });
  },
};
