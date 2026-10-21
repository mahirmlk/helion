import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Agent, AutoApprovePermissionEngine } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenAICompatProvider } from '../src/openai-compat.js';

type Executed = { name: string; arguments: unknown };

let server: ReturnType<typeof createServer>;
let baseURL = '';
let executed: Executed[] = [];
let requests: string[] = [];

beforeEach(async () => {
  executed = [];
  requests = [];
  server = createServer((req, res) => handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  baseURL = `http://127.0.0.1:${addr.port}/v1`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/**
 * The mock answers with **two** tool calls in one response, streamed the way
 * a real endpoint streams them: the first delta of each call carries the id
 * and the function name, and the argument fragments that follow carry only
 * the index. The two calls' fragments interleave.
 */
function handle(req: IncomingMessage, res: ServerResponse): void {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    requests.push(body);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (requests.length === 1) {
      res.write(
        sse({
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_one',
                    type: 'function',
                    function: { name: 'echo', arguments: '{"message"' },
                  },
                  {
                    index: 1,
                    id: 'call_two',
                    type: 'function',
                    function: { name: 'echo', arguments: '{"message"' },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        }),
      );
      // The fragments interleave: the second call's fragment arrives
      // between the first call's fragments.
      res.write(
        sse({
          choices: [
            {
              index: 0,
              delta: { tool_calls: [{ index: 1, function: { arguments: ':"two"}' } }] },
              finish_reason: null,
            },
          ],
        }),
      );
      res.write(
        sse({
          choices: [
            {
              index: 0,
              delta: { tool_calls: [{ index: 0, function: { arguments: ':"one"}' } }] },
              finish_reason: null,
            },
          ],
        }),
      );
      res.write(sse({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }));
    } else {
      res.write(
        sse({ choices: [{ index: 0, delta: { content: 'done' }, finish_reason: 'stop' }] }),
      );
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });
}

function sse(event: Record<string, unknown>): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

function echoTool() {
  return {
    name: 'echo',
    description: 'Echoes back the message it was given.',
    parameters: {
      type: 'object' as const,
      properties: { message: { type: 'string' } },
      required: ['message'],
    },
    execute: async (args: unknown) => {
      const { message } = args as { message: string };
      executed.push({ name: 'echo', arguments: { message } });
      return `echo: ${message}`;
    },
  };
}

describe('OpenAICompatProvider — parallel tool calls (IMP-021)', () => {
  it('keeps two interleaved calls apart', async () => {
    const provider = new OpenAICompatProvider({ apiKey: 'test', model: 'mock/model', baseURL });
    const agent = new Agent({
      provider,
      tools: [echoTool()],
      permissions: new AutoApprovePermissionEngine(),
      systemPrompt: 'You are helpful.',
    });

    const events: Array<{ type: string; [k: string]: unknown }> = [];
    for await (const ev of agent.run([{ role: 'user', content: 'say one and two' }])) {
      events.push(ev as { type: string; [k: string]: unknown });
    }

    // Both calls ran, each with its own arguments.
    expect(executed).toHaveLength(2);
    const messages = executed.map((e) => (e.arguments as { message: string }).message).sort();
    expect(messages).toEqual(['one', 'two']);

    // Every event about a call names that call.
    const ends = events.filter((e) => e.type === 'tool_call_end');
    expect(ends).toHaveLength(2);
    const byId = new Map(ends.map((e) => [e.id as string, e.arguments]));
    expect(byId.get('call_one')).toEqual({ message: 'one' });
    expect(byId.get('call_two')).toEqual({ message: 'two' });

    // The deltas were emitted under the right ids.
    const deltas = events.filter((e) => e.type === 'tool_call_delta');
    const deltaArgs = deltas.map((e) => [e.id, e.arguments_delta]);
    expect(deltaArgs).toContainEqual(['call_one', ':"one"}']);
    expect(deltaArgs).toContainEqual(['call_two', ':"two"}']);
  });
});
