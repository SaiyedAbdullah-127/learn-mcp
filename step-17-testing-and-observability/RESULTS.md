# Eval and Test Results

Run on 2026-12-02 in `step-17-testing-and-observability`.

## Offline tool-selection eval

```text
$ npm run eval
...
Eval score: 30/30
```

The set is `evals/questions.json`: 30 prompts across `list_orders`, `get_sales_summary`, `search_knowledge_base`, `save_draft_order`, `cancel_order`, `get_audit_log` and `create_order`. The harness is deterministic and offline: it checks that the router selects the expected tool, not that a live model does. A live Claude and ChatGPT pass is still required before a release.

## Unit and integration tests

```text
$ npm test
Test Files  10 passed (10)
     Tests  17 passed (17)
```

The suite covers tenant isolation, draft orders, events, tasks, workflows, skills, security confirmations, queues, retrieval and the MCP handler.

## Type check

```text
$ npm run typecheck
# wrangler types && tsc
# exit 0
```

## Live client pass

- [ ] claude.ai
- [ ] Claude Desktop
- [ ] ChatGPT Plugins

Record the date, the prompt used and the result for each client in `NOTES.md`. Do not mark this section complete from the offline eval alone.
