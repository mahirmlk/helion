#!/usr/bin/env node
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {
  Agent,
  type CompletionChunk,
  type CompletionRequest,
  type Message,
  type ModelProvider,
  type ProviderId,
  textResult,
} from '@helion/agent-core';
import { ApproxTokenizer, ContextManager, DEFAULT_BUDGET } from '@helion/context';
import { SessionStore } from '@helion/sessions';
import { load } from 'js-yaml';

type SetupFile = { path: string; content: string };

type ScriptedTurn = {
  text?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
};

type Case = {
  id: string;
  prompt: string;
  setup_files?: SetupFile[];
  script: ScriptedTurn[];
  session_id: string;
  resume_session_id?: string;
  prefill_messages?: Array<{ role: string; content: string }>;
  verify_js?: string;
  expect_in_session?: string;
  compaction_budget?: number;
  max_turns: number;
};

type CasesFile = {
  version: number;
  defaults: { max_turns: number; permissions: { allow?: string[]; deny?: string[] } };
  cases: Case[];
};

class StubProvider implements ModelProvider {
  readonly id: ProviderId = 'custom';
  readonly model: string;
  readonly capabilities = {
    toolCalling: 'native' as const,
    streaming: 'sse' as const,
    maxContextTokens: 200_000,
    supportsImages: true,
    supportsPromptCache: false,
  };
  public callCount = 0;
  public lastRequest: CompletionRequest | null = null;
  constructor(
    model: string,
    private readonly script: ScriptedTurn[],
  ) {
    this.model = model;
  }
  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    this.lastRequest = req;
    const turn = this.script[this.callCount];
    this.callCount += 1;
    yield { type: 'message_start' };
    if (turn?.text) {
      for (const ch of turn.text) yield { type: 'text_delta', text: ch };
    }
    for (const tc of turn?.toolCalls ?? []) {
      yield { type: 'tool_call_start', id: tc.id, name: tc.name };
      yield { type: 'tool_call_delta', id: tc.id, arguments_delta: '' };
      yield { type: 'tool_call_end', id: tc.id, name: tc.name, arguments: tc.arguments };
    }
    yield {
      type: 'message_end',
      finish_reason: turn?.toolCalls?.length ? 'tool_use' : 'stop',
    };
  }
  async countTokens(_t: string): Promise<number> {
    return 0;
  }

  estimateTokens(_t: string): number {
    return 0;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const casesPath = path.resolve('evals/v3/cases.yaml');
  const raw = load(await fsp.readFile(casesPath, 'utf8')) as CasesFile;
  const filter = args.find((a) => !a.startsWith('--'));
  const selected = filter ? raw.cases.filter((c) => c.id === filter) : raw.cases;
  if (selected.length === 0) {
    console.error(`No cases matched filter: ${filter}`);
    process.exit(2);
  }
  let pass = 0;
  let fail = 0;
  for (const c of selected) {
    const result = await runCase(c, raw.defaults);
    const tag = result.status === 'pass' ? 'PASS' : 'FAIL';
    console.warn(`[eval] [${tag}] ${c.id}  (${result.durationMs}ms)`);
    if (result.status === 'fail') console.warn(`        ${result.details}`);
    if (result.status === 'pass') pass += 1;
    else fail += 1;
  }
  console.warn('');
  console.warn(`[eval] ${pass}/${pass + fail} passed`);
  process.exit(fail > 0 ? 1 : 0);
}

/** Build a schema-valid prefill message from loose YAML `{role, content}` data. */
function toPrefillMessage(role: string, content: string): Message {
  if (role === 'assistant') return { role: 'assistant', content, finish_reason: 'stop' };
  if (role === 'system') return { role: 'system', content };
  if (role === 'tool') return { role: 'tool', tool_call_id: '', name: '', content };
  return { role: 'user', content };
}

async function runCase(
  c: Case,
  defaults: CasesFile['defaults'],
): Promise<{ status: 'pass' | 'fail'; details: string; durationMs: number }> {
  const start = Date.now();
  const workdir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-eval-v3-'));
  // The session store keeps `helion.db` (plus its `-wal`/`-shm` sidecars)
  // open. On Windows the open handle makes the temporary directory
  // undeletable (`EBUSY`), so the store has to be closed before cleanup.
  let sessionStore: SessionStore | null = null;
  try {
    if (c.setup_files) {
      for (const f of c.setup_files) {
        const abs = path.join(workdir, f.path);
        await fsp.mkdir(path.dirname(abs), { recursive: true });
        await fsp.writeFile(abs, f.content, 'utf8');
      }
    }
    const sessionDir = path.join(workdir, 'sessions');
    sessionStore = new SessionStore(sessionDir);
    await sessionStore.init();

    if (c.resume_session_id) {
      await sessionStore.create({ id: c.resume_session_id });
      if (c.prefill_messages) {
        await sessionStore.appendMany(
          c.resume_session_id,
          c.prefill_messages.map((m): Message => toPrefillMessage(m.role, m.content)),
        );
      }
    }

    const summarizer = async (msgs: Message[]): Promise<string> =>
      `summary: ${msgs.length} earlier messages`;
    const mgr = c.compaction_budget
      ? new ContextManager(new ApproxTokenizer(2), {
          ...DEFAULT_BUDGET,
          total: c.compaction_budget,
        })
      : undefined;

    const provider = new StubProvider('stub/helion-v3', c.script);
    const agent = new Agent({
      provider,
      tools: [
        {
          name: 'read',
          description: 'read a file',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
          },
          execute: async (args) => {
            const p = (args as { path: string }).path;
            return textResult(await fsp.readFile(path.join(workdir, p), 'utf8'));
          },
        },
      ],
      systemPrompt: 'be brief',
      sessionStore,
      sessionId: c.session_id,
      ...(mgr ? { contextManager: mgr, summarizer } : {}),
      maxSteps: c.max_turns ?? 8,
    });

    for await (const _ of agent.run([{ role: 'user', content: c.prompt }])) {
      void _;
    }

    if (c.expect_in_session) {
      const needle: string = c.expect_in_session;
      const loaded = await sessionStore.load(c.session_id);
      const matches = loaded?.messages.some(
        (m) => typeof m.content === 'string' && m.content.includes(needle),
      );
      if (!matches) {
        return {
          status: 'fail',
          details: `expected session to contain a message with content including "${c.expect_in_session}"`,
          durationMs: Date.now() - start,
        };
      }
    }

    if (c.verify_js) {
      const verifyFile = path.join(workdir, '.helion-verify.mjs');
      const prelude = "import fs from 'node:fs';\nimport path from 'node:path';\n";
      await fsp.writeFile(verifyFile, prelude + c.verify_js, 'utf8');
      const { spawn } = await import('node:child_process');
      const exitCode = await new Promise<number>((resolve) => {
        const child = spawn(process.execPath, [verifyFile], {
          cwd: workdir,
          windowsHide: true,
        });
        let stderr = '';
        child.stderr.on('data', (d: Buffer) => {
          stderr += d.toString('utf8');
        });
        child.on('close', (code) => resolve(code ?? -1));
        void stderr;
      });
      if (exitCode !== 0) {
        return {
          status: 'fail',
          details: `verify_js failed (exit ${exitCode})`,
          durationMs: Date.now() - start,
        };
      }
    }
    void defaults;
    return { status: 'pass', details: '', durationMs: Date.now() - start };
  } catch (err) {
    return {
      status: 'fail',
      details: `error: ${err instanceof Error ? err.message : String(err)}`,
      durationMs: Date.now() - start,
    };
  } finally {
    await sessionStore?.close();
    await fsp.rm(workdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

void main;
await main();
