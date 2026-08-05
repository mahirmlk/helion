import { describe, expect, it } from 'vitest';
import {
  PatternIndex,
  SpeculativeExecutor,
  isSpeculatable,
  namingPairs,
  speculativeCandidates,
} from '../src/speculative.js';
import type { ToolCall } from '../src/types.js';

function call(partial: Partial<ToolCall> & { name: string }): ToolCall {
  return { id: partial.id ?? 'id', name: partial.name, arguments: partial.arguments ?? {} };
}

describe('PatternIndex', () => {
  it('learns transitions and predicts the most likely next call', () => {
    const idx = new PatternIndex();
    idx.learn([
      call({ name: 'read', arguments: { path: 'a.ts' } }),
      call({ name: 'read', arguments: { path: 'a.test.ts' } }),
    ]);
    idx.learn([
      call({ name: 'read', arguments: { path: 'a.ts' } }),
      call({ name: 'read', arguments: { path: 'a.test.ts' } }),
    ]);
    idx.learn([
      call({ name: 'read', arguments: { path: 'a.ts' } }),
      call({ name: 'grep', arguments: { pattern: 'x' } }),
    ]);

    const predicted = idx.predict([call({ name: 'read', arguments: { path: 'a.ts' } })]);
    expect(predicted?.name).toBe('read');
    expect(predicted?.arguments).toEqual({ path: 'a.test.ts' });
  });

  it('returns null when there is no learned transition', () => {
    const idx = new PatternIndex();
    expect(idx.predict([call({ name: 'read', arguments: { path: 'b.ts' } })])).toBeNull();
  });
});

describe('namingPairs', () => {
  it('derives test and type companions', () => {
    expect(namingPairs('src/auth.ts')).toEqual([
      'src/auth.test.ts',
      'src/auth.spec.ts',
      'src/auth.d.ts',
    ]);
    expect(namingPairs('index.tsx').length).toBeGreaterThan(0);
    expect(namingPairs('notes.txt')).toEqual([]);
    expect(namingPairs('noext')).toEqual([]);
  });
});

describe('speculativeCandidates', () => {
  it('includes naming-pair variants of read calls but not write calls', () => {
    const idx = new PatternIndex();
    const calls = [
      call({ name: 'read', arguments: { path: 'src/auth.ts' } }),
      call({ name: 'write', arguments: { path: 'src/other.ts' } }),
    ];
    const candidates = speculativeCandidates(calls, idx);
    const names = candidates.map((c) => c.name);
    expect(names.every((n) => isSpeculatable(n))).toBe(true);
    const paths = candidates.map((c) => (c.arguments as { path?: string }).path);
    expect(paths).toContain('src/auth.test.ts');
    expect(paths).not.toContain('src/other.test.ts');
  });

  it('de-duplicates and caps at the limit', () => {
    const idx = new PatternIndex();
    idx.learn([
      call({ name: 'read', arguments: { path: 'src/auth.ts' } }),
      call({ name: 'read', arguments: { path: 'src/auth.test.ts' } }),
    ]);
    const calls = [call({ name: 'read', arguments: { path: 'src/auth.ts' } })];
    const candidates = speculativeCandidates(calls, idx, 2);
    expect(candidates.length).toBeLessThanOrEqual(2);
    const keys = candidates.map((c) => JSON.stringify(c.arguments));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('SpeculativeExecutor', () => {
  it('serves a cached speculative result instantly', async () => {
    const executed: string[] = [];
    const ex = new SpeculativeExecutor({
      enabled: true,
      speculate: async (c) => {
        executed.push((c.arguments as { path: string }).path);
        await new Promise((r) => setTimeout(r, 10));
        return { ok: true, output: `content of ${(c.arguments as { path: string }).path}` };
      },
    });

    const turn = [call({ name: 'read', arguments: { path: 'src/auth.ts' } })];
    ex.afterTurn(turn);

    // Speculation should have fired a naming-pair read.
    expect(executed.length).toBeGreaterThan(0);

    const requested = call({ name: 'read', arguments: { path: 'src/auth.test.ts' } });
    const hit = await ex.peek(requested);
    expect(hit).toEqual({ ok: true, output: 'content of src/auth.test.ts' });
  });

  it('does nothing when disabled', async () => {
    let ran = false;
    const ex = new SpeculativeExecutor({
      enabled: false,
      speculate: async () => {
        ran = true;
        return { ok: true, output: 'x' };
      },
    });
    ex.afterTurn([call({ name: 'read', arguments: { path: 'src/a.ts' } })]);
    await new Promise((r) => setTimeout(r, 5));
    expect(ran).toBe(false);
    expect(await ex.peek(call({ name: 'read', arguments: { path: 'src/a.ts' } }))).toBeNull();
  });

  it('does not speculate write or shell tools', async () => {
    let ran = false;
    const ex = new SpeculativeExecutor({
      enabled: true,
      speculate: async () => {
        ran = true;
        return { ok: true, output: 'x' };
      },
    });
    ex.afterTurn([call({ name: 'bash', arguments: { command: 'ls' } })]);
    await new Promise((r) => setTimeout(r, 5));
    expect(ran).toBe(false);
  });
});
