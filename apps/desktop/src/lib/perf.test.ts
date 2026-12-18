import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadPersistedPerf, perfMark, perfReset, perfSnapshot, perfSpan } from './perf.js';

beforeEach(() => {
  window.localStorage.clear();
  perfReset();
});

afterEach(() => perfReset());

describe('perf instrumentation', () => {
  it('records a span with only name and durations', () => {
    perfMark('start');
    perfSpan('startup', 'start');
    const spans = perfSnapshot();
    expect(spans).toHaveLength(1);
    expect(spans[0]?.name).toBe('startup');
    expect(spans[0]?.durationMs).toBeGreaterThanOrEqual(0);
    expect(Object.keys(spans[0] as object).sort()).toEqual(['at', 'durationMs', 'name', 'startMs']);
    const persisted = window.localStorage.getItem('helion.perf.v1') ?? '';
    expect(persisted).not.toContain('prompt');
    expect(persisted).not.toContain('delta');
  });

  it('is a no-op for a missing mark', () => {
    perfSpan('never', 'missing-mark');
    expect(perfSnapshot()).toHaveLength(0);
  });

  it('keeps the in-memory ring bounded', () => {
    for (let i = 0; i < 300; i += 1) {
      perfMark(`m${i}`);
      perfSpan(`s${i}`, `m${i}`);
    }
    expect(perfSnapshot().length).toBeLessThanOrEqual(120);
  });

  it('persists a capped, validated tail readable after restart', () => {
    for (let i = 0; i < 80; i += 1) {
      perfMark('tick');
      perfSpan(`span-${i}`, 'tick');
    }
    const loaded = loadPersistedPerf();
    expect(loaded.length).toBeLessThanOrEqual(50);
    expect(loaded[loaded.length - 1]?.name).toBe('span-79');
  });

  it('drops malformed persisted data', () => {
    window.localStorage.setItem('helion.perf.v1', JSON.stringify([{ nope: true }, 'junk', 42]));
    expect(loadPersistedPerf()).toEqual([]);
    window.localStorage.setItem('helion.perf.v1', '{not json');
    expect(loadPersistedPerf()).toEqual([]);
  });
});
