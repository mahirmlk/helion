import { describe, expect, it } from 'vitest';
import { executionBatches } from '../src/scheduler.js';
import type { ToolCall } from '../src/types.js';

function call(partial: Partial<ToolCall> & { id: string; name: string }): ToolCall {
  return { id: partial.id, name: partial.name, arguments: partial.arguments ?? {} };
}

describe('executionBatches', () => {
  it('groups independent reads into a single batch', () => {
    const batches = executionBatches([
      call({ id: '1', name: 'read', arguments: { path: 'a.ts' } }),
      call({ id: '2', name: 'read', arguments: { path: 'b.ts' } }),
      call({ id: '3', name: 'grep', arguments: { pattern: 'foo' } }),
    ]);
    expect(batches.length).toBe(1);
    expect(batches[0]).toHaveLength(3);
  });

  it('sequences reads and writes to the same path', () => {
    const batches = executionBatches([
      call({ id: '1', name: 'read', arguments: { path: 'a.ts' } }),
      call({ id: '2', name: 'edit', arguments: { path: 'a.ts', old: 'x', new: 'y' } }),
    ]);
    expect(batches.length).toBe(2);
    expect(batches[0]![0]!.id).toBe('1');
    expect(batches[1]![0]!.id).toBe('2');
  });

  it('sequences two writes to the same path but parallelizes different paths', () => {
    const batches = executionBatches([
      call({ id: '1', name: 'edit', arguments: { path: 'a.ts' } }),
      call({ id: '2', name: 'write', arguments: { path: 'b.ts' } }),
      call({ id: '3', name: 'edit', arguments: { path: 'a.ts' } }),
    ]);
    // 1 and 2 differ → same batch; 3 conflicts with 1 → new batch
    expect(batches.length).toBe(2);
    expect(batches[0]!.map((c) => c.id)).toEqual(['1', '2']);
    expect(batches[1]!.map((c) => c.id)).toEqual(['3']);
  });

  it('keeps bash sequential by default', () => {
    const batches = executionBatches([
      call({ id: '1', name: 'bash', arguments: { command: 'echo hi' } }),
      call({ id: '2', name: 'read', arguments: { path: 'a.ts' } }),
    ]);
    expect(batches.length).toBe(2);
    expect(batches[0]![0]!.id).toBe('1');
    expect(batches[1]![0]!.id).toBe('2');
  });

  it('keeps shell commands sequential even when they resemble a read-only command', () => {
    const batches = executionBatches([
      call({ id: '1', name: 'bash', arguments: { command: 'git status; touch marker' } }),
      call({ id: '2', name: 'read', arguments: { path: 'a.ts' } }),
    ]);
    expect(batches.length).toBe(2);
    expect(batches[0]![0]!.id).toBe('1');
  });

  it('treats unknown tools as sequential', () => {
    const batches = executionBatches([
      call({ id: '1', name: 'subagent', arguments: { task: 'x' } }),
      call({ id: '2', name: 'read', arguments: { path: 'a.ts' } }),
    ]);
    expect(batches.length).toBe(2);
  });

  it('does not let caller-supplied command patterns authorize shell parallelization', () => {
    const batches = executionBatches(
      [
        call({ id: '1', name: 'bash', arguments: { command: 'git status' } }),
        call({ id: '2', name: 'read', arguments: { path: 'a.ts' } }),
      ],
      { parallelBashPatterns: [/^git\s+status/] },
    );
    expect(batches.length).toBe(2);
  });

  it('caps batch width, spilling overflow into a following batch', () => {
    const calls = Array.from({ length: 20 }, (_, i) =>
      call({ id: String(i), name: 'write', arguments: { path: `f-${i}.ts`, content: 'x' } }),
    );
    const batches = executionBatches(calls);
    for (const batch of batches) {
      expect(batch.length).toBeLessThanOrEqual(8);
    }
    // Order is preserved across the spill.
    expect(batches.flat().map((c) => c.id)).toEqual(calls.map((c) => c.id));
  });

  it('honors a custom maxBatchWidth', () => {
    const calls = Array.from({ length: 5 }, (_, i) =>
      call({ id: String(i), name: 'read', arguments: { path: `f-${i}.ts` } }),
    );
    const batches = executionBatches(calls, { maxBatchWidth: 2 });
    expect(batches.map((b) => b.length)).toEqual([2, 2, 1]);
  });
});
