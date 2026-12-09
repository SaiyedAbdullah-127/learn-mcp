Live MCP URL: `https://learn-mcp-step-08.abdullah-fde.workers.dev/mcp`  
Project defence: see the section at the end of these notes.

# Step 08: Semantic Search with pgvector — Notes

## What Was Built
- Enabled `pgvector` in Neon (`db/migrations/0005_pgvector_passages.sql`, applied live on Neon branch `step-08`) with 1,024-dimensional HNSW cosine index and forced RLS on `document_passages`.
- Used **Workers AI (`@cf/baai/bge-m3`)** via the `AI` binding for passage and query embeddings.
- Added `index_document` (line-numbered chunking) and `search_knowledge_base` (cites `[doc_id:Lstart-Lend]` and abstains when cosine similarity `< 0.65`).
- Added retrieval question set in `test/retrieval.test.ts`.

## Project defence

- Defence video: *(record up to five minutes, upload it, and paste the link here)*
- One tool explained end to end: `search_knowledge_base` — embed the query, rank passages, cite document and line, abstain below the threshold.
- One tenant-isolation decision: `document_passages` carries `org_id` and forced RLS, and the transaction sets `app.tenant_id` before the vector query.
- One change you made: *(describe one change from the first draft and why)*

## Reflections

- **What I learned:** Storing `vector(1024)` `bge-m3` embeddings in the same RLS-protected Neon tables and abstaining below a similarity threshold.
- **What was hard and how I got past it:** Maintaining a retrieval eval set and cross-tenant isolation tests side by side.
- **What I will learn next on my own:** Rendering interactive React widgets inside Claude and ChatGPT via MCP Apps in Step 9.
