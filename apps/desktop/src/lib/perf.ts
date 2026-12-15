import { loadJson, saveJson } from './persist.js';

/**
 * Local, bounded startup/streaming instrumentation (HELION_SHIP §5).
 *
 * Only milestone names and monotonic durations are recorded — never
 * prompt text, message content, or tool arguments. Spans are kept in a
 * capped in-memory ring and the last few are persisted locally so a
 * restart can show the previous launch's timings. Durations use
 * `performance.now()` per process; spans are never correlated across
 * processes.
 */
export type PerfSpan = {
  name: string;
  startMs: number;
  durationMs: number;
  at: number;
};

const MAX_SPANS = 120;
const MAX_PERSISTED = 50;
const PERF_STORAGE_KEY = 'helion.perf.v1';

let spans: PerfSpan[] = [];
const marks = new Map<string, number>();

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function pushSpan(span: PerfSpan): void {
  spans.push(span);
  if (spans.length > MAX_SPANS) spans.splice(0, spans.length - MAX_SPANS);
  try {
    saveJson(PERF_STORAGE_KEY, spans.slice(-MAX_PERSISTED));
  } catch {
    // Storage is best-effort; instrumentation must never break the app.
  }
}

export function perfMark(name: string): void {
  marks.set(name, now());
}

/** Record the duration since a named mark. No-op when the mark is absent. */
export function perfSpan(name: string, fromMark: string): void {
  const start = marks.get(fromMark);
  if (start === undefined) return;
  const end = now();
  pushSpan({
    name,
    startMs: Math.round(start * 100) / 100,
    durationMs: Math.round((end - start) * 100) / 100,
    at: Date.now(),
  });
}

export function perfSnapshot(): PerfSpan[] {
  return spans.slice();
}

export function perfReset(): void {
  spans = [];
  marks.clear();
}

function isPerfSpan(value: unknown): value is PerfSpan {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.name === 'string' &&
    typeof record.startMs === 'number' &&
    typeof record.durationMs === 'number' &&
    typeof record.at === 'number'
  );
}

/** Spans persisted by the previous run (validated, capped). */
export function loadPersistedPerf(): PerfSpan[] {
  const raw = loadJson<unknown>(PERF_STORAGE_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(isPerfSpan).slice(-MAX_PERSISTED);
}
