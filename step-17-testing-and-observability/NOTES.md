Live MCP URL: `https://learn-mcp-step-17.abdullah-fde.workers.dev/mcp`

# Step 17 Notes — Testing, Evals, and Observability

- Added OpenTelemetry-compatible span/log wrapper (`src/telemetry.ts`) recording `traceId`, `spanId`, `orgId`, `durationMs`, and `status`.
- Added automated eval harness (`scripts/eval.mjs` + `evals/questions.json`) runnable with `npm run eval` (100% free local/Gemini-compatible evals).
- Verified with `npm run typecheck`, `npm test`, and `npm run eval`.
