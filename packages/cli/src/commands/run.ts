import {
  Agent,
  type AgentEvent,
  type Message,
  type ModelProvider,
  type PermissionEngine,
  PlanAgent,
  type Tool,
  recordReplay,
} from '@helion/agent-core';
import { StaticPermissionEngine } from '@helion/permissions';
import { SessionStore } from '@helion/sessions';
import { HistoryBuilder } from '../lib/history-builder.js';
import { projectSessionsDir } from '../lib/paths.js';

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
  const AgentClass = opts.plan ? PlanAgent : Agent;
  // Ctrl-C aborts the run: the signal reaches the agent, so a tool in
  // flight is cancelled rather than the run finishing anyway.
  const ac = new AbortController();
  const onSigint = (): void => {
    ac.abort();
  };
  // A durable trace and security audit need a session directory. `--record`
  // and `--persist` both opt into that; ordinary one-shot runs stay in memory.
  let store: SessionStore | undefined;
  if (opts.sessionId && (opts.record || opts.persist)) {
    store = new SessionStore(projectSessionsDir(opts.cwd, opts.dataDir));
    await store.init();
  }
  process.on('SIGINT', onSigint);
  const agent = new AgentClass({
    provider: opts.provider,
    tools: opts.tools,
    systemPrompt: opts.systemPrompt,
    cwd: opts.cwd,
    env: opts.env,
    permissions: opts.permissions ?? new StaticPermissionEngine({}),
    abortSignal: ac.signal,
    onPermissionRequest: () => Promise.resolve('deny' as const),
    ...(store && opts.sessionId
      ? {
          sessionId: opts.sessionId,
          traceStore: store,
          auditStore: store,
        }
      : {}),
  });
  // The transcript is rebuilt from the event stream: the agent's events
  // carry the assistant's text, its tool calls and the tool results, which
  // together are what a provider expects to see next turn.
  const builder = new HistoryBuilder();
  const prompt: Message = { role: 'user', content: opts.prompt };
  let reason: RunResult['reason'] = 'completed';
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
      store = new SessionStore(projectSessionsDir(opts.cwd, opts.dataDir));
      await store.init();
      await store.appendReplayLines(opts.sessionId, replayLines);
    }

    if (opts.persist && opts.sessionId) {
      if (!store) {
        store = new SessionStore(projectSessionsDir(opts.cwd, opts.dataDir));
        await store.init();
      }
      const existing = await store.load(opts.sessionId);
      if (existing) {
        existing.messages.push(...messages);
        await store.save(existing);
      } else {
        await store.create({ id: opts.sessionId, cwd: opts.cwd, model: opts.provider.model });
        const created = await store.load(opts.sessionId);
        if (created) {
          created.messages.push(...messages);
          await store.save(created);
        }
      }
    }

    return { messages, finalText, planSteps, reason };
  } finally {
    process.off('SIGINT', onSigint);
    await store?.close();
  }
}
