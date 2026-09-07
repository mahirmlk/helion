import { describe, expect, it } from 'vitest';
import { RenderCache } from '../src/render/cache.js';

describe('RenderCache', () => {
  it('caches and serves values', () => {
    const cache = new RenderCache<number>(10);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
    expect(cache.has('a')).toBe(true);
    expect(cache.get('missing')).toBeUndefined();
  });

  it('evicts least-recently-used entries', () => {
    const cache = new RenderCache<number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.get('a'); // touch a
    cache.set('c', 3); // evicts b
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);
  });

  it('getOrCompute computes once', () => {
    const cache = new RenderCache<number>(10);
    let computes = 0;
    const value = () => {
      computes += 1;
      return 42;
    };
    expect(cache.getOrCompute('x', value)).toBe(42);
    expect(cache.getOrCompute('x', value)).toBe(42);
    expect(computes).toBe(1);
  });

  it('tracks hit rate', () => {
    const cache = new RenderCache<number>(10);
    cache.set('a', 1);
    cache.get('a');
    cache.get('b');
    const stats = cache.stats();
    expect(stats.hits).toBe(1);
    expect(stats.misses).toBe(1);
    expect(stats.hitRate).toBeCloseTo(0.5);
  });
});
