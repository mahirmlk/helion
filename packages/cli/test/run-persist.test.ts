import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CompletionChunk,
  CompletionRequest,
  Message,
  ModelProvider,
  ProviderId,
  Tool,
} from '@helion/agent-core';
import { AutoApprovePermissionEngine } from '@helion/agent-core';
import { FileStore, WorkspaceLeaseHeldError } from '@helion/fs';
import { SessionStore } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runOnce } from '../src/commands/run.js';
import { listBuiltInTools } from '../src/lib/built-in-tools.js';
import { projectSessionsDir } from '../src/lib/paths.js';
import { newUndoRedoState, pushUndo, redo, undo } from '../src/lib/undo-redo.js';

let dataDir: string;
let cwd: string;

/**
 * A provider that calls one tool and then answers.
 *
 * The transcript has to survive `--persist`: the prompt, the assistant's
 * tool call, the tool's result and the final answer.
 */
class ScriptedProvider implements ModelProvider {
  readonly id: ProviderId = 'custom';
  readonly model = 'scripted/model';
  readonly capabilities = {
    toolCalling: 'native' as const,
    streaming: 'sse' as const,
    maxContextTokens: 4096,
    supportsImages: false,
    supportsPromptCache: false,
  };
  callCount = 0;

  constructor(
    private readonly firstToolCall: { name: string; arguments: Record<string, unknown> } = {
      name: 'read',
      arguments: { path: 'a.txt' },
    },
  ) {}

  async *complete(_req: CompletionRequest): AsyncIterable<CompletionChunk> {
    this.callCount += 1;
    yield { type: 'message_start' };
    if (this.callCount === 1) {
      yield { type: 'tool_call_start', id: 'tc_1', name: this.firstToolCall.name };
      yield {
        type: 'tool_call_end',
        id: 'tc_1',
        name: this.firstToolCall.name,
        arguments: this.firstToolCall.arguments,
      };
      yield { type: 'message_end', finish_reason: 'tool_use' };
      return;
    }
    yield { type: 'text_delta', text: 'the answer' };
    yield { type: 'message_end', finish_reason: 'stop' };
  }

  estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }

  async countTokens(text: string): Promise<number> {
    return this.estimateTokens(text);
  }
}

const readTool: Tool = {
  name: 'read',
  description: 'Read a file',
  parameters: { type: 'object', properties: { path: { type: 'string' } } },
  execute: async () => 'file content',
};

beforeEach(async () => {
  dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-run-persist-'));
  cwd = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-run-cwd-'));
});

afterEach(async () => {
  await fsp.rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  await fsp.rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('helion run sessions and persistence (IMP-037)', () => {
  it('refuses a concurrent one-shot run in the same workspace', async () => {
    let signalStarted: (() => void) | undefined;
    let finishProvider: (() => void) | undefined;
    const providerStarted = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const providerGate = new Promise<void>((resolve) => {
      finishProvider = resolve;
    });
    const slowProvider: ModelProvider = {
      id: 'custom',
      model: 'scripted/slow',
      capabilities: {
        toolCalling: 'native',
        streaming: 'sse',
        maxContextTokens: 4096,
        supportsImages: false,
        supportsPromptCache: false,
      },
      async *complete() {
        signalStarted?.();
        await providerGate;
        yield { type: 'text_delta', text: 'done' };
        yield { type: 'message_end', finish_reason: 'stop' };
      },
      estimateTokens: () => 0,
      async countTokens() {
        return 0;
      },
    };
    const options = {
      prompt: 'work',
      provider: slowProvider,
      tools: [],
      systemPrompt: 'be brief',
      cwd,
      env: {},
      dataDir,
    };
    const first = runOnce(options);
    await providerStarted;
    await expect(runOnce(options)).rejects.toBeInstanceOf(WorkspaceLeaseHeldError);
    finishProvider?.();
    await expect(first).resolves.toMatchObject({ reason: 'completed' });
  });

  it('persists the complete transcript', async () => {
    const result = await runOnce({
      prompt: 'read a.txt',
      provider: new ScriptedProvider(),
      tools: [readTool],
      systemPrompt: 'be brief',
      cwd,
      env: {},
      sessionId: 'sess_persist',
      persist: true,
      dataDir,
    });

    expect(result.reason).toBe('completed');

    const store = new SessionStore(projectSessionsDir(cwd, dataDir));
    try {
      await store.init();
      const saved = await store.load('sess_persist');
      const messages = saved?.messages ?? [];
      const roles = messages.map((m) => m.role);

      // The audit writer must not create the session row first: the model and
      // cwd recorded here are the ones the runner knows, not store defaults.
      expect(saved?.metadata.model).toBe('scripted/model');
      expect(saved?.metadata.cwd).toBe(cwd);
      expect(await store.hasReplay('sess_persist')).toBe(true);
      expect((await store.loadAuditEvents('sess_persist')).length).toBeGreaterThan(0);

      // The prompt, the assistant's tool call, the tool's result and the
      // answer.
      expect(roles).toContain('user');
      expect(roles).toContain('assistant');
      expect(roles).toContain('tool');

      const user = messages.find((m) => m.role === 'user');
      expect(user?.content).toBe('read a.txt');

      const assistantWithCall = messages.find(
        (m) => m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0,
      );
      expect(assistantWithCall?.tool_calls?.[0]?.name).toBe('read');
      expect(assistantWithCall?.tool_calls?.[0]?.arguments).toEqual({ path: 'a.txt' });

      const tool = messages.find((m) => m.role === 'tool');
      expect(tool?.content).toContain('file content');
      expect(tool?.name).toBe('read');

      const answer = messages.find(
        (m) => m.role === 'assistant' && (!m.tool_calls || m.tool_calls.length === 0),
      );
      expect(answer?.content).toBe('the answer');
    } finally {
      await store.close();
    }
  });

  it('returns the transcript to its caller', async () => {
    const result = await runOnce({
      prompt: 'read a.txt',
      provider: new ScriptedProvider(),
      tools: [readTool],
      systemPrompt: 'be brief',
      cwd,
      env: {},
      sessionId: 'sess_persist',
      persist: true,
      dataDir,
    });

    const roles = result.messages.map((m: Message) => m.role);
    expect(roles).toContain('user');
    expect(roles).toContain('assistant');
    expect(roles).toContain('tool');
  });

  it('keeps transcript messages transient without --persist while storing the session row', async () => {
    await runOnce({
      prompt: 'read a.txt',
      provider: new ScriptedProvider(),
      tools: [readTool],
      systemPrompt: 'be brief',
      cwd,
      env: {},
      sessionId: 'sess_no_persist',
      dataDir,
    });

    const store = new SessionStore(projectSessionsDir(cwd, dataDir));
    try {
      await store.init();
      const saved = await store.load('sess_no_persist');
      expect(saved?.messages ?? []).toHaveLength(0);
      expect(saved?.metadata.model).toBe('scripted/model');
    } finally {
      await store.close();
    }
  });

  it('journals an explicitly allowed write when transcript persistence is off', async () => {
    await runOnce({
      prompt: 'create the output file',
      provider: new ScriptedProvider({
        name: 'write',
        arguments: { path: 'created.txt', content: 'recoverable' },
      }),
      tools: await listBuiltInTools({ cwd, env: process.env as Record<string, string> }),
      systemPrompt: 'be brief',
      cwd,
      env: process.env as Record<string, string>,
      permissions: new AutoApprovePermissionEngine(),
      sessionId: 'sess_unpersisted_write',
      dataDir,
    });

    expect(await fsp.readFile(path.join(cwd, 'created.txt'), 'utf8')).toBe('recoverable');
    const store = new SessionStore(projectSessionsDir(cwd, dataDir));
    try {
      await store.init();
      const saved = await store.load('sess_unpersisted_write');
      expect(saved?.messages ?? []).toHaveLength(0);
      expect(saved?.fileJournal).toEqual([
        expect.objectContaining({
          path: 'created.txt',
          content: '',
          previousExists: false,
          nextContent: 'recoverable',
          nextExists: true,
        }),
      ]);
      const journalEntry = saved?.fileJournal[0];
      if (!journalEntry) throw new Error('the allowed write was not journaled');
      const restoreStore = await FileStore.create(cwd);
      const undoState = newUndoRedoState();
      pushUndo(undoState, journalEntry);
      await expect(undo(undoState, restoreStore)).resolves.toMatchObject({
        restored: { path: 'created.txt', content: null },
      });
      await expect(fsp.access(path.join(cwd, 'created.txt'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      await redo(undoState, restoreStore);
      await expect(fsp.readFile(path.join(cwd, 'created.txt'), 'utf8')).resolves.toBe(
        'recoverable',
      );
    } finally {
      await store.close();
    }
  });

  it('persists the proposed plan with a result for every call', async () => {
    // The plan path ends the turn without executing anything, but the stored
    // transcript still needs an answer for each tool call. A `tool_use` with
    // nothing to answer it is not a valid transcript, and an Anthropic-class
    // API rejects it on resume.
    const provider = new ScriptedProvider();
    const result = await runOnce({
      prompt: 'plan it',
      provider,
      tools: [readTool],
      systemPrompt: 'be brief',
      cwd,
      env: {},
      sessionId: 'sess_plan',
      persist: true,
      dataDir,
      plan: true,
    });

    expect(result.reason).toBe('plan');

    const store = new SessionStore(projectSessionsDir(cwd, dataDir));
    try {
      await store.init();
      const saved = await store.load('sess_plan');
      const messages = saved?.messages ?? [];
      expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);

      const assistant = messages[1];
      expect(assistant?.role).toBe('assistant');
      if (assistant?.role === 'assistant') {
        expect(assistant.tool_calls?.[0]?.id).toBe('tc_1');
      }
      const answer = messages[2];
      expect(answer?.role).toBe('tool');
      if (answer?.role === 'tool') {
        expect(answer.tool_call_id).toBe('tc_1');
        expect(answer.content).toContain('not executed');
      }

      // And no assistant message is empty.
      for (const m of messages) {
        if (m.role !== 'assistant') continue;
        expect(m.content.length > 0 || (m.tool_calls?.length ?? 0) > 0).toBe(true);
      }
    } finally {
      await store.close();
    }
  });
});
