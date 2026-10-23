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
  type Tool,
} from '@helion/agent-core';
import { ApproxTokenizer, ContextManager, DEFAULT_BUDGET } from '@helion/context';
import { type McpClient, mcpToolToHelion } from '@helion/mcp';
import { StaticPermissionEngine } from '@helion/permissions';
import { SessionStore } from '@helion/sessions';
import { load } from 'js-yaml';
import { runLegacyVerifier } from '../shared/shell.js';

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

class FakeMcpClient implements Pick<McpClient, 'callTool'> {
  constructor(private readonly workdir: string) {}
  async callTool(
    name: string,
    args: unknown,
  ): Promise<{
    content: Array<{ type: 'text'; text: string }>;
    isError: boolean;
  }> {
    const a = (args ?? {}) as Record<string, unknown>;
    if (name === 'read_file') {
      const p = typeof a.path === 'string' ? a.path : '';
      try {
        const text = await fsp.readFile(path.join(this.workdir, p), 'utf8');
        return { content: [{ type: 'text', text }], isError: false };
      } catch (err) {
        return {
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          isError: true,
        };
      }
    }
    if (name === 'list_directory') {
      const p = typeof a.path === 'string' ? a.path : '.';
      try {
        const entries = await fsp.readdir(path.join(this.workdir, p));
        return { content: [{ type: 'text', text: entries.join('\n') }], isError: false };
      } catch (err) {
        return {
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          isError: true,
        };
      }
    }
    return { content: [{ type: 'text', text: `unknown tool: ${name}` }], isError: true };
  }
}

/** Build a schema-valid prefill message from loose YAML `{role, content}` data. */
function toPrefillMessage(role: string, content: string): Message {
  if (role === 'assistant') return { role: 'assistant', content, finish_reason: 'stop' };
  if (role === 'system') return { role: 'system', content };
  if (role === 'tool') return { role: 'tool', tool_call_id: '', name: '', content };
  return { role: 'user', content };
}

function buildMcpTools(workdir: string): Tool[] {
  const client = new FakeMcpClient(workdir);
  return [
    mcpToolToHelion({
      client: client as unknown as McpClient,
      serverId: 'demo',
      descriptor: {
        name: 'read_file',
        description: 'Read a file as UTF-8 (MCP demo).',
        inputSchema: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
        },
      },
    }),
    mcpToolToHelion({
      client: client as unknown as McpClient,
      serverId: 'demo',
      descriptor: {
        name: 'list_directory',
        description: 'List entries in a directory (MCP demo).',
        inputSchema: {
          type: 'object',
          properties: { path: { type: 'string' } },
        },
      },
    }),
  ];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const casesPath = path.resolve('evals/v4/cases.yaml');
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
    console.warn(`[eval:v4] [${tag}] ${c.id}  (${result.durationMs}ms)`);
    if (result.status === 'fail') console.warn(`         ${result.details}`);
    if (result.status === 'pass') pass += 1;
    else fail += 1;
  }
  console.warn('');
  console.warn(`[eval:v4] ${pass}/${pass + fail} passed`);
  process.exit(fail > 0 ? 1 : 0);
}

async function runCase(
  c: Case,
  defaults: CasesFile['defaults'],
): Promise<{ status: 'pass' | 'fail'; details: string; durationMs: number }> {
  const start = Date.now();
  const workdir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-eval-v4-'));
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

    const provider = new StubProvider('stub/helion-v4', c.script);
    const agent = new Agent({
      provider,
      tools: buildMcpTools(workdir),
      systemPrompt: 'be brief. prefer mcp_demo_* tools when available.',
      sessionStore,
      sessionId: c.session_id,
      // Honour the permission rules declared in `cases.yaml`. Without them the
      // agent falls back to the read-only engine and every MCP tool call is
      // denied, so the round-trip case could never observe the tool result.
      permissions: new StaticPermissionEngine({
        allow: defaults.permissions.allow ?? [],
        deny: defaults.permissions.deny ?? [],
      }),
      ...(mgr ? { contextManager: mgr, summarizer } : {}),
      maxSteps: c.max_turns ?? 8,
    });

    for await (const _ of agent.run([{ role: 'user', content: c.prompt }])) {
      void _;
    }

    if (c.verify_js) {
      // The oracle runs against a copy of the workspace outside it, so the
      // agent cannot edit the file that decides whether it passed.
      const r = await runLegacyVerifier(workdir, c.verify_js);
      if (r.exitCode !== 0) {
        return {
          status: 'fail',
          details: `verify_js failed (exit ${r.exitCode}): ${r.stderr.slice(0, 400) || r.stdout.slice(0, 400)}`,
          durationMs: Date.now() - start,
        };
      }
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
