import {
  type AgentEvent,
  type Message,
  type ModelProvider,
  type PermissionEngine,
  type Tool,
  recordReplay,
} from '@helion/agent-core';
import { buildAgent } from '@helion/context';
import { acquireWorkspaceLease } from '@helion/fs';
import { StaticPermissionEngine } from '@helion/permissions';
import { SessionStore } from '@helion/sessions';
import { builtInFileStore } from '../lib/built-in-tools.js';
import { createEditGhostCallbacks } from '../lib/edit-ghost.js';
import { HistoryBuilder } from '../lib/history-builder.js';
import { ensureProjectSessionsDir, workspaceLeaseDir } from '../lib/paths.js';
import { attachSessionJournal } from '../lib/session-journal.js';
import { outcomeForTerminal } from '../lib/turn-outcome.js';

export type RunOptions = {
  prompt: string;
  provider: ModelProvider;
  tools: Tool[];
  systemPrompt: string;
  cwd: string;
  env: Readonly<Record<string, string>>;
  sessionId?: string;
  persist?: boolean;
  dataDir?: string;
  plan?: boolean;
  /** Record every AgentEvent as a JSONL replay for deterministic replay. */
  record?: boolean;
  /** The permission rules that apply to this run. */
  permissions?: PermissionEngine;
  /** Called for every AgentEvent, e.g. to feed a direct-to-buffer painter. */
  onEvent?: (ev: AgentEvent) => void;
};

export type RunResult = {
  messages: Message[];
  finalText: string;
  planSteps: Array<{ id: string; tool: string; args: unknown; rationale: string }>;
  reason: 'completed' | 'aborted' | 'error' | 'max_steps' | 'budget_exceeded' | 'plan';
};

export async function runOnce(opts: RunOptions): Promise<RunResult> {
  const lease = await acquireWorkspaceLease(opts.cwd, workspaceLeaseDir(opts.dataDir));
  try {
    return await runOnceWithLease(opts);
  } finally {
    await lease.release();
  }
}

async function runOnceWithLease(opts: RunOptions): Promise<RunResult> {
  // Ctrl-C aborts the run: the signal reaches the agent, so a tool in
  // flight is cancelled rather than the run finishing anyway.
  const ac = new AbortController();
  const onSigint = (): void => {
    ac.abort();
  };
  // Every identified run gets a durable session row so its file-mutation
  // journal remains available even when transcript persistence is disabled.
  let store: SessionStore | undefined;
  if (opts.sessionId) {
    store = new SessionStore(ensureProjectSessionsDir(opts.cwd, opts.dataDir));
    try {
      await store.init();
      // Create the row before the agent's first audit/journal append so metadata
      // reflects the model and workspace known to this runner. Only `--persist`
      // opts the transcript into the session store.
      const existing = await store.load(opts.sessionId);
      if (!existing) {
        await store.create({ id: opts.sessionId, cwd: opts.cwd, model: opts.provider.model });
      }
    } catch (error) {
      await store.close().catch(() => {});
      throw error;
    }
  }
  // The product FileStore refuses mutation without this journal. This also
  // covers explicitly allowed writes in a non-persistent one-shot run.
  if (store && opts.sessionId) {
    attachSessionJournal(builtInFileStore(), store, opts.sessionId, opts.cwd);
  }
  const ghost =
    opts.plan === true
      ? undefined
      : createEditGhostCallbacks(builtInFileStore(), (event) => opts.onEvent?.(event));
  let agent: ReturnType<typeof buildAgent>;
  try {
    agent = buildAgent({
      provider: opts.provider,
      tools: opts.tools,
      systemPrompt: opts.systemPrompt,
      cwd: opts.cwd,
      env: opts.env,
      permissions: opts.permissions ?? new StaticPermissionEngine({}),
      abortSignal: ac.signal,
      onPermissionRequest: () => Promise.resolve('deny' as const),
      ...(ghost
        ? {
            onToolCallDelta: ghost.onToolCallDelta,
            onToolCallEnd: ghost.onToolCallEnd,
          }
        : {}),
      ...(opts.plan !== undefined ? { plan: opts.plan } : {}),
      ...(store && opts.sessionId
        ? {
            sessionId: opts.sessionId,
            traceStore: store,
            auditStore: store,
            ...(opts.persist ? { sessionStore: store } : {}),
          }
        : {}),
    });
  } catch (error) {
    await store?.close();
    throw error;
  }
  process.on('SIGINT', onSigint);
  // The transcript is rebuilt from the event stream: the agent's events
  // carry the assistant's text, its tool calls and the tool results, which
  // together are what a provider expects to see next turn.
  const builder = new HistoryBuilder();
  const prompt: Message = { role: 'user', content: opts.prompt };
  let reason: RunResult['reason'] = 'completed';
  let lastVerificationStatus: string | null = null;
  let finalText = '';
  const aborted = false;
  const planSteps: RunResult['planSteps'] = [];

  const replayLines: string[] = [];
  const source =
    opts.record && !store
      ? recordReplay(agent.run([prompt]), (l) => {
          replayLines.push(l);
        })
      : agent.run([prompt]);

  try {
    for await (const ev of source) {
      opts.onEvent?.(ev);
      builder.push(ev);
      if (ev.type === 'text_delta') finalText += ev.delta;
      if (ev.type === 'verification') {
        lastVerificationStatus = ev.result.status;
      }
      if (ev.type === 'error') {
        reason = 'error';
      }
      if (ev.type === 'plan_proposed') {
        planSteps.push(...ev.steps);
      }
      if (ev.type === 'session_end') {
        reason = aborted || ac.signal.aborted ? 'aborted' : ev.reason;
        break;
      }
    }

    // The prompt is part of the transcript: without it the session would
    // start with the assistant's answer and no question.
    const messages: Message[] = [prompt, ...builder.drain()];

    if (opts.record && opts.sessionId && !store) {
      store = new SessionStore(ensureProjectSessionsDir(opts.cwd, opts.dataDir));
      await store.init();
      await store.appendReplayLines(opts.sessionId, replayLines);
    }

    if (store && opts.sessionId) {
      try {
        await store.recordOutcome(
          opts.sessionId,
          outcomeForTerminal(reason, lastVerificationStatus),
        );
      } catch {
        // best-effort: the outcome label stays absent rather than wrong
      }
    }

    return { messages, finalText, planSteps, reason };
  } finally {
    ghost?.reset();
    // The agent persists its own transcript for `--persist`. Wait for those
    // fire-and-forget appends before the store closes.
    await agent.flushSessionWrites();
    process.off('SIGINT', onSigint);
    await store?.close();
  }
}
