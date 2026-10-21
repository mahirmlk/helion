import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenAICompatProvider } from '../src/openai-compat.js';

let server: ReturnType<typeof createServer>;
let baseURL = '';
/** The SSE events the mock sends, in order. */
let sent: Array<Record<string, unknown>> = [];

beforeEach(async () => {
  sent = [];
  server = createServer((req, res) => handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  baseURL = `http://127.0.0.1:${addr.port}/v1`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function handle(req: IncomingMessage, res: ServerResponse): void {
  req.on('data', () => {});
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of sent) {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });
}

/** A delta carrying one tool call fragment. */
function toolDelta(
  fragment: string,
  extra: { index?: number; id?: string; name?: string } = {},
): Record<string, unknown> {
  const call: Record<string, unknown> = {
    index: extra.index ?? 0,
    type: 'function',
    function: { arguments: fragment },
  };
  if (extra.id !== undefined) call.id = extra.id;
  if (extra.name !== undefined) {
    call.function = { arguments: fragment, name: extra.name };
  }
  return { choices: [{ index: 0, delta: { tool_calls: [call] }, finish_reason: null }] };
}

async function collect(): Promise<Array<{ type: string; [k: string]: unknown }>> {
  const provider = new OpenAICompatProvider({ apiKey: 'test', model: 'mock/model', baseURL });
  const chunks: Array<{ type: string; [k: string]: unknown }> = [];
  for await (const chunk of provider.complete({
    model: 'mock/model',
    messages: [{ role: 'user', content: 'hi' }],
    tools: [],
  })) {
    chunks.push(chunk as { type: string; [k: string]: unknown });
  }
  return chunks;
}

describe('OpenAICompatProvider — the id of a tool call (IMP-021)', () => {
  it('keeps one id for the whole call when the endpoint names it late', async () => {
    // The first delta carries the arguments but no id; the id arrives later.
    sent = [toolDelta('{"message"', { name: 'echo' }), toolDelta(':"hi"}', { id: 'call_late' })];

    const chunks = await collect();
    const callEvents = chunks.filter((c) => c.type.startsWith('tool_call_'));
    expect(callEvents.length).toBeGreaterThan(0);

    // Every event about the call names the same call.
    const ids = new Set(callEvents.map((c) => c.id));
    expect(ids.size).toBe(1);
    // And it is the endpoint's id, not a synthetic one: the model expects
    // its own id back.
    expect([...ids][0]).toBe('call_late');

    // The arguments were not lost while the call waited for its name.
    const end = callEvents.find((c) => c.type === 'tool_call_end');
    expect(end?.arguments).toEqual({ message: 'hi' });
  });

  it('uses one synthetic id when the endpoint never names the call', async () => {
    sent = [toolDelta('{"message":"hi"}', { name: 'echo' })];

    const chunks = await collect();
    const callEvents = chunks.filter((c) => c.type.startsWith('tool_call_'));
    const ids = new Set(callEvents.map((c) => c.id));
    expect(ids.size).toBe(1);
    expect([...ids][0]).toMatch(/^tcdc_/);

    const end = callEvents.find((c) => c.type === 'tool_call_end');
    expect(end?.arguments).toEqual({ message: 'hi' });
  });

  it('emits the start, the deltas and the end in that order', async () => {
    sent = [toolDelta('{"message"', { id: 'call_1', name: 'echo' }), toolDelta(':"hi"}')];

    const chunks = await collect();
    const order = chunks
      .map((c) => c.type)
      .filter((t) => t === 'tool_call_start' || t === 'tool_call_delta' || t === 'tool_call_end');

    expect(order[0]).toBe('tool_call_start');
    expect(order[order.length - 1]).toBe('tool_call_end');
    expect(order.filter((t) => t === 'tool_call_start')).toHaveLength(1);
    expect(order.filter((t) => t === 'tool_call_delta').length).toBeGreaterThan(0);
  });

  it('announces the call before its first argument delta', async () => {
    sent = [toolDelta('{"message":"hi"}', { id: 'call_1', name: 'echo' })];

    const chunks = await collect();
    const startIndex = chunks.findIndex((c) => c.type === 'tool_call_start');
    const firstDelta = chunks.findIndex((c) => c.type === 'tool_call_delta');
    expect(startIndex).toBeGreaterThanOrEqual(0);
    expect(firstDelta).toBeGreaterThan(startIndex);
  });
});
