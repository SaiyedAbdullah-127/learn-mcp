import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const questions = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../evals/questions.json"), "utf8"),
);

function routePrompt(prompt) {
  const p = prompt.toLowerCase();
  if (p.includes("billing") || p.includes("quota") || p.includes("plan") || p.includes("usage") || p.includes("tool calls")) {
    return "get_billing_status";
  }
  if (p.includes("seed") || p.includes("load the demo")) return "seed_demo_inventory";
  if (p.includes("status") || p.includes("check the purchase order approval task")) {
    return "get_po_task";
  }
  if (p.includes("start") || p.includes("begin") || p.includes("approval")) {
    return "create_po_approval_task";
  }
  if (p.includes("adjust") || p.includes("set stock") || p.includes("increase") || p.includes("reduce")) {
    return "adjust_stock";
  }
  if (p.includes("find") || p.includes("catalog") || p.includes("search") || p.includes("look up")) {
    return "search_catalog";
  }
  if (p.includes("stock") || p.includes("warehouse") || p.includes("inventory") || p.includes("running low") || p.includes("reorder point")) {
    return "list_inventory";
  }
  return "unknown";
}

let passed = 0;
for (const q of questions) {
  const actual = routePrompt(q.prompt);
  const ok = actual === q.expectedTool;
  if (ok) passed++;
  console.log(`[${ok ? "PASS" : "FAIL"}] ${q.id}: expected=${q.expectedTool} actual=${actual}`);
}

console.log(`Capstone eval score: ${passed}/${questions.length}`);
if (passed !== questions.length) process.exit(1);
