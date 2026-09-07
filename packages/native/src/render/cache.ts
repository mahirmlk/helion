// Render cache — avoids recomputing expensive layout / formatting.
//
// Keys are content fingerprints (see `rowHash`/`fnv1a` in unicode.ts). Values
// are the precomputed render for a block: wrapped text, ANSI-formatted rows or
// parsed component trees. An LRU cap bounds memory on long-running sessions.

export class RenderCache<T> {
  private readonly cap: number;
  private readonly map = new Map<string, { value: T; touched: number }>();
  private clock = 0;
  hits = 0;
  misses = 0;
  evictions = 0;

  readonly capacity: number;

  constructor(capacity = 512) {
    this.cap = Math.max(1, Math.floor(capacity));
    this.capacity = this.cap;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  get(key: string): T | undefined {
    const entry = this.map.get(key);
    if (entry === undefined) {
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    entry.touched = ++this.clock;
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.map.size >= this.cap && !this.map.has(key)) {
      // Evict the least-recently-touched entry.
      let oldestKey: string | undefined;
      let oldestTouch = Number.POSITIVE_INFINITY;
      for (const [k, e] of this.map) {
        if (e.touched < oldestTouch) {
          oldestTouch = e.touched;
          oldestKey = k;
        }
      }
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
        this.evictions += 1;
      }
    }
    this.map.set(key, { value, touched: ++this.clock });
  }

  getOrCompute(key: string, compute: () => T): T {
    const existing = this.get(key);
    if (existing !== undefined) return existing;
    const value = compute();
    this.set(key, value);
    return value;
  }

  size(): number {
    return this.map.size;
  }

  stats(): { hits: number; misses: number; evictions: number; size: number; hitRate: number } {
    const total = this.hits + this.misses;
    const hitRate = total === 0 ? 0 : this.hits / total;
    return {
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      size: this.size(),
      hitRate,
    };
  }

  clear(): void {
    this.map.clear();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }
}
