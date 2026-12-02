import { AsyncLocalStorage } from "node:async_hooks";
import { McpServer } from "@modelcontextprotocol/server";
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

/**
 * Factory invoked per request by createMcpHandler so no request state
 * is ever held in module scope.
 */
function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-02",
    version: "0.1.0",
  });

  server.registerTool(
    "list_notes",
    {
      title: "List Account Notes",
      description:
        "List saved Stockroom account notes from Workers KV. Optionally filter by tag or category. Use this before get_note when the caller does not know the exact note ID.",
      inputSchema: z.object({
        tag: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .optional()
          .describe("Optional tag to filter notes by (case-insensitive)."),
        category: NoteCategory.optional().describe(
          "Optional note category filter: sales-call, follow-up, pricing, or general.",
        ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(20)
          .describe("Maximum number of notes to return (1-50, default 20)."),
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
      const listed = await NOTES.list({ prefix: NOTE_PREFIX, limit: 100 });

      const rawNotes = await Promise.all(
        listed.keys.map((k) => NOTES.get<Note>(k.name, "json")),
      );

      let notes = rawNotes.filter((n): n is Note => n !== null);
      if (tag) {
        const lower = tag.toLowerCase();
        notes = notes.filter((n) =>
          n.tags.some((t) => t.toLowerCase() === lower),
        );
      }
      if (category) {
        notes = notes.filter((n) => n.category === category);
      }

      notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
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
        structuredContent: {
          count: sliced.length,
          notes: sliced,
        },
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get Account Note",
      description:
        "Fetch the full body and metadata of a single Stockroom account note by its exact ID. If the ID is unknown, call list_notes first.",
      inputSchema: z.object({
        id: z
          .string()
          .trim()
          .min(1, "Note ID is required.")
          .max(64)
          .describe("Exact note ID (for example from list_notes or create_note)."),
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
        content: [
          {
            type: "text",
            text: `[${note.category}] ${note.title}\n${note.body}`,
          },
        ],
        structuredContent: note as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create Account Note",
      description:
        "Save a new Stockroom customer account note in Workers KV. Use this whenever a sales rep records a call summary, follow-up, or pricing note.",
      inputSchema: z.object({
        title: z
          .string()
          .trim()
          .min(1, "Title cannot be empty.")
          .max(120, "Title must be 120 characters or fewer.")
          .describe("Short summary title, e.g. 'Karachi Foods - Price list request'."),
        body: z
          .string()
          .trim()
          .min(1, "Body cannot be empty.")
          .max(4000, "Body must be 4000 characters or fewer.")
          .describe("Detailed note content."),
        category: NoteCategory.default("general").describe(
          "Note category: sales-call, follow-up, pricing, or general.",
        ),
        tags: z
          .array(z.string().trim().min(1).max(30))
          .max(10)
          .default([])
          .describe("Optional short tags such as ['karachi-foods', 'friday']."),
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

      return {
        content: [
          {
            type: "text",
            text: `Saved note "${note.title}" with ID ${note.id}.`,
          },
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
      description:
        "Permanently delete a Stockroom account note by ID from Workers KV. Only call this when the user explicitly asks to remove a note.",
      inputSchema: z.object({
        id: z
          .string()
          .trim()
          .min(1, "Note ID is required.")
          .max(64)
          .describe("Exact ID of the note to permanently delete."),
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

      return {
        content: [
          {
            type: "text",
            text: `Deleted note "${id}".`,
          },
        ],
        structuredContent: { deleted: true, id },
      };
    },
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
