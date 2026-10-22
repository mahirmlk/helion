import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../src/events.js';
import {
  inspectReplayLines,
  inspectReplayRecords,
  parseReplayLine,
  recordReplay,
  replayAll,
  replayEvents,
  replayLine,
} from '../src/replay.js';

const EVENTS: AgentEvent[] = [
  { type: 'session_start', session_id: 's1', model: 'm1' },
  { type: 'status', status: 'thinking' },
  { type: 'text_delta', delta: 'hello' },
  { type: 'text_delta', delta: ' world' },
  { type: 'message_end', finish_reason: 'stop' },
  { type: 'session_end', reason: 'completed' },
];

async function* gen(events: AgentEvent[]): AsyncIterable<AgentEvent> {
  for (const e of events) yield e;
}

describe('recordReplay', () => {
  it('writes one JSONL line per event and passes events through', async () => {
    const lines: string[] = [];
    const out: AgentEvent[] = [];
    for await (const ev of recordReplay(gen(EVENTS), (l) => lines.push(l))) {
      out.push(ev);
    }
    expect(lines).toHaveLength(EVENTS.length);
    expect(out).toEqual(EVENTS);
    // First line is session_start at t=0.
    const first = parseReplayLine(lines[0]!);
    expect(first?.event.type).toBe('session_start');
    expect(first?.t).toBe(0);
    expect(first?.seq).toBe(1);
  });

  it('awaits the sink and surfaces a write failure', async () => {
    const out: AgentEvent[] = [];
    const failure = new Error('disk full');
    const consume = async () => {
      for await (const ev of recordReplay(gen(EVENTS), async () => {
        throw failure;
      })) {
        out.push(ev);
      }
    };

    await expect(consume()).rejects.toThrow('disk full');
    // The event that failed to reach durable storage was not yielded.
    expect(out).toEqual([]);
  });
});

describe('replay integrity', () => {
  const withRun = (seq: number, type: AgentEvent['type']): AgentEvent => {
    const base =
      type === 'session_end'
        ? ({ type: 'session_end', reason: 'completed' } as const)
        : type === 'status'
          ? ({ type: 'status', status: 'thinking' } as const)
          : ({ type: 'session_start', session_id: 's1', model: 'm' } as const);
    return { ...base, run_id: 'r1', trace_id: 't1', event_id: `r1:${seq}` };
  };

  it('accepts a complete run', () => {
    const result = inspectReplayRecords([
      { magic: 'helion-replay-v1', seq: 1, t: 0, event: withRun(1, 'session_start') },
      { magic: 'helion-replay-v1', seq: 2, t: 1, event: withRun(2, 'status') },
      { magic: 'helion-replay-v1', seq: 3, t: 2, event: withRun(3, 'session_end') },
    ]);
    expect(result.complete).toBe(true);
    expect(result.gaps).toEqual([]);
    expect(result.missing_terminal).toEqual([]);
  });

  it('reports a sequence gap and a missing terminal', () => {
    const result = inspectReplayRecords([
      { magic: 'helion-replay-v1', seq: 1, t: 0, event: withRun(1, 'session_start') },
      { magic: 'helion-replay-v1', seq: 3, t: 2, event: withRun(3, 'status') },
    ]);
    expect(result.complete).toBe(false);
    expect(result.gaps).toEqual([{ run_id: 'r1', expected: 2, actual: 3 }]);
    expect(result.missing_terminal).toEqual(['r1']);
  });

  it('counts corrupt lines without losing the valid ones', () => {
    const result = inspectReplayLines([
      replayLine({ magic: 'helion-replay-v1', seq: 1, t: 0, event: withRun(1, 'session_start') }),
      'not json',
      replayLine({ magic: 'helion-replay-v1', seq: 2, t: 1, event: withRun(2, 'session_end') }),
    ]);
    expect(result.corrupt_lines).toBe(1);
    expect(result.records).toBe(2);
    expect(result.complete).toBe(true);
  });

  it('ignores sequencing on legacy records that predate it', () => {
    const result = inspectReplayRecords([
      { magic: 'helion-replay-v1', t: 0, event: withRun(1, 'session_start') },
      { magic: 'helion-replay-v1', t: 1, event: withRun(2, 'session_end') },
    ]);
    expect(result.gaps).toEqual([]);
    expect(result.complete).toBe(true);
  });
});

describe('parseReplayLine', () => {
  it('parses a valid line', () => {
    const rec = parseReplayLine(
      '{"magic":"helion-replay-v1","t":5,"event":{"type":"status","status":"thinking"}}',
    );
    expect(rec?.t).toBe(5);
    expect(rec?.event.type).toBe('status');
  });

  it('returns null for garbage', () => {
    expect(parseReplayLine('not json')).toBeNull();
    expect(parseReplayLine('{"a":1}')).toBeNull();
    expect(parseReplayLine('')).toBeNull();
  });
});

describe('replayEvents', () => {
  it('reproduces events in order with no pacing at speed 0', async () => {
    const records = EVENTS.map((event, i) => ({
      magic: 'helion-replay-v1',
      t: i * 10,
      event,
    }));
    const out: AgentEvent[] = [];
    for await (const ev of replayEvents(records, { speed: 0 })) out.push(ev);
    expect(out).toEqual(EVENTS);
  });

  it('pauses before matching event types', async () => {
    const records = EVENTS.map((event, i) => ({
      magic: 'helion-replay-v1',
      t: i * 10,
      event,
    }));
    const paused: AgentEvent[] = [];
    for await (const ev of replayEvents(records, {
      speed: 0,
      pauseOn: ['tool_call_start', 'session_end'],
      onPause: (e) => {
        paused.push(e);
      },
    })) {
      void ev;
    }
    expect(paused.map((e) => e.type)).toEqual(['session_end']);
  });
});

describe('replayAll', () => {
  it('returns event count and end reason', async () => {
    const records = EVENTS.map((event, i) => ({
      magic: 'helion-replay-v1',
      t: i * 10,
      event,
    }));
    const result = await replayAll(records);
    expect(result.events).toBe(EVENTS.length);
    expect(result.ended).toBe(true);
    expect(result.reason?.type).toBe('session_end');
  });

  it('reports not-ended when no session_end is present', async () => {
    const records = EVENTS.slice(0, 3).map((event, i) => ({
      magic: 'helion-replay-v1',
      t: i * 10,
      event,
    }));
    const result = await replayAll(records);
    expect(result.ended).toBe(false);
    expect(result.reason).toBeUndefined();
  });
});

describe('replayLine', () => {
  it('round-trips a record through JSON', () => {
    const rec = { magic: 'helion-replay-v1', t: 42, event: EVENTS[0]! };
    const parsed = parseReplayLine(replayLine(rec));
    expect(parsed?.t).toBe(42);
    expect(parsed?.event.type).toBe('session_start');
  });
});
