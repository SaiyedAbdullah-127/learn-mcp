Live MCP URL: `https://learn-mcp-step-08.abdullah-fde.workers.dev/mcp`  
Milestone 2 Defence Video: *(record <= 5 min walkthrough and paste link here)*

# Step 08: Semantic Search with pgvector — Notes

## What Was Built
- Enabled `pgvector` in Neon (`db/migrations/0005_pgvector_passages.sql`, applied live on Neon branch `step-08`) with 1,024-dimensional HNSW cosine index and forced RLS on `document_passages`.
- Used **Workers AI (`@cf/baai/bge-m3`)** via the `AI` binding for passage and query embeddings.
- Added `index_document` (line-numbered chunking) and `search_knowledge_base` (cites `[doc_id:Lstart-Lend]` and abstains when cosine similarity `< 0.65`).
- Added retrieval question set in `test/retrieval.test.ts`.
