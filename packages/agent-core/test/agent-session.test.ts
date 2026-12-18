import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  Agent,
  type AgentEvent,
  AskAllPermissionEngine,
  type CompletionChunk,
  type CompletionRequest,
  type Message,
  type ModelProvider,
  type ProviderId,
} from '@helion/agent-core';
import { ApproxTokenizer, ContextManager, DEFAULT_BUDGET } from '@helion/context';
import { SessionStore } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AutoApprovePermissionEngine } from '../src/index.js';
import { EchoTool } from './fixtures/echo-tool.js';
import { NullProvider } from './fixtures/null-provider.js';

class ScriptedProvider implements ModelProvider {
  readonly id: ProviderId = 'custom';
  readonly model = 'scripted/test';
  readonly capabilities = {
    toolCalling: 'native' as const,
    streaming: 'sse' as const,
    maxContextTokens: 200_000,
    supportsImages: true,
    supportsPromptCache: false,
  };
  public callCount = 0;
  public lastRequest: CompletionRequest | undefined;
  constructor(
    private readonly scripts: Array<{
      text?: string;
      toolCalls?: Array<{ id: string; name: string; arguments: unknown }>;
    }>,
  ) {}
  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    this.lastRequest = req;
    const script = this.scripts[this.callCount];
    this.callCount += 1;
    yield { type: 'message_start' };
    if (script?.text) {
      for (const ch of script.text) yield { type: 'text_delta', text: ch };
    }
    for (const tc of script?.toolCalls ?? []) {
      yield { type: 'tool_call_start', id: tc.id, name: tc.name };
      yield { type: 'tool_call_delta', id: tc.id, arguments_delta: '' };
      yield { type: 'tool_call_end', id: tc.id, name: tc.name, arguments: tc.arguments };
    }
    yield {
      type: 'message_end',
      finish_reason: script?.toolCalls?.length ? 'tool_use' : 'stop',
    };
  }
  estimateTokens(_text: string): number {
    return 0;
  }

  async countTokens(_text: string): Promise<number> {
    return 0;
  }
}

let tmpDir: string;
let sessionStore: SessionStore;

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-agent-p3-'));
  sessionStore = new SessionStore(tmpDir);
});

afterEach(async () => {
  await sessionStore.close();
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('Agent — session persistence', () => {
  it('persists messages to the session store as the run progresses', async () => {
    const provider = new ScriptedProvider([{ text: 'Hello back.' }]);
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [],
      systemPrompt: 'be brief',
      sessionStore,
      sessionId: 'test-1',
    });
    for await (const _ of agent.run([{ role: 'user', content: 'hi' }])) {
      void _;
    }
    const loaded = await sessionStore.load('test-1');
    expect(loaded).not.toBeNull();
    expect(loaded?.messages).toHaveLength(2);
    expect(loaded?.messages[0]?.role).toBe('user');
    expect(loaded?.messages[1]?.role).toBe('assistant');
  });

  it('persists tool result messages', async () => {
    const provider = new ScriptedProvider([
      {
        toolCalls: [{ id: 'tc_1', name: 'read', arguments: { path: 'a.txt' } }],
      },
      { text: 'done' },
    ]);
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [
        {
          name: 'read',
          description: 'r',
          parameters: { type: 'object', properties: { path: { type: 'string' } } },
          execute: async () => 'file content',
        },
      ],
      systemPrompt: 'x',
      sessionStore,
      sessionId: 'test-2',
    });
    for await (const _ of agent.run([{ role: 'user', content: 'go' }])) {
      void _;
    }
    const loaded = await sessionStore.load('test-2');
    const toolMsg = loaded?.messages.find((m) => m.role === 'tool');
    expect(toolMsg).toBeDefined();
    expect(toolMsg?.content).toBe('file content');
  });

  it('resumes a prior session when sessionId matches', async () => {
    await sessionStore.save({
      metadata: {
        id: 'resume-1',
        title: 'old',
        cwd: '/tmp',
        model: 'm',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      messages: [
        { role: 'user', content: 'prior message' },
        { role: 'assistant', content: 'prior response' },
      ],
      fileJournal: [],
      compactionEvents: [],
    });

    const provider = new ScriptedProvider([{ text: 'resumed' }]);
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [],
      systemPrompt: 'be brief',
      sessionStore,
      sessionId: 'resume-1',
    });

    const lastRequest = await captureLastRequest(agent, [{ role: 'user', content: 'new turn' }]);
    expect(lastRequest.messages.find((m) => m.content === 'prior message')).toBeDefined();
    expect(lastRequest.messages.find((m) => m.content === 'prior response')).toBeDefined();
    expect(lastRequest.messages.find((m) => m.content === 'new turn')).toBeDefined();
  });

  it('restores a compacted summary after every user turn without a context manager', async () => {
    await sessionStore.save({
      metadata: {
        id: 'resume-summary-1',
        title: 'old',
        cwd: '/tmp',
        model: 'm',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        summary: 'summary of earlier assistant and user context',
      },
      messages: [
        { role: 'user', content: 'first constraint' },
        { role: 'assistant', content: 'prior response' },
        { role: 'user', content: 'later constraint' },
      ],
      fileJournal: [],
      compactionEvents: [],
    });

    const provider = new ScriptedProvider([{ text: 'resumed' }]);
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [],
      systemPrompt: 'operator instructions',
      sessionStore,
      sessionId: 'resume-summary-1',
    });
    const lastRequest = await captureLastRequest(agent, [
      { role: 'user', content: 'new constraint' },
    ]);

    expect(lastRequest.messages.map((message) => message.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
      'user',
      'assistant',
      'assistant',
    ]);
    expect(lastRequest.messages.slice(1, 5).map((message) => message.content)).toEqual([
      'first constraint',
      'prior response',
      'later constraint',
      'new constraint',
    ]);
    expect(lastRequest.messages[5]).toMatchObject({ role: 'assistant' });
    expect(lastRequest.messages[5]?.content).toContain('earlier assistant and user');
  });

  it('repairs an interrupted tool call instead of replaying its side effect', async () => {
    await sessionStore.save({
      metadata: {
        id: 'interrupted-1',
        title: 'interrupted',
        cwd: '/tmp',
        model: 'm',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      messages: [
        { role: 'user', content: 'write the file' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'tc_crash', name: 'write', arguments: { path: 'file.txt', content: 'x' } },
          ],
          finish_reason: 'tool_use',
        },
      ],
      fileJournal: [],
      compactionEvents: [],
    });

    let executed = 0;
    const provider = new ScriptedProvider([{ text: 'resumed safely' }]);
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [
        {
          name: 'write',
          description: 'write',
          parameters: { type: 'object' },
          execute: async () => {
            executed += 1;
            return 'written';
          },
        },
      ],
      systemPrompt: 'be brief',
      sessionStore,
      sessionId: 'interrupted-1',
    });

    for await (const _ of agent.run([{ role: 'user', content: 'continue' }])) {
      void _;
    }
    await agent.flushSessionWrites();

    expect(executed).toBe(0);
    const answered = provider.lastRequest?.messages.filter(
      (m) => m.role === 'tool' && m.tool_call_id === 'tc_crash',
    );
    expect(answered).toHaveLength(1);
    expect(answered?.[0]?.content).toContain('not replayed');

    const loaded = await sessionStore.load('interrupted-1');
    const messages = loaded?.messages ?? [];
    // The synthetic answer sits between the interrupted call and the new
    // turn. Appending it after the new user message would leave the stored
    // transcript invalid and replay the wrong order on the next resume.
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user', 'assistant']);
    const persisted = messages.filter((m) => m.role === 'tool' && m.tool_call_id === 'tc_crash');
    expect(persisted).toHaveLength(1);
    const newTurn = messages.findIndex((m) => m.role === 'user' && m.content === 'continue');
    const synthetic = messages.findIndex((m) => m.role === 'tool' && m.tool_call_id === 'tc_crash');
    expect(synthetic).toBeLessThan(newTurn);
  });

  it('persists an interrupted-call repair before later stored turns without replaying it', async () => {
    const interrupted: Message[] = [
      { role: 'user', content: 'write a file' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: 'tc_crash_mid', name: 'write', arguments: { path: 'file.txt', content: 'x' } },
        ],
        finish_reason: 'tool_use',
      },
      { role: 'user', content: 'a later message persisted before recovery' },
    ];
    await sessionStore.save({
      metadata: {
        id: 'interrupted-mid-1',
        title: 'interrupted',
        cwd: '/tmp',
        model: 'm',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      messages: interrupted,
      fileJournal: [],
      compactionEvents: [],
    });

    let executed = 0;
    const provider = new ScriptedProvider([{ text: 'resumed safely' }]);
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [
        {
          name: 'write',
          description: 'write',
          parameters: { type: 'object' },
          execute: async () => {
            executed += 1;
            return 'written';
          },
        },
      ],
      systemPrompt: 'be brief',
      sessionStore,
      sessionId: 'interrupted-mid-1',
    });

    for await (const _ of agent.run([{ role: 'user', content: 'continue' }])) {
      void _;
    }
    await agent.flushSessionWrites();

    expect(executed).toBe(0);
    const prior = provider.lastRequest?.messages ?? [];
    const callIndex = prior.findIndex(
      (message) =>
        message.role === 'assistant' &&
        message.tool_calls?.some((call) => call.id === 'tc_crash_mid'),
    );
    expect(prior[callIndex + 1]).toMatchObject({
      role: 'tool',
      tool_call_id: 'tc_crash_mid',
    });
    expect(prior[callIndex + 1]?.content).toContain('not replayed');

    const loaded = await sessionStore.load('interrupted-mid-1');
    expect(loaded?.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'user',
      'user',
      'assistant',
    ]);
    expect(loaded?.messages[2]?.content).toContain('not replayed');
  });
});

describe('Agent — context compaction', () => {
  it('triggers compaction when the history is too large', async () => {
    const provider = new ScriptedProvider([
      { text: 'first response' },
      { text: 'after compaction' },
    ]);
    const requests: CompletionRequest[] = [];
    const wrapped: ModelProvider = new Proxy(provider, {
      get(target, prop, receiver) {
        if (prop === 'complete') {
          return (request: CompletionRequest) => {
            requests.push(request);
            return target.complete(request);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const summarizer = async (msgs: Message[]): Promise<string> => {
      return `summary of ${msgs.length} messages`;
    };
    const mgr = new ContextManager(new ApproxTokenizer(2), {
      ...DEFAULT_BUDGET,
      total: 100,
    });
    const events: string[] = [];
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider: wrapped,
      tools: [],
      systemPrompt: 'sys',
      contextManager: mgr,
      summarizer,
    });
    for await (const ev of agent.run([
      { role: 'user', content: 'Start the task.' },
      { role: 'assistant', content: 'a'.repeat(200) },
      { role: 'user', content: 'Continue.' },
    ])) {
      if (ev.type === 'compaction' || ev.type === 'text_delta') {
        events.push(`${ev.type}`);
      }
    }
    expect(events.some((e) => e === 'compaction')).toBe(true);
    expect(
      requests[0]?.messages.find(
        (message) => message.role === 'assistant' && message.content === 'a'.repeat(200),
      ),
    ).toBeDefined();
  });

  it('sends auto-related files in the actual provider request', async () => {
    const provider = new ScriptedProvider([{ text: 'done' }]);
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [],
      systemPrompt: 'sys',
      contextManager: new ContextManager(new ApproxTokenizer()),
      relatedFilesProvider: async () => [
        { path: 'src/example.test.ts', source: 'naming-pair', content: 'test source text' },
      ],
    });
    for await (const _ of agent.run([{ role: 'user', content: 'inspect the example' }])) {
      void _;
    }

    const systemMessages = provider.lastRequest?.messages.filter(
      (message) => message.role === 'system',
    );
    expect(systemMessages).toHaveLength(1);
    expect(systemMessages?.[0]?.content).toContain('<related_files>');
    expect(systemMessages?.[0]?.content).toContain('test source text');
  });

  it('preserves history when the summarizer fails', async () => {
    const provider = new NullProvider({
      scripts: [
        { toolCalls: [{ id: 'tc_1', name: 'echo', arguments: { text: 'x' } }] },
        { textDeltas: ['done'] },
      ],
    });
    const failingSummarizer = async (): Promise<string> => {
      throw new Error('summarizer offline');
    };
    const mgr = new ContextManager(new ApproxTokenizer(2), {
      ...DEFAULT_BUDGET,
      total: 100,
    });
    const events: AgentEvent[] = [];
    // Snapshot request histories at call time: NullProvider keeps the live
    // array by reference, so reading lastRequest after the run would also
    // show messages appended by later turns.
    const seenRequests: string[][] = [];
    const origComplete = provider.complete.bind(provider);
    provider.complete = async function* (req) {
      seenRequests.push(req.messages.map((m) => m.role));
      yield* origComplete(req);
    };
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [EchoTool],
      systemPrompt: 'sys',
      sessionStore,
      sessionId: 'compaction-failure-1',
      contextManager: mgr,
      summarizer: failingSummarizer,
    });
    for await (const ev of agent.run([{ role: 'user', content: 'a'.repeat(200) }])) {
      events.push(ev);
    }
    // No summary was produced, so no compaction event — and the run completes.
    expect(events.some((e) => e.type === 'compaction')).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: 'session_end', reason: 'completed' });
    // The second model turn must see the FULL history: the pre-truncation
    // turns re-spliced ahead of the tool messages from the truncated turn.
    expect(seenRequests).toHaveLength(2);
    expect(seenRequests[1]).toEqual(['system', 'user', 'assistant', 'tool']);
    const userMsg = provider.lastRequest?.messages.find((m) => m.role === 'user');
    expect(userMsg?.content).toBe('a'.repeat(200));
    // The persisted transcript is complete as well.
    const loaded = await sessionStore.load('compaction-failure-1');
    expect(loaded?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
  });

  it('does not compact when history fits the budget', async () => {
    const provider = new ScriptedProvider([{ text: 'fine' }]);
    const mgr = new ContextManager(new ApproxTokenizer());
    const events: string[] = [];
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [],
      systemPrompt: 'sys',
      contextManager: mgr,
      summarizer: async () => 'x',
    });
    for await (const ev of agent.run([{ role: 'user', content: 'hi' }])) {
      if (ev.type === 'compaction') events.push('compaction');
    }
    expect(events).toEqual([]);
  });

  it('continues the loop while the summarizer runs in the background', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let summaryResolved = false;
    const summarizer = async (msgs: Message[]): Promise<string> => {
      await gate;
      summaryResolved = true;
      return `summary of ${msgs.length}`;
    };

    const provider = new ScriptedProvider([{ text: 'answer' }]);
    let modelCalledAt = 0;
    const wrapped: ModelProvider = new Proxy(provider, {
      get(target, prop, receiver) {
        if (prop === 'complete') {
          return (req: CompletionRequest) => {
            modelCalledAt = Date.now();
            return target.complete(req);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const mgr = new ContextManager(new ApproxTokenizer(2), { ...DEFAULT_BUDGET, total: 100 });
    const events: AgentEvent[] = [];
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider: wrapped,
      tools: [],
      systemPrompt: 'sys',
      contextManager: mgr,
      summarizer,
    });

    const runPromise = (async () => {
      for await (const ev of agent.run([
        { role: 'user', content: 'Start the task.' },
        { role: 'assistant', content: 'a'.repeat(200) },
        { role: 'user', content: 'Continue.' },
      ])) {
        events.push(ev);
      }
    })();

    const deadline = Date.now() + 2000;
    while (modelCalledAt === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(modelCalledAt).toBeGreaterThan(0);
    expect(summaryResolved).toBe(false);
    release?.();
    await runPromise;

    expect(events.some((e) => e.type === 'compaction')).toBe(true);
  });

  it('uses the exact counting API to confirm a local-estimate compaction', async () => {
    const provider = new ScriptedProvider([{ text: 'answer' }]);
    const exactCalls: number[] = [];
    const wrapped: ModelProvider = new Proxy(provider, {
      get(target, prop, receiver) {
        if (prop === 'capabilities') {
          return { ...target.capabilities, supportsExactCount: true };
        }
        if (prop === 'countRequestTokens') {
          return async (): Promise<number> => {
            exactCalls.push(1);
            return 1_000;
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const mgr = new ContextManager(new ApproxTokenizer(2), { ...DEFAULT_BUDGET, total: 100 });
    const events: AgentEvent[] = [];
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider: wrapped,
      tools: [],
      systemPrompt: 'sys',
      contextManager: mgr,
      summarizer: async (msgs) => `summary of ${msgs.length}`,
    });
    for await (const ev of agent.run([
      { role: 'user', content: 'Start the task.' },
      { role: 'assistant', content: 'a'.repeat(200) },
      { role: 'user', content: 'Continue.' },
    ])) {
      events.push(ev);
    }
    expect(exactCalls.length).toBeGreaterThan(0);
    expect(events.some((e) => e.type === 'compaction')).toBe(true);
  });

  it('skips compaction when the exact count is under budget', async () => {
    const provider = new ScriptedProvider([{ text: 'answer' }]);
    const wrapped: ModelProvider = new Proxy(provider, {
      get(target, prop, receiver) {
        if (prop === 'capabilities') {
          return { ...target.capabilities, supportsExactCount: true };
        }
        if (prop === 'countRequestTokens') {
          return async (): Promise<number> => 1;
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const mgr = new ContextManager(new ApproxTokenizer(2), { ...DEFAULT_BUDGET, total: 100 });
    const events: AgentEvent[] = [];
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider: wrapped,
      tools: [],
      systemPrompt: 'sys',
      contextManager: mgr,
      summarizer: async (msgs) => `summary of ${msgs.length}`,
    });
    for await (const ev of agent.run([{ role: 'user', content: 'a'.repeat(200) }])) {
      events.push(ev);
    }
    expect(events.some((e) => e.type === 'compaction')).toBe(false);
  });

  it('sends exactly one <earlier_summary> block after compaction of a resumed session', async () => {
    await sessionStore.save({
      metadata: {
        id: 'compact-1',
        title: 'old',
        cwd: '/tmp',
        model: 'm',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        summary: 'earlier dense summary',
      },
      messages: [
        { role: 'user', content: 'x'.repeat(300) },
        { role: 'assistant', content: 'y'.repeat(300) },
      ],
      fileJournal: [],
      compactionEvents: [],
    });

    const requests: CompletionRequest[] = [];

    // Emit a tool call first so the compaction applies between turns; the final
    // request (the one carrying the summary) only exists after applyCompaction.
    const provider = new ScriptedProvider([
      { toolCalls: [{ id: 'tc_1', name: 'read', arguments: { path: 'a.txt' } }] },
      { text: 'done' },
    ]);
    const wrapped: ModelProvider = new Proxy(provider, {
      get(target, prop, receiver) {
        if (prop === 'complete') {
          return (req: CompletionRequest) => {
            requests.push(req);
            return target.complete(req);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    // budget.total 300 → trigger at >270 tokens. The two 300-char resumed
    // messages (152 tokens each at 2 chars/token) plus the summary block push
    // it over the edge, but after the compaction keeps only one of them plus
    // the summary, the window drops back under 270 so the summary block
    // survives into the next request instead of being re-compacted away.
    const mgr = new ContextManager(new ApproxTokenizer(2), { ...DEFAULT_BUDGET, total: 300 });
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider: wrapped,
      tools: [
        {
          name: 'read',
          description: 'r',
          parameters: { type: 'object', properties: { path: { type: 'string' } } },
          execute: async () => {
            await new Promise((r) => setTimeout(r, 5));
            return 'file content';
          },
        },
      ],
      systemPrompt: 'operator instructions\nproject rules: preserve naming conventions',
      sessionStore,
      sessionId: 'compact-1',
      contextManager: mgr,
      summarizer: async (msgs) => `summary of ${msgs.length}`,
    });
    for await (const _ of agent.run([{ role: 'user', content: 'go' }])) {
      void _;
    }

    expect(requests.length).toBeGreaterThanOrEqual(2);
    const last = requests[requests.length - 1]!;
    const summaries = last.messages.filter(
      (m) => typeof m.content === 'string' && m.content.startsWith('<earlier_summary>'),
    );
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.role).toBe('assistant');
    expect(last.messages[0]).toMatchObject({
      role: 'system',
      content: 'operator instructions\nproject rules: preserve naming conventions',
    });
    expect(last.messages[1]).toMatchObject({ role: 'user', content: 'x'.repeat(300) });
    expect(
      last.messages.filter((message) => message.role === 'user').map((message) => message.content),
    ).toEqual(['x'.repeat(300), 'go']);
    const lastUserIndex = last.messages.map((message) => message.role).lastIndexOf('user');
    expect(last.messages[lastUserIndex + 1]).toMatchObject({ role: 'assistant' });
  });
});

describe('Agent — end-to-end long session', () => {
  it('remembers an early decision across many turns (driven by scripted provider)', async () => {
    const earlyDecision = 'The user said: preferir tabs over spaces.';
    const turns: Array<{
      text?: string;
      toolCalls?: Array<{ id: string; name: string; arguments: unknown }>;
    }> = [];
    for (let i = 0; i < 15; i++) {
      turns.push({ text: `turn ${i}: still using tabs` });
    }
    const provider = new ScriptedProvider(turns);

    await sessionStore.create({ id: 'long-1' });
    await sessionStore.appendMany('long-1', [
      { role: 'user', content: earlyDecision },
      { role: 'assistant', content: 'Understood. I will use tabs.' },
    ]);

    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [],
      systemPrompt: 'x',
      sessionStore,
      sessionId: 'long-1',
    });
    for await (const _ of agent.run([])) {
      void _;
    }
    const loaded = await sessionStore.load('long-1');
    expect(loaded?.messages.find((m) => m.content === earlyDecision)).toBeDefined();
  });
});

async function captureLastRequest(agent: Agent, initial: Message[]): Promise<CompletionRequest> {
  const _last: CompletionRequest | null = null;
  const capture = new NullProvider({
    scripts: [
      {
        textDeltas: ['captured'],
        finishReason: 'stop',
      },
    ],
  });
  const orig = agent.provider;
  void orig;
  Object.defineProperty(agent, 'provider', { value: captureProvider(capture) });
  for await (const _ of agent.run(initial)) {
    void _;
  }
  return capture.lastRequest ?? { model: '', messages: [], tools: [], max_tokens: 0 };
}

function captureProvider(capture: NullProvider): ModelProvider {
  return new Proxy(capture, {
    get(target, prop) {
      if (prop === 'complete') {
        return (req: CompletionRequest) => {
          capture.lastRequest = req;
          return target.complete(req);
        };
      }
      return Reflect.get(target, prop);
    },
  });
}

void AskAllPermissionEngine;
