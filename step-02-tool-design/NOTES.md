Live MCP URL: `https://learn-mcp-step-02.abdullah-fde.workers.dev/mcp`

# Step 02: Designing Good Tools — Notes

## What Was Built
- Replaced the demo tools with a Stockroom account notes toolset backed by **Cloudflare Workers KV** (`NOTES` binding):
  - `list_notes` (`readOnlyHint: true`): lists notes with optional `tag`, `category` enum, and `limit`.
  - `get_note` (`readOnlyHint: true`): fetches a single note by exact ID.
  - `create_note`: validates `title`, `body`, `category` enum, and `tags` with Zod 4 and persists to KV.
  - `delete_note` (`destructiveHint: true`): permanently deletes a note by ID.
- All tools return `structuredContent` alongside a human-readable text summary and recoverable `isError: true` errors.

## Why Workers KV Instead of Module Memory
Cloudflare runs multiple Worker isolates across edge locations. Anything stored in a module-level `Map` or array vanishes when isolates scale down or when the next request hits a different isolate. Workers KV is readable from every isolate.

## Good vs Bad Tool Design (`src/bad-tool-example.ts`)
- **Bad (`do_note`):** Combines read/write/delete into one vague tool name, omits descriptions, uses loose `Record<string, unknown>` parameters, lacks `readOnlyHint`/`destructiveHint` annotations, and throws opaque exceptions.
- **Good (`list_notes`, `get_note`, `create_note`, `delete_note`):** Split by action with clear intent descriptions, tight Zod constraints, accurate annotations so Claude/ChatGPT can prompt safely before destructive calls, and actionable error messages (`"Call list_notes to see available note IDs."`).

## Setup & Verification
1. Before deploying to Cloudflare, create a real KV namespace:
   ```bash
   npx wrangler kv namespace create NOTES
   ```
   Copy the generated `id` into `wrangler.jsonc`.
2. Run typecheck and tests locally:
   ```bash
   cd step-02-tool-design
   npm install
   npm run typecheck
   npm test
   ```

## Reflections

- **What I learned:** Tool names, descriptions, and strict Zod schemas act as the model's API contract, and Workers KV works well for simple note reads.
- **What was hard and how I got past it:** Returning structured content alongside recoverable errors instead of throwing opaque exceptions.
- **What I will learn next on my own:** How MCP Resources and Prompts complement tools in Step 3.
