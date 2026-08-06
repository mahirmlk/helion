// In-memory vector index for dense (embedding) retrieval.
//
// A pure-TypeScript flat index: every vector is stored normalized, and a query
// is answered by a single pass of dot products (exact k-nearest neighbours).
// This is deliberately dependency-free — no native HNSW addon — so it builds
// and runs anywhere Bun does. The `VectorIndex` surface matches what a C++
// HNSW implementation (e.g. `hnswlib-node`) exposes, so it can be swapped in
// later without changing callers: `add(id, vector)` + `query(vector, k)`.

export function dotProduct(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

/** Cosine similarity; zero vectors score 0 against everything. */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const denom = Math.sqrt(dotProduct(a, a) * dotProduct(b, b));
  return denom === 0 ? 0 : dotProduct(a, b) / denom;
}

export function normalizeVector(v: readonly number[]): number[] {
  const len = Math.sqrt(dotProduct(v, v));
  if (len === 0) return v.slice();
  return v.map((x) => x / len);
}

export type VectorHit = { id: string; score: number };

export class VectorIndex {
  private readonly ids: string[] = [];
  private readonly vectors: number[][] = [];

  get size(): number {
    return this.ids.length;
  }

  add(id: string, vector: readonly number[]): void {
    if (id.length === 0) throw new Error('VectorIndex id must be non-empty');
    this.ids.push(id);
    this.vectors.push(normalizeVector(vector));
  }

  /** Exact k-NN over cosine similarity, descending. */
  query(vector: readonly number[], topK = 8): VectorHit[] {
    const q = normalizeVector(vector);
    const scored: Array<{ id: string; score: number }> = [];
    const n = this.vectors.length;
    for (let i = 0; i < n; i++) {
      scored.push({ id: this.ids[i]!, score: dotProduct(q, this.vectors[i]!) });
    }
    scored.sort((a, b) => b.score - a.score);
    if (scored.length <= topK) return scored;
    return scored.slice(0, topK);
  }

  serialize(): string {
    return JSON.stringify({ ids: this.ids, vectors: this.vectors });
  }

  static deserialize(json: string): VectorIndex {
    const data = JSON.parse(json) as { ids?: string[]; vectors?: number[][] };
    const index = new VectorIndex();
    for (let i = 0; i < (data.ids ?? []).length; i++) {
      index.add(data.ids![i]!, data.vectors?.[i] ?? []);
    }
    return index;
  }
}
