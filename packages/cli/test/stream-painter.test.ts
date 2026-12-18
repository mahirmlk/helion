import { describe, expect, it } from 'vitest';
import { StreamPainter } from '../src/render/stream-painter.js';

type Stdout = {
  write: (s: string) => void;
  out: string;
  columns: number;
  rows: number;
  isTTY: boolean;
};

function makeStdout(): Stdout {
  const sink = { out: '' };
  return {
    columns: 40,
    rows: 8,
    isTTY: true,
    write: (s: string) => {
      sink.out += s;
    },
    get out() {
      return sink.out;
    },
  };
}

describe('StreamPainter', () => {
  it('writes plain text deltas in plain mode (piped output)', () => {
    const stdout = makeStdout();
    const painter = new StreamPainter({ stdout, plain: true });
    painter.onEvent({ type: 'text_delta', delta: 'Hello' });
    painter.onEvent({ type: 'text_delta', delta: ' world' });
    painter.flush();
    expect(stdout.out).toBe('Hello world');
    painter.stop();
  });

  it('blits cursor-addressed ANSI in TTY mode after a frame flush', () => {
    const stdout = makeStdout();
    const painter = new StreamPainter({ stdout, plain: false, fps: 60 });
    painter.onEvent({ type: 'text_delta', delta: 'Hello' });
    painter.flush();
    expect(stdout.out).toContain('\u001b[1;1H');
    expect(stdout.out).toContain('Hello');
    // A second flush with nothing new writes nothing.
    const before = stdout.out.length;
    painter.flush();
    expect(stdout.out.length).toBe(before);
    painter.stop();
  });

  it('annotates tool calls and errors in the stream', () => {
    const stdout = makeStdout();
    const painter = new StreamPainter({ stdout, plain: false, fps: 60 });
    painter.onEvent({ type: 'tool_call_start', id: '1', name: 'grep' });
    painter.onEvent({ type: 'error', error: { message: 'boom' } });
    painter.flush();
    expect(stdout.out).toContain('[tool] grep');
    // '[' and 'boom' may be painted as separate runs (the space between them
    // is already blank), so assert each fragment independently.
    expect(stdout.out).toContain('[error]');
    expect(stdout.out).toContain('boom');
    painter.stop();
  });

  it('labels token estimates, cache usage, and catalog cost estimates', () => {
    const stdout = makeStdout();
    const painter = new StreamPainter({ stdout, plain: true });
    painter.onEvent({
      type: 'usage',
      input_tokens: 100,
      output_tokens: 20,
      cache_read_input_tokens: 10,
      cache_creation_input_tokens: 5,
      cost_usd: 0.001,
      token_source: 'mixed',
      cost_source: 'catalog_estimate',
    });
    painter.flush();
    expect(stdout.out).toContain('[tokens:mixed]');
    expect(stdout.out).toContain('cache-read=10 cache-write=5');
    expect(stdout.out).toContain('estimate');
    painter.stop();
  });

  it('reports dirty row counts for the buffered hot-path', () => {
    const stdout = makeStdout();
    const painter = new StreamPainter({ stdout, plain: false, fps: 60 });
    painter.onEvent({ type: 'text_delta', delta: 'Alpha\nBeta' });
    expect(painter.dirtyRows).toBe(2);
    painter.stop();
  });
});
