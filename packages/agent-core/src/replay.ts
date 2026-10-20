// Deterministic replay (FEATURES.md #8).
//
// A run can be recorded to a compact JSONL file — one line per `AgentEvent`,
// each tagged with the millisecond offset from `session_start`. The same file
// can then be replayed step-by-step with zero API calls, reproducing the exact
// event stream (optionally paced to the original timing).
//
// The recorder is a transparent pass-through: it writes the event to disk and
// re-yields it unchanged, so wiring it into a run does not alter behavior.

import type { AgentEvent } from './events.js';

const REPLAY_MAGIC = 'helion-replay-v1';

export type ReplayRecord = {
  magic: string;
  t: number;
  event: AgentEvent;
};

/** Wraps an event stream, writing each event to the JSONL `write` sink. */
export async function* recordReplay(
  source: AsyncIterable<AgentEvent>,
  write: (line: string) => void | Promise<void>,
): AsyncIterable<AgentEvent> {
  let start: number | null = null;
  for await (const event of source) {
    // Read the clock once per event. Calling `Date.now()` twice (once to set
    // `start`, once to compute the offset) let a millisecond tick slip in
    // between the two reads, so the first event could be recorded with a
    // non-zero offset.
    const now = Date.now();
    if (start === null) start = now;
    write(JSON.stringify({ magic: REPLAY_MAGIC, t: now - start, event }));
    yield event;
  }
}

/**
 * Replay options. `speed` scales the pacing (1 = original timing, 0 = as fast
 * as possible, 2 = double speed). `pauseOn` pauses before matching event types.
 */
export type ReplayOptions = {
  speed?: number;
  pauseOn?: string[];
  onPause?: (event: AgentEvent) => Promise<void> | void;
  sleep?: (ms: number) => Promise<void>;
};

export type ReplayResult = {
  events: number;
  ended: boolean;
  reason?: AgentEvent & { type: 'session_end' };
};

/** Parse a line of a replay file back into a record. */
export function parseReplayLine(line: string): ReplayRecord | null {
  if (!line) return null;
  try {
    const parsed = JSON.parse(line) as Partial<ReplayRecord>;
    if (parsed?.magic !== REPLAY_MAGIC || !parsed.event || typeof parsed.t !== 'number') {
      return null;
    }
    return parsed as ReplayRecord;
  } catch {
    return null;
  }
}

/**
 * Replay a JSONL stream of records, yielding events in order with optional
 * pacing to the original inter-event timing. Never calls the model or tools.
 */
export async function* replayEvents(
  records: AsyncIterable<ReplayRecord> | Iterable<ReplayRecord>,
  opts: ReplayOptions = {},
): AsyncIterable<AgentEvent> {
  const speed = opts.speed ?? 1;
  const pauseOn = new Set(opts.pauseOn ?? []);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let lastT = 0;
  for await (const record of records) {
    const event = record.event;
    if (opts.pauseOn && pauseOn.has(event.type) && opts.onPause) {
      await opts.onPause(event);
    }
    if (speed > 0) {
      const delay = Math.max(0, record.t - lastT) / speed;
      if (delay > 0) await sleep(delay);
    }
    lastT = record.t;
    yield event;
  }
}

/** Replay all records and collect the result (no pacing). */
export async function replayAll(
  records: Iterable<ReplayRecord> | AsyncIterable<ReplayRecord>,
  opts: ReplayOptions = {},
): Promise<ReplayResult> {
  let events = 0;
  let reason: ReplayResult['reason'];
  for await (const event of replayEvents(records, { ...opts, speed: 0 })) {
    events += 1;
    if (event.type === 'session_end') reason = event;
  }
  return { events, ended: !!reason, ...(reason ? { reason } : {}) };
}

export function replayLine(record: ReplayRecord): string {
  return JSON.stringify(record);
}
