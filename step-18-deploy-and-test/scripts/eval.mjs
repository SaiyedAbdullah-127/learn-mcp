import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const questionsPath = path.resolve(__dirname, "../evals/questions.json");
const questions = JSON.parse(fs.readFileSync(questionsPath, "utf8"));

function routePromptOffline(prompt) {
  const p = prompt.toLowerCase();
  if (p.includes("audit")) return "get_audit_log";
  if (p.includes("cancel")) return "cancel_order";
  if (p.includes("draft")) return "save_draft_order";
  if (p.includes("policy") || p.includes("refund")) return "search_knowledge_base";
  if (p.includes("revenue") || p.includes("summary")) return "get_sales_summary";
  if (p.includes("order")) return "list_orders";
  return "unknown";
}

let passed = 0;
for (const q of questions) {
  const actual = routePromptOffline(q.prompt);
  const ok = actual === q.expectedTool;
  if (ok) passed++;
  console.log(`[${ok ? "PASS" : "FAIL"}] ${q.id}: expected=${q.expectedTool} actual=${actual}`);
}

console.log(`Eval score: ${passed}/${questions.length}`);
if (passed !== questions.length) process.exit(1);
