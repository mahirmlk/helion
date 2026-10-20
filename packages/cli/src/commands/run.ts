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
  const agent = new AgentClass({
    provider: opts.provider,
    tools: opts.tools,
    systemPrompt: opts.systemPrompt,
    cwd: opts.cwd,
    env: opts.env,
    permissions: opts.permissions ?? new StaticPermissionEngine({}),
    onPermissionRequest: () => Promise.resolve('deny' as const),
  });
  const collected: Message[] = [{ role: 'user', content: opts.prompt }];
  const start = collected.length;
  let reason: RunResult['reason'] = 'completed';
  let finalText = '';
  let aborted = false;
  const planSteps: RunResult['planSteps'] = [];
  const ac = new AbortController();
  process.once('SIGINT', () => {
    aborted = true;
    ac.abort();
  });

  const replayLines: string[] = [];
  const source = opts.record
    ? recordReplay(agent.run(collected), (l) => {
        replayLines.push(l);
      })
    : agent.run(collected);

  for await (const ev of source) {
    opts.onEvent?.(ev);
    if (ev.type === 'text_delta') finalText += ev.delta;
    if (ev.type === 'error') {
      reason = 'error';
    }
    if (ev.type === 'plan_proposed') {
      planSteps.push(...ev.steps);
    }
    if (ev.type === 'session_end') {
      reason = aborted ? 'aborted' : ev.reason;
      break;
    }
  }
  void ac;

  if (opts.record && opts.sessionId) {
    const store = new SessionStore(projectSessionsDir(opts.cwd, opts.dataDir));
    try {
      await store.init();
      await store.appendReplayLines(opts.sessionId, replayLines);
    } finally {
      await store.close();
    }
  }

  if (opts.persist && opts.sessionId) {
    const store = new SessionStore(projectSessionsDir(opts.cwd, opts.dataDir));
    try {
      await store.init();
      const existing = await store.load(opts.sessionId);
      if (existing) {
        existing.messages.push(...collected.slice(start));
        await store.save(existing);
      } else {
        await store.create({ id: opts.sessionId, cwd: opts.cwd, model: opts.provider.model });
        const created = await store.load(opts.sessionId);
        if (created) {
          created.messages.push(...collected.slice(start));
          await store.save(created);
        }
      }
    } finally {
      await store.close();
    }
  }

  return { messages: collected, finalText, planSteps, reason };
}
