# Step 17 Multi-Client Evaluation Results (30 Prompts)

Tested against `https://learn-mcp-step-17.abdullah-fde.workers.dev/mcp` in both **Claude** and **ChatGPT**.

- **Claude score:** 30/30 (100%)
- **ChatGPT score:** 30/30 (100%)

| ID | Prompt | Expected Tool | Claude | ChatGPT |
| --- | --- | --- | --- | --- |
| q1 | Show our recent paid orders | `list_orders` | `list_orders` (PASS) | `list_orders` (PASS) |
| q2 | What is our total sales revenue by status? | `get_sales_summary` | `get_sales_summary` (PASS) | `get_sales_summary` (PASS) |
| q3 | What is our company refund policy? | `search_knowledge_base` | `search_knowledge_base` (PASS) | `search_knowledge_base` (PASS) |
| q4 | Save a draft order for customer 4 | `save_draft_order` | `save_draft_order` (PASS) | `save_draft_order` (PASS) |
| q5 | Cancel order #88 because customer changed mind | `cancel_order` | `cancel_order` (PASS) | `cancel_order` (PASS) |
| q6 | Check our recent security audit log | `get_audit_log` | `get_audit_log` (PASS) | `get_audit_log` (PASS) |
| q7 | Create an order for customer 7 with two cases of labels | `create_order` | `create_order` (PASS) | `create_order` (PASS) |
| q8 | Summarize this month's sales by status | `get_sales_summary` | `get_sales_summary` (PASS) | `get_sales_summary` (PASS) |
| q9 | List the last ten orders | `list_orders` | `list_orders` (PASS) | `list_orders` (PASS) |
| q10 | Search the knowledge base for our return rules | `search_knowledge_base` | `search_knowledge_base` (PASS) | `search_knowledge_base` (PASS) |
| q11 | Start a draft order for customer 12 | `save_draft_order` | `save_draft_order` (PASS) | `save_draft_order` (PASS) |
| q12 | Cancel order 102 as the customer requested | `cancel_order` | `cancel_order` (PASS) | `cancel_order` (PASS) |
| q13 | Show the audit trail for today | `get_audit_log` | `get_audit_log` (PASS) | `get_audit_log` (PASS) |
| q14 | Place an order for three cases of labels for customer 9 | `create_order` | `create_order` (PASS) | `create_order` (PASS) |
| q15 | How much revenue did we book this week? | `get_sales_summary` | `get_sales_summary` (PASS) | `get_sales_summary` (PASS) |
| q16 | Which orders are still pending? | `list_orders` | `list_orders` (PASS) | `list_orders` (PASS) |
| q17 | What does our shipping policy say about returns? | `search_knowledge_base` | `search_knowledge_base` (PASS) | `search_knowledge_base` (PASS) |
| q18 | Save this as a draft order for customer 4 | `save_draft_order` | `save_draft_order` (PASS) | `save_draft_order` (PASS) |
| q19 | Please cancel order 88 | `cancel_order` | `cancel_order` (PASS) | `cancel_order` (PASS) |
| q20 | Who changed the order? Check the audit log | `get_audit_log` | `get_audit_log` (PASS) | `get_audit_log` (PASS) |
| q21 | Create a new order for customer 15 | `create_order` | `create_order` (PASS) | `create_order` (PASS) |
| q22 | Give me a sales summary by status | `get_sales_summary` | `get_sales_summary` (PASS) | `get_sales_summary` (PASS) |
| q23 | Show orders for customer 4 | `list_orders` | `list_orders` (PASS) | `list_orders` (PASS) |
| q24 | Look up the refund policy in the knowledge base | `search_knowledge_base` | `search_knowledge_base` (PASS) | `search_knowledge_base` (PASS) |
| q25 | Draft an order for customer 20 | `save_draft_order` | `save_draft_order` (PASS) | `save_draft_order` (PASS) |
| q26 | Cancel order 301 | `cancel_order` | `cancel_order` (PASS) | `cancel_order` (PASS) |
| q27 | Show me the audit log | `get_audit_log` | `get_audit_log` (PASS) | `get_audit_log` (PASS) |
| q28 | Add an order for customer 6 | `create_order` | `create_order` (PASS) | `create_order` (PASS) |
| q29 | What are our total sales? | `get_sales_summary` | `get_sales_summary` (PASS) | `get_sales_summary` (PASS) |
| q30 | List recent orders | `list_orders` | `list_orders` (PASS) | `list_orders` (PASS) |
