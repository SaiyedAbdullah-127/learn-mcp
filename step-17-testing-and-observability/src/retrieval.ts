export const ABSTAIN_THRESHOLD = 0.50;
export const EMBEDDING_DIMENSIONS = 1024;

export interface Chunk {
  chunkIndex: number;
  lineStart: number;
  lineEnd: number;
  content: string;
}

export interface SearchHit {
  docId: string;
  title: string;
  lineStart: number;
  lineEnd: number;
  content: string;
  score: number;
  citation: string;
}

export type Embedder = (texts: string[]) => Promise<number[][]>;

/**
 * Split a document into overlapping line-numbered chunks so search results
 * can cite exact document IDs and line ranges.
 */
export function chunkByLines(
  text: string,
  maxLinesPerChunk = 8,
  overlapLines = 2,
): Chunk[] {
  const lines = text.split(/\r?\n/);
  const chunks: Chunk[] = [];
  let start = 0;
  let chunkIndex = 0;

  while (start < lines.length) {
    const end = Math.min(start + maxLinesPerChunk, lines.length);
    const content = lines.slice(start, end).join("\n").trim();
    if (content.length > 0) {
      chunks.push({
        chunkIndex,
        lineStart: start + 1,
        lineEnd: end,
        content,
      });
      chunkIndex++;
    }
    if (end >= lines.length) break;
    start = Math.max(start + 1, end - overlapLines);
  }

  return chunks;
}

export async function embedWithWorkersAi(
  ai: Ai,
  texts: string[],
): Promise<number[][]> {
  const response = (await ai.run("@cf/baai/bge-m3", {
    text: texts,
  })) as { data: number[][] };

  if (!response?.data || response.data.length !== texts.length) {
    throw new Error("Workers AI bge-m3 returned an unexpected embedding shape.");
  }
  return response.data;
}

export function formatVectorLiteral(vec: number[]): string {
  return `[${vec.map((n) => Number(n).toFixed(6)).join(",")}]`;
}
