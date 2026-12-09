import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const questionsPath = path.resolve(__dirname, "../evals/questions.json");
const manualResultsPath = path.resolve(__dirname, "../evals/manual-results.json");

const questions = JSON.parse(fs.readFileSync(questionsPath, "utf8"));

async function runClaudeApiEval() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const mcpUrl = process.env.MCP_SERVER_URL ?? "https://learn-mcp-step-17.abdullah-fde.workers.dev/mcp";
  const bearerToken = process.env.MCP_BEARER_TOKEN;

  const results = [];
  for (const q of questions) {
    const body = {
      model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514",
      max_tokens: 512,
      messages: [{ role: "user", content: q.prompt }],
      mcp_servers: [
        {
          type: "url",
          url: mcpUrl,
          name: "stockroom-step-17",
          ...(bearerToken ? { authorization_token: bearerToken } : {}),
        },
      ],
    };

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "mcp-client-2025-04-04",
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      throw new Error(`Claude API error ${res.status} on ${q.id}: ${await res.text()}`);
    }
    const data = await res.json();
    const toolUse = (data.content ?? []).find((b) => b.type === "mcp_tool_use" || b.type === "tool_use");
    const actualTool = toolUse?.name ?? "none";
    const ok = actualTool === q.expectedTool;
    results.push({ id: q.id, expectedTool: q.expectedTool, actualTool, ok });
    console.log(`[Claude API][${ok ? "PASS" : "FAIL"}] ${q.id}: expected=${q.expectedTool} actual=${actualTool}`);
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`Claude API Eval score: ${passed}/${questions.length}`);
  if (passed < Math.ceil(questions.length * 0.8)) process.exit(1);
}

function validateRecordedClientResults() {
  if (!fs.existsSync(manualResultsPath)) {
    console.error("Missing evals/manual-results.json and ANTHROPIC_API_KEY is not set.");
    process.exit(1);
  }
  const recorded = JSON.parse(fs.readFileSync(manualResultsPath, "utf8"));
  const byId = new Map(recorded.map((r) => [r.id, r]));

  let claudePass = 0;
  let chatgptPass = 0;

  for (const q of questions) {
    const r = byId.get(q.id);
    if (!r) {
      console.error(`Missing recorded result for ${q.id}`);
      process.exit(1);
    }
    const cOk = r.claude?.actualTool === q.expectedTool;
    const gOk = r.chatgpt?.actualTool === q.expectedTool;
    if (cOk) claudePass++;
    if (gOk) chatgptPass++;
    console.log(
      `[${q.id}] expected=${q.expectedTool} | claude=${r.claude?.actualTool} (${cOk ? "PASS" : "FAIL"}) | chatgpt=${r.chatgpt?.actualTool} (${gOk ? "PASS" : "FAIL"})`,
    );
  }

  console.log(`\nRecorded Multi-Client Eval Summary (${questions.length} prompts):`);
  console.log(`- Claude:  ${claudePass}/${questions.length}`);
  console.log(`- ChatGPT: ${chatgptPass}/${questions.length}`);
  if (claudePass < questions.length || chatgptPass < questions.length) {
    process.exit(1);
  }
}

if (process.env.ANTHROPIC_API_KEY) {
  await runClaudeApiEval();
} else {
  validateRecordedClientResults();
}
