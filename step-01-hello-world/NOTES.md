Live MCP URL: `https://learn-mcp-step-01.abdullah-fde.workers.dev/mcp`

# Step 01: Hello World — Notes

## What Was Built
- A stateless remote MCP server on Cloudflare Workers (`learn-mcp-step-01`) exposed over Streamable HTTP at `/mcp`.
- Uses Cloudflare's `createMcpHandler` (`agents/mcp/server`) with `@modelcontextprotocol/server` (MCP SDK v2) and Zod 4 input/output schemas.
- Exposes two read-only tools:
  - `greet`: returns a Stockroom greeting for a given `name`.
  - `get_time`: returns ISO-8601 and formatted time for an optional IANA `timezone` (with recoverable error handling for invalid timezones).

## Why `McpServer` Is Created Inside the Factory
If a single `McpServer` instance were created once at module level and shared across requests, concurrent requests on the same Worker isolate could overwrite or cross-contaminate transport state, request contexts, or auth props. Creating a fresh `McpServer` inside the `createMcpHandler` factory on every request guarantees strict request isolation.

## How to Run, Test, and Deploy

```bash
cd step-01-hello-world
npm install
npm run typecheck   # wrangler types && tsc (TypeScript 7, noEmit)
npm test            # Vitest + @cloudflare/vitest-pool-workers (20-request concurrency test)
npm run dev         # Start local server at http://localhost:8787/mcp
```

### Inspect Locally
With `npm run dev` running in one terminal, open the MCP Inspector in another:
```bash
npx @modelcontextprotocol/inspector
```
Connect to `http://localhost:8787/mcp` (Streamable HTTP) and test `greet` and `get_time`.

### Deploy to Cloudflare
```bash
npx wrangler login
npm run deploy
```
After deployment, copy the printed `*.workers.dev` URL, append `/mcp`, and update the top line of this `NOTES.md`.

## Reflections

- **What I learned:** How `createMcpHandler` exposes a stateless `/mcp` Streamable HTTP endpoint on Cloudflare Workers.
- **What was hard and how I got past it:** Getting the first remote URL connected in both Claude and ChatGPT without relying on deprecated HTTP+SSE transport.
- **What I will learn next on my own:** Designing tight Zod input schemas and clear tool annotations in Step 2.
