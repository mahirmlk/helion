import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Agent, AutoApprovePermissionEngine } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenAICompatProvider } from '../src/openai-compat.js';

type ToolCall = {
  name: string;
  arguments: Record<string, unknown>;
  output: string;
};

let server: ReturnType<typeof createServer>;
let baseURL = '';
/** The tool calls the agent actually executed, in order. */
let executed: ToolCall[] = [];
/** The bodies the mock server received. */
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
 * The mock answers the first request with a streamed tool call, and the
 * second with a plain answer. The tool call is streamed the way a real
 * OpenAI-compatible endpoint streams it: the first delta carries the id and
 * the function name, and the argument fragments arrive in later deltas that
 * carry only the *index*.
 */
function handle(req: IncomingMessage, res: ServerResponse): void {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    requests.push(body);
    const isFirst = requests.length === 1;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (isFirst) {
      res.write(
        sse({
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_abc',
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
      res.write(
        sse({
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [{ index: 0, function: { arguments: ':"hi"}' } }],
              },
              finish_reason: null,
            },
          ],
        }),
      );
      res.write(
        sse({
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
        }),
      );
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
      executed.push({ name: 'echo', arguments: { message }, output: `echo: ${message}` });
      return `echo: ${message}`;
    },
  };
}

describe('OpenAICompatProvider — tool calling end to end (IMP-021)', () => {
  it('executes a tool call streamed by an OpenAI-compatible endpoint', async () => {
    const provider = new OpenAICompatProvider({ apiKey: 'test', model: 'mock/model', baseURL });
    const agent = new Agent({
      provider,
      tools: [echoTool()],
      permissions: new AutoApprovePermissionEngine(),
      systemPrompt: 'You are helpful.',
    });

    const events: Array<{ type: string; [k: string]: unknown }> = [];
    for await (const ev of agent.run([{ role: 'user', content: 'say hi' }])) {
      events.push(ev as { type: string; [k: string]: unknown });
    }

    // The tool ran, with the arguments assembled from the streamed
    // fragments.
    expect(executed).toEqual([{ name: 'echo', arguments: { message: 'hi' }, output: 'echo: hi' }]);

    // The event sequence is complete: start, the argument deltas, and end.
    const types = events.map((e) => e.type);
    expect(types).toContain('tool_call_start');
    expect(types).toContain('tool_call_delta');
    expect(types).toContain('tool_call_end');
    expect(types).toContain('tool_result');

    // Every event about the call refers to the same call.
    const callEvents = events.filter(
      (e) =>
        e.type === 'tool_call_start' || e.type === 'tool_call_delta' || e.type === 'tool_call_end',
    );
    const ids = new Set(callEvents.map((e) => e.id));
    expect(ids.size).toBe(1);
    expect([...ids][0]).toBe('call_abc');

    const end = events.find((e) => e.type === 'tool_call_end');
    expect(end?.arguments).toEqual({ message: 'hi' });
    expect(end?.name).toBe('echo');
  });

  it('sends the tool result back to the model on the next turn', async () => {
    const provider = new OpenAICompatProvider({ apiKey: 'test', model: 'mock/model', baseURL });
    const agent = new Agent({
      provider,
      tools: [echoTool()],
      permissions: new AutoApprovePermissionEngine(),
      systemPrompt: 'You are helpful.',
    });

    for await (const _ev of agent.run([{ role: 'user', content: 'say hi' }])) {
      // drain
    }

    expect(requests.length).toBeGreaterThanOrEqual(2);
    const second = JSON.parse(requests[1] ?? '{}') as {
      messages: Array<{ role: string; content?: string; tool_calls?: unknown[] }>;
    };
    const assistant = second.messages.find((m) => m.role === 'assistant');
    expect(assistant?.tool_calls).toEqual([
      {
        id: 'call_abc',
        type: 'function',
        function: { name: 'echo', arguments: '{"message":"hi"}' },
      },
    ]);
    const toolMessage = second.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.content).toContain('echo: hi');
  });
});
