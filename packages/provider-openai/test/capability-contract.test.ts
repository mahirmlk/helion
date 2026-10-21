import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenAICompatProvider, isReasoningModel } from '../src/openai-compat.js';

type RecordedRequest = {
  url: string;
  method: string;
  body: string;
};

let server: ReturnType<typeof createServer>;
let baseURL = '';
let recorded: RecordedRequest[] = [];
let nextBody = 'data: [DONE]\n\n';
let nextContentType = 'text/event-stream';

beforeEach(async () => {
  recorded = [];
  nextBody = 'data: [DONE]\n\n';
  nextContentType = 'text/event-stream';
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
    res.writeHead(200, { 'content-type': nextContentType });
    res.end(nextBody);
  });
}

function sse(event: Record<string, unknown>): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

const TOOL = {
  name: 'echo',
  description: 'e',
  parameters: { type: 'object' as const, properties: { message: { type: 'string' } } },
  execute: async () => '',
};

describe('OpenAICompatProvider — tool calling capability (IMP-022)', () => {
  it('does not advertise executable tools when the model cannot call them', () => {
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'mock/model',
      baseURL,
      toolCalling: 'none',
    });
    expect(provider.capabilities.toolCalling).toBe('none');
  });

  it('sends no tools to an endpoint that cannot call them', async () => {
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'mock/model',
      baseURL,
      toolCalling: 'none',
    });
    for await (const _chunk of provider.complete({
      model: 'mock/model',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [TOOL],
    })) {
      // drain
    }
    const body = JSON.parse(recorded[0]?.body ?? '{}') as { tools?: unknown[] };
    expect(body.tools).toBeUndefined();
  });

  it('still sends the tools to an endpoint that can call them', async () => {
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'mock/model',
      baseURL,
    });
    for await (const _chunk of provider.complete({
      model: 'mock/model',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [TOOL],
    })) {
      // drain
    }
    const body = JSON.parse(recorded[0]?.body ?? '{}') as {
      tools?: Array<{ function?: { name?: string } }>;
    };
    expect(body.tools?.[0]?.function?.name).toBe('echo');
  });
});

describe('OpenAICompatProvider — reasoning models (IMP-022)', () => {
  it('recognises the reasoning model families', () => {
    expect(isReasoningModel('o1-mini')).toBe(true);
    expect(isReasoningModel('o3-mini')).toBe(true);
    expect(isReasoningModel('openai/o1-preview')).toBe(true);
    expect(isReasoningModel('gpt-5')).toBe(true);
    expect(isReasoningModel('deepseek-reasoner')).toBe(true);
    expect(isReasoningModel('gpt-4o')).toBe(false);
    expect(isReasoningModel('llama-3.1-70b')).toBe(false);
  });

  it('counts the output tokens under max_completion_tokens for a reasoning model', async () => {
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'o3-mini',
      baseURL,
    });
    for await (const _chunk of provider.complete({
      model: 'o3-mini',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      max_tokens: 4096,
    })) {
      // drain
    }
    const body = JSON.parse(recorded[0]?.body ?? '{}') as {
      max_completion_tokens?: number;
      max_tokens?: number;
    };
    expect(body.max_completion_tokens).toBe(4096);
    expect(body.max_tokens).toBeUndefined();
  });

  it('does not send the sampling fields a reasoning model rejects', async () => {
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'o3-mini',
      baseURL,
    });
    for await (const _chunk of provider.complete({
      model: 'o3-mini',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      temperature: 0.7,
    })) {
      // drain
    }
    const body = JSON.parse(recorded[0]?.body ?? '{}') as { temperature?: number };
    expect(body.temperature).toBeUndefined();
  });

  it('sends the ordinary fields to a non-reasoning model', async () => {
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'gpt-4o',
      baseURL,
    });
    for await (const _chunk of provider.complete({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      max_tokens: 4096,
      temperature: 0.7,
    })) {
      // drain
    }
    const body = JSON.parse(recorded[0]?.body ?? '{}') as {
      max_tokens?: number;
      temperature?: number;
    };
    expect(body.max_tokens).toBe(4096);
    expect(body.temperature).toBe(0.7);
  });

  it('surfaces the reasoning text as thinking deltas', async () => {
    nextBody = `${sse({
      choices: [{ index: 0, delta: { reasoning: 'let me think' }, finish_reason: null }],
    })}${sse({
      choices: [{ index: 0, delta: { reasoning: ' about it' }, finish_reason: null }],
    })}${sse({
      choices: [{ index: 0, delta: { content: 'the answer' }, finish_reason: 'stop' }],
    })}data: [DONE]\n\n`;
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'mock/reasoner',
      baseURL,
    });
    const chunks = [];
    for await (const chunk of provider.complete({
      model: 'mock/reasoner',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })) {
      chunks.push(chunk);
    }
    const types = chunks.map((c) => c.type);
    expect(types).toContain('thinking_delta');
    expect(types).toContain('thinking_end');
    const thinking = chunks.find((c) => c.type === 'thinking_delta');
    expect(thinking?.text).toBe('let me think');
  });

  it('reads the reasoning_content field too', async () => {
    nextBody = `${sse({
      choices: [{ index: 0, delta: { reasoning_content: 'hmm' }, finish_reason: null }],
    })}${sse({
      choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }],
    })}data: [DONE]\n\n`;
    const provider = new OpenAICompatProvider({
      apiKey: 'test',
      model: 'mock/reasoner',
      baseURL,
    });
    const chunks = [];
    for await (const chunk of provider.complete({
      model: 'mock/reasoner',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })) {
      chunks.push(chunk);
    }
    const thinking = chunks.find((c) => c.type === 'thinking_delta');
    expect(thinking?.text).toBe('hmm');
  });
});
