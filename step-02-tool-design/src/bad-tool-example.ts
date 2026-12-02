import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/**
 * Deliberately poorly designed tool kept for Step 02 comparison only.
 * Not registered in production.
 *
 * Anti-patterns demonstrated:
 * 1. Vague name ("do_note") that merges read/write/delete into one ambiguous verb.
 * 2. Missing description: the model has to guess when to call it.
 * 3. Loose schema (z.any() / unvalidated action string, no length limits).
 * 4. Missing annotations (destructiveHint/readOnlyHint omitted, so hosts cannot gate deletions).
 * 5. Opaque thrown Error instead of a recoverable isError response.
 */
export function registerBadToolExample(server: McpServer): void {
  server.registerTool(
    "do_note",
    {
      inputSchema: z.object({
        action: z.string(),
        data: z.record(z.string(), z.unknown()).optional(),
      }),
    },
    async ({ action, data }) => {
      if (action === "delete" && !data?.id) {
        throw new Error("bad input");
      }
      return {
        content: [{ type: "text", text: "ok" }],
      };
    },
  );
}
