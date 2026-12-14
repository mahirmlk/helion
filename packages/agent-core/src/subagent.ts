import { Agent } from './agent.js';
import { permissionArgumentsDigest } from './authorization.js';
import { ReadonlyPermissionEngine } from './permissions.js';
import type { ModelProvider } from './provider.js';
import { errorResult, textResult } from './types.js';
import type { PermissionEngine, PermissionRequestHandler, Tool } from './types.js';

export const SUBAGENT_SYSTEM_PROMPT = `You are a focused subagent working in an isolated context.

You have no memory of the parent conversation. Complete the single task you are given using the tools available to you, then report your findings concisely.

Guidelines:
- Stay focused on the assigned task. Do not wander into unrelated work.
- Prefer read-only investigation unless the task requires a change.
- If you hit an error, report it and try a reasonable alternative.
- End with a short summary of what you did and found.`;

export const REVIEW_SYSTEM_PROMPT = `You are a reviewer subagent working in a fresh, unbiased context.

Review the target you are given (a file, a diff, or a plan) for correctness, security, performance, maintainability, and style. You may read files to understand context.

Report your findings as:
- ISSUE: blocking problems that must be fixed
- SUGGESTION: non-blocking improvements worth considering
- NOTE: observations for the author

Be specific and reference file paths where possible. End with a verdict line: APPROVE or REQUEST_CHANGES.`;

export type SubagentResult = {
  text: string;
  toolCalls: number;
  steps: number;
};

export type RunSubagentOptions = {
  provider: ModelProvider;
  prompt: string;
  systemPrompt: string;
  tools: Tool[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  abortSignal?: AbortSignal;
  maxSteps?: number;
  maxTokens?: number;
  permissions?: PermissionEngine;
  onPermissionRequest?: PermissionRequestHandler;
  /** Parent run's usage tracker, so delegated tokens count against the same
   *  budget as the parent's. */
  usage?: import('./usage.js').UsageTracker;
};

/**
 * Conservative fallback when no permission engine is supplied for a subagent:
 * the shared read-only engine (reads allowed; shell, writes, network denied)
 * unless the parent explicitly passes an engine in `permissions`.
 */

export async function runSubagent(opts: RunSubagentOptions): Promise<SubagentResult> {
  const agent = new Agent({
    provider: opts.provider,
    tools: opts.tools,
    systemPrompt: opts.systemPrompt,
    cwd: opts.cwd,
    env: opts.env,
    permissions: opts.permissions ?? new ReadonlyPermissionEngine(),
    ...(opts.onPermissionRequest !== undefined
      ? { onPermissionRequest: opts.onPermissionRequest }
      : {}),
    ...(opts.abortSignal !== undefined ? { abortSignal: opts.abortSignal } : {}),
    ...(opts.maxSteps !== undefined ? { maxSteps: opts.maxSteps } : {}),
    ...(opts.maxTokens !== undefined ? { maxTokens: opts.maxTokens } : {}),
    ...(opts.usage !== undefined ? { usage: opts.usage } : {}),
  });

  let text = '';
  let toolCalls = 0;
  let steps = 0;
  for await (const ev of agent.run([{ role: 'user', content: opts.prompt }])) {
    if (ev.type === 'text_delta') text += ev.delta;
    if (ev.type === 'tool_call_end') toolCalls += 1;
    if (ev.type === 'status' && ev.status === 'thinking') steps += 1;
  }
  return { text, toolCalls, steps };
}

/**
 * A named subagent definition (from `.helion/agents/*.json` or a plugin).
 * When the model spawns a subagent whose `name` matches a definition, the
 * definition's tool allow/deny lists, system prompt additions, and model
 * pin are enforced by the subagent tool itself — the model cannot widen
 * them by rewording the task.
 */
export type SubagentDefinitionLike = {
  name: string;
  systemPrompt?: string;
  model?: string;
  toolAllow?: string[];
  toolDeny?: string[];
};

export type SubagentToolOptions = {
  tools: Tool[];
  systemPrompt?: string;
  defaultMaxSteps?: number;
  defaultMaxTokens?: number;
  /**
   * When set, the sub-agent runs on this provider instead of the parent's
   * context provider. Use this to route delegated work to a cheap small model
   * while the main loop keeps the big model.
   */
  provider?: ModelProvider;
  /**
   * Named definitions keyed by the label the model passes as `name`.
   * Definitions are matched case-sensitively on the trimmed label.
   */
  definitions?: ReadonlyMap<string, SubagentDefinitionLike>;
};

function filterToolsByDefinition(
  tools: Tool[],
  definition: SubagentDefinitionLike,
): { tools: Tool[]; note: string } {
  let out = tools;
  const notes: string[] = [];
  if (definition.toolAllow && definition.toolAllow.length > 0) {
    const allow = new Set(definition.toolAllow);
    out = out.filter((t) => allow.has(t.name));
    notes.push(`allowlist ${[...allow].join(',')}`);
  }
  if (definition.toolDeny && definition.toolDeny.length > 0) {
    const deny = new Set(definition.toolDeny);
    out = out.filter((t) => !deny.has(t.name));
    notes.push(`denylist ${[...deny].join(',')}`);
  }
  return { tools: out, note: notes.join('; ') };
}

export function createSubagentTool(opts: SubagentToolOptions): Tool {
  const systemPrompt = opts.systemPrompt ?? SUBAGENT_SYSTEM_PROMPT;
  return {
    name: 'subagent',
    description:
      'Spawn an isolated subagent with a fresh context to complete a focused task (research, review, testing, planning). Returns the subagent report.',
    parameters: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The task to delegate to the subagent' },
        name: {
          type: 'string',
          description: 'Optional short label for the subagent, e.g. "test-writer"',
        },
      },
      required: ['task'],
      additionalProperties: false,
    },
    tags: ['subagent'],
    authorizeEffectAtExecution: true,
    execute: async (args, ctx) => {
      const { task, name } = args as { task?: unknown; name?: unknown };
      if (typeof task !== 'string' || task.trim() === '') {
        return errorResult('Error: subagent requires a non-empty task string');
      }
      if (!(await authorizeDelegation(ctx, 'subagent', args))) {
        return errorResult('authorization expired or was revoked before the subagent started');
      }
      const provider = opts.provider ?? ctx.provider;
      if (!provider) {
        return errorResult('Error: no provider available to spawn a subagent');
      }
      const label = typeof name === 'string' && name.trim() ? name.trim() : 'subagent';
      const definition = opts.definitions?.get(label);
      let childProvider = provider;
      let childTools = opts.tools;
      let childSystemPrompt = systemPrompt;
      let definitionNote = '';
      if (definition) {
        const filtered = filterToolsByDefinition(opts.tools, definition);
        childTools = filtered.tools;
        if (filtered.note) definitionNote = `definition ${label}: ${filtered.note}`;
        if (definition.systemPrompt) {
          childSystemPrompt = `${definition.systemPrompt}\n\n---\n\n${systemPrompt}`;
        }
        if (definition.model && definition.model !== provider.model) {
          const switched = provider.withModel?.(definition.model);
          if (switched === undefined) {
            return errorResult(
              `Error: subagent definition "${label}" pins model "${definition.model}", but the current provider cannot switch models`,
            );
          }
          childProvider = switched;
          definitionNote = [definitionNote, `model ${definition.model}`]
            .filter(Boolean)
            .join('; ');
        }
      }
      const result = await runSubagent({
        provider: childProvider,
        prompt: task,
        systemPrompt: childSystemPrompt,
        tools: childTools,
        cwd: ctx.cwd,
        env: ctx.env,
        abortSignal: ctx.abortSignal,
        permissions: ctx.permissions,
        ...(ctx.onPermissionRequest !== undefined
          ? { onPermissionRequest: ctx.onPermissionRequest }
          : {}),
        ...(ctx.usage !== undefined ? { usage: ctx.usage } : {}),
        ...(opts.defaultMaxSteps !== undefined ? { maxSteps: opts.defaultMaxSteps } : {}),
        ...(opts.defaultMaxTokens !== undefined ? { maxTokens: opts.defaultMaxTokens } : {}),
      });
      return textResult(formatSubagentResult(label, result, definitionNote));
    },
  };
}

export type ReviewToolOptions = {
  tools: Tool[];
  systemPrompt?: string;
  /**
   * When set, the reviewer sub-agent runs on this provider instead of the
   * parent's context provider.
   */
  provider?: ModelProvider;
};

export function createReviewTool(opts: ReviewToolOptions): Tool {
  const systemPrompt = opts.systemPrompt ?? REVIEW_SYSTEM_PROMPT;
  return {
    name: 'review',
    description:
      'Spawn a reviewer subagent in a fresh, unbiased context to verify a change, file, diff, or plan. Returns categorized findings and a verdict.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'The file, diff, or plan to review' },
      },
      required: ['target'],
      additionalProperties: false,
    },
    tags: ['subagent', 'review'],
    authorizeEffectAtExecution: true,
    execute: async (args, ctx) => {
      const { target } = args as { target?: unknown };
      if (typeof target !== 'string' || target.trim() === '') {
        return errorResult('Error: review requires a non-empty target');
      }
      if (!(await authorizeDelegation(ctx, 'review', args))) {
        return errorResult('authorization expired or was revoked before the reviewer started');
      }
      const provider = opts.provider ?? ctx.provider;
      if (!provider) {
        return errorResult('Error: no provider available to spawn a reviewer');
      }
      const result = await runSubagent({
        provider,
        prompt: `Review the following:\n\n${target}`,
        systemPrompt,
        tools: opts.tools,
        cwd: ctx.cwd,
        env: ctx.env,
        abortSignal: ctx.abortSignal,
        permissions: ctx.permissions,
        ...(ctx.onPermissionRequest !== undefined
          ? { onPermissionRequest: ctx.onPermissionRequest }
          : {}),
        ...(ctx.usage !== undefined ? { usage: ctx.usage } : {}),
      });
      return textResult(formatSubagentResult('review', result));
    },
  };
}

async function authorizeDelegation(
  ctx: import('./types.js').ToolContext,
  tool: 'subagent' | 'review',
  args: unknown,
): Promise<boolean> {
  const digest = permissionArgumentsDigest(args);
  const approved = ctx.approvedActions?.find(
    (action) => action.kind === 'subagent' && action.tool === tool && action.argsDigest === digest,
  );
  return approved !== undefined && (await (ctx.authorizeEffect?.(approved) ?? false));
}

function formatSubagentResult(label: string, result: SubagentResult, note?: string): string {
  const header = `[${label} · ${result.steps} steps · ${result.toolCalls} tool calls${note ? ` · ${note}` : ''}]`;
  return `${header}\n\n${result.text}`;
}
