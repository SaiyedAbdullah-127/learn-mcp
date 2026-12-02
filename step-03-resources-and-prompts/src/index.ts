import { AsyncLocalStorage } from "node:async_hooks";
import {
  McpServer,
  ResourceNotFoundError,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

export interface Note {
  id: string;
  title: string;
  body: string;
  tags: string[];
  category: "sales-call" | "follow-up" | "pricing" | "general";
  createdAt: string;
}

const NoteCategory = z.enum(["sales-call", "follow-up", "pricing", "general"]);

const envStorage = new AsyncLocalStorage<Env>();

function getEnv(): Env {
  const env = envStorage.getStore();
  if (!env) {
    throw new Error("Worker env is not bound for the current request.");
  }
  return env;
}

const NOTE_PREFIX = "note:";

function noteKey(id: string): string {
  return `${NOTE_PREFIX}${id}`;
}

async function listAllNotes(NOTES: KVNamespace): Promise<Note[]> {
  const listed = await NOTES.list({ prefix: NOTE_PREFIX, limit: 100 });
  const raw = await Promise.all(
    listed.keys.map((k) => NOTES.get<Note>(k.name, "json")),
  );
  return raw
    .filter((n): n is Note => n !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-03",
    version: "0.1.0",
  });

  // --- Tools (chosen by the model) ---

  server.registerTool(
    "list_notes",
    {
      title: "List Account Notes",
      description:
        "List saved Stockroom account notes from Workers KV. Optionally filter by tag or category.",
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
      const { NOTES } = getEnv();
      let notes = await listAllNotes(NOTES);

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
                ? "No matching account notes found."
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
      title: "Get Account Note",
      description:
        "Fetch the full body and metadata of a single Stockroom account note by ID.",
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
      const { NOTES } = getEnv();
      const note = await NOTES.get<Note>(noteKey(id), "json");

      if (!note) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Note "${id}" was not found. Call list_notes to see available note IDs.`,
            },
          ],
        };
      }

      return {
        content: [{ type: "text", text: `[${note.category}] ${note.title}\n${note.body}` }],
        structuredContent: note as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create Account Note",
      description:
        "Save a new Stockroom customer account note in Workers KV and notify connected clients of the updated resource list.",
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
      const { NOTES } = getEnv();
      const id = crypto.randomUUID().slice(0, 8);
      const note: Note = {
        id,
        title,
        body,
        category,
        tags,
        createdAt: new Date().toISOString(),
      };

      await NOTES.put(noteKey(id), JSON.stringify(note));
      // Best-effort notification for clients holding an open subscription stream
      try {
        server.sendResourceListChanged();
      } catch {
        // Ignore when no subscription stream is attached
      }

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
      title: "Delete Account Note",
      description: "Permanently delete a Stockroom account note by ID from Workers KV.",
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
      const { NOTES } = getEnv();
      const existing = await NOTES.get(noteKey(id));
      if (!existing) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Cannot delete note "${id}" because it does not exist. Call list_notes to verify the ID.`,
            },
          ],
        };
      }

      await NOTES.delete(noteKey(id));
      try {
        server.sendResourceListChanged();
      } catch {
        // Ignore when no subscription stream is attached
      }

      return {
        content: [{ type: "text", text: `Deleted note "${id}".` }],
        structuredContent: { deleted: true, id },
      };
    },
  );

  // --- Resources (chosen by the user/host app) ---

  server.registerResource(
    "account-note",
    new ResourceTemplate("note://{id}", {
      list: async () => {
        const { NOTES } = getEnv();
        const notes = await listAllNotes(NOTES);
        return {
          resources: notes.map((n) => ({
            uri: `note://${n.id}`,
            name: n.title,
            description: `[${n.category}] Tags: ${n.tags.join(", ") || "none"}`,
            mimeType: "text/plain",
          })),
        };
      },
    }),
    {
      title: "Account Note",
      description: "Individual Stockroom customer account note.",
      mimeType: "text/plain",
    },
    async (uri, { id }) => {
      const { NOTES } = getEnv();
      const noteId = Array.isArray(id) ? id[0] : id;
      const note = await NOTES.get<Note>(noteKey(noteId), "json");

      if (!note) {
        throw new ResourceNotFoundError(`Note "${noteId}" not found.`);
      }

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text: `Title: ${note.title}\nCategory: ${note.category}\nTags: ${note.tags.join(", ") || "none"}\nCreated: ${note.createdAt}\n\n${note.body}`,
          },
        ],
      };
    },
  );

  // --- Prompts (chosen by the user) ---

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize Account Notes",
      description:
        "Generate an executive summary of Stockroom account notes, optionally filtered by tag.",
      argsSchema: z.object({
        tag: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .optional()
          .describe("Optional tag to focus the summary on."),
      }),
    },
    ({ tag }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: tag
              ? `Please summarize all Stockroom account notes tagged "${tag}". First call list_notes with tag "${tag}", then call get_note (or read attached note:// resources) for each matching note, and group key action items by customer.`
              : `Please summarize all recent Stockroom account notes. First call list_notes, then call get_note (or read attached note:// resources) for each note, and highlight urgent follow-ups and pricing requests.`,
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
    return envStorage.run(env, () => mcpHandler(request, env, ctx));
  },
};
