Live MCP URL: `https://learn-mcp-step-03.abdullah-fde.workers.dev/mcp`

# Step 03: Resources and Prompts — Notes

## What Was Built
- Added **MCP Resources** via `ResourceTemplate("note://{id}", ...)`:
  - `resources/list` exposes each KV note as `note://<id>`.
  - `resources/read` returns the formatted note content or `ResourceNotFoundError` if missing.
  - `create_note` and `delete_note` emit `resources/list_changed` notifications.
- Added one **MCP Prompt** (`summarize_notes`, optional `tag` argument) that instructs the model to gather notes and group action items.

## Tool vs Resource vs Prompt Breakdown
| Feature | Primitive | Who Controls It | Why |
| :--- | :--- | :--- | :--- |
| `create_note`, `delete_note`, `list_notes`, `get_note` | **Tool** | Model | Model decides when to search, create, or delete records during a task. |
| `note://{id}` | **Resource** | User / Host App | Fixed-URI reference data that a user explicitly attaches to context. |
| `summarize_notes` | **Prompt** | User | Reusable slash-menu starter template triggered intentionally by the user. |

## Why List-Changed Notifications Only Reach Active Streams
In a stateless Cloudflare Worker, `sendResourceListChanged()` only reaches clients that currently hold an open `subscriptions/listen` or SSE stream on the exact same handler instance. That is acceptable here because clients also refresh `resources/list` on demand.

## Why Prompts Are Rare Today vs Skills (Step 10)
MCP Prompts require the user to pick them manually from a menu. **Skills over MCP** (`skill://` resources, introduced in Step 10) let the model discover and load company procedures automatically when needed, working consistently across clients.

## Reflections

- **What I learned:** How read-only MCP Resources (`uri`) and reusable Prompts fit alongside tools on the same Worker.
- **What was hard and how I got past it:** Keeping resource URIs deterministic and separating read-only reference data from mutating tool calls.
- **What I will learn next on my own:** Securing `/mcp` with Better Auth OAuth and per-company organizations in Step 4.
