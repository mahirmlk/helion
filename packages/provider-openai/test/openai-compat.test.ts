import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_AGENT } from '@helion/provider-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenAICompatProvider } from '../src/openai-compat.js';

type RecordedRequest = {
  url: string;
  method: string;
  body: string;
};

type RecordedResponse = {
  status: number;
  contentType: string;
  body: string;
  headers?: Record<string, string>;
};

let server: ReturnType<typeof createServer>;
let baseURL = '';
let recorded: RecordedRequest[] = [];
let nextResponse: RecordedResponse | null = null;

beforeEach(async () => {
  recorded = [];
  nextResponse = null;
  server = createServer((req, res) => handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  baseURL = `http://127.0.0.1:${addr.port}/v1`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function handle(req: IncomingMessage, res: ServerResponse): void {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    recorded.push({ url: req.url ?? '', method: req.method ?? '', body });
    const response = nextResponse ?? { status: 200, contentType: 'text/plain', body: 'ok' };
    res.writeHead(response.status, {
      'content-type': response.contentType,
      ...response.headers,
    });
    res.end(response.body);
  });
}

function streamSSE(events: Array<Record<string, unknown>>): string {
  return `${events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')}data: [DONE]\n\n`;
}

describe('OpenAICompatProvider — streaming', () => {
  it('streams text deltas and a tool call', async () => {
    nextResponse = {
      status: 200,
      contentType: 'text/event-stream',
      body: streamSSE([
        { choices: [{ delta: { content: 'Hello' }, index: 0 }] },
        { choices: [{ delta: { content: ', world' }, index: 0 }] },
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_1',
                    function: { name: 'echo', arguments: '{"message":"hi"}' },
                  },
                ],
              },
              index: 0,
            },
          ],
        },
        {
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { arguments: '' } }],
              },
              index: 0,
            },
          ],
        },
        { choices: [{ finish_reason: 'tool_calls', delta: {}, index: 0 }] },
        { usage: { prompt_tokens: 12, completion_tokens: 8 } },
      ]),
    };
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'mock/model',
      baseURL,
    });
    const events = [];
    for await (const ev of provider.complete({
      model: 'mock/model',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [
        {
          name: 'echo',
          description: 'e',
          parameters: { type: 'object', properties: { message: { type: 'string' } } },
          execute: async () => '',
        },
      ],
      max_tokens: 1024,
    })) {
      events.push(ev);
    }
    const types = events.map((e) => e.type);
    expect(types).toContain('text_delta');
    expect(types).toContain('tool_call_start');
    expect(types).toContain('message_end');
    const last = events[events.length - 1];
    if (last?.type === 'message_end') {
      expect(last.finish_reason).toBe('tool_use');
      expect(last.usage).toEqual({ input_tokens: 12, output_tokens: 8 });
    }
    expect(recorded[0]?.url).toBe('/v1/chat/completions');
  });

  it('translates stop finish_reason', async () => {
    nextResponse = {
      status: 200,
      contentType: 'text/event-stream',
      body: streamSSE([
        { choices: [{ delta: { content: 'done' }, index: 0 }] },
        { choices: [{ finish_reason: 'stop', delta: {}, index: 0 }] },
      ]),
    };
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'mock/model',
      baseURL,
    });
    const events = [];
    for await (const ev of provider.complete({
      model: 'mock/model',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })) {
      events.push(ev);
    }
    const end = events[events.length - 1];
    if (end?.type === 'message_end') {
      expect(end.finish_reason).toBe('stop');
    }
  });

  it('yields an error chunk on HTTP error', async () => {
    nextResponse = {
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'boom', type: 'server_error' } }),
      headers: { 'retry-after': '0.25' },
    };
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'mock/model',
      baseURL,
    });
    const events = [];
    for await (const ev of provider.complete({
      model: 'mock/model',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })) {
      events.push(ev);
    }
    const err = events.find((e) => e.type === 'error');
    expect(err).toBeTruthy();
    if (err?.type === 'error') {
      expect(err.error.message).toContain('500');
      expect(err.error.retryAfterMs).toBe(250);
    }
  });
});

describe('OpenAICompatProvider — provider id detection', () => {
  it('detects ollama from baseURL', () => {
    const p = new OpenAICompatProvider({
      apiKey: 'x',
      model: 'q',
      baseURL: 'http://localhost:11434/v1',
    });
    expect(p.id).toBe('ollama');
  });

  it('detects groq from baseURL', () => {
    const p = new OpenAICompatProvider({
      apiKey: 'x',
      model: 'q',
      baseURL: 'https://api.groq.com/openai/v1',
    });
    expect(p.id).toBe('groq');
  });

  it('detects vllm from baseURL', () => {
    const p = new OpenAICompatProvider({
      apiKey: 'x',
      model: 'q',
      baseURL: 'http://localhost:8000/vllm/v1',
    });
    expect(p.id).toBe('vllm');
  });

  it('falls back to openai when no baseURL', () => {
    const p = new OpenAICompatProvider({ apiKey: 'x', model: 'q' });
    expect(p.id).toBe('openai');
  });
});

describe('OpenAICompatProvider — connection pooling', () => {
  type ClientWithAgent = { httpAgent?: unknown };

  it('uses the shared pooled agent for https endpoints', () => {
    const p = new OpenAICompatProvider({
      apiKey: 'x',
      model: 'q',
      baseURL: 'https://api.openai.com/v1',
    });
    expect((p as unknown as { client: ClientWithAgent }).client.httpAgent).toBe(DEFAULT_AGENT);
  });

  it('accepts a custom http agent', () => {
    const agent = DEFAULT_AGENT;
    const p = new OpenAICompatProvider({
      apiKey: 'x',
      model: 'q',
      baseURL: 'https://api.openai.com/v1',
      httpAgent: agent,
    });
    expect((p as unknown as { client: ClientWithAgent }).client.httpAgent).toBe(agent);
  });

  it('leaves http endpoints on the SDK default agent', () => {
    const p = new OpenAICompatProvider({
      apiKey: 'x',
      model: 'q',
      baseURL: 'http://127.0.0.1:11434/v1',
    });
    expect((p as unknown as { client: ClientWithAgent }).client.httpAgent).toBeUndefined();
  });
});
