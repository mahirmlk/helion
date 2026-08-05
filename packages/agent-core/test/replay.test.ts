import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../src/events.js';
import {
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
