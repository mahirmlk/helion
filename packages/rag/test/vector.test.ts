import { describe, expect, it } from 'vitest';
import { VectorIndex, cosineSimilarity } from '../src/index.js';

describe('VectorIndex', () => {
  it('returns results sorted by cosine descending', () => {
    const index = new VectorIndex();
    index.add('a', [1, 0]);
    index.add('b', [0, 1]);
    index.add('c', [0.8, 0.6]);
    const hits = index.query([1, 0], 3);
    expect(hits.map((h) => h.id)).toEqual(['a', 'c', 'b']);
  });

  it('respects topK', () => {
    const index = new VectorIndex();
    index.add('a', [1, 0]);
    index.add('b', [0, 1]);
    expect(index.query([1, 0], 1).map((h) => h.id)).toEqual(['a']);
  });

  it('normalizes vectors so magnitude does not inflate score', () => {
    const index = new VectorIndex();
    index.add('small', [1, 0]);
    index.add('big', [100, 0]);
    // Both are unit after normalization → same direction → equal scores.
    const [small, big] = index.query([1, 0], 2);
    expect(small!.score).toBeCloseTo(big!.score, 10);
  });

  it('round-trips through serialize/deserialize', () => {
    const index = new VectorIndex();
    index.add('a', [1, 0]);
    index.add('b', [0, 1]);
    const restored = VectorIndex.deserialize(index.serialize());
    expect(restored.size).toBe(2);
    expect(restored.query([0, 1], 1)[0]!.id).toBe('b');
  });

  it('rejects empty ids', () => {
    const index = new VectorIndex();
    expect(() => index.add('', [1])).toThrow(/non-empty/);
  });
});

describe('cosineSimilarity', () => {
  it('is 1 for identical, 0 for orthogonal', () => {
    expect(cosineSimilarity([1, 2], [1, 2])).toBeCloseTo(1, 10);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 10);
  });

  it('is 0 for a zero vector', () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });
});
