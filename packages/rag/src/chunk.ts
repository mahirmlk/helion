// Line-based chunking for the retrieval layer.
//
// Splits a file's content into fixed-line chunks with a sliding overlap so a
// symbol that straddles a chunk boundary is still indexed in full. `startLine`
// / `endLine` are 1-based and point back into the original file, so a retrieved
// chunk can be shown to the user with a real location.

export type Chunk = {
  path: string;
  startLine: number;
  endLine: number;
  text: string;
  /** Relevance score from the retrieval ranking (set on retrieval, not on indexing). */
  score?: number;
};

export type ChunkOptions = {
  /** Number of lines per chunk. Default 60. */
  chunkLines?: number;
  /** Number of overlapping lines between consecutive chunks. Default 15. */
  overlapLines?: number;
};

export function chunkText(path: string, text: string, options: ChunkOptions = {}): Chunk[] {
  if (text.length === 0) return [];
  const chunkLines = Math.max(1, options.chunkLines ?? 60);
  const overlap = Math.min(Math.max(0, options.overlapLines ?? 15), chunkLines - 1);
  const lines = text.split(/\r?\n/);
  if (lines.length === 0) return [];
  const step = chunkLines - overlap;
  const chunks: Chunk[] = [];
  for (let start = 0; start < lines.length; start += step) {
    const end = Math.min(start + chunkLines, lines.length);
    chunks.push({
      path,
      startLine: start + 1,
      endLine: end,
      text: lines.slice(start, end).join('\n'),
    });
    if (end === lines.length) break;
  }
  return chunks;
}
