import type { Message, Tool } from './types.js';

/**
 * Dynamic (context-aware) tool selection.
 *
 * Passing every tool schema to the model on every turn wastes tokens, adds
 * latency, and tempts the model into calling irrelevant tools. This module
 * filters the advertised tool set based on the agent's current state:
 *
 *  - A **planning** phase (no read/write/shell execution since the last user
 *    message) exposes only the read/search/navigation tools and hides the
 *    execution tools (`write`, `edit`, `bash`, `network`, subagents).
 *  - A **thin-file** heuristic hides an opt-in extra set when the active file
 *    is e.g. markdown (mechanism in place for test/compile tooling rules).
 *
 * Schema-consistency guard: providers reject conversations that reference tool
 * names absent from the `tools` parameter, so any tool already used in history
 * is always kept — it can never be hidden retroactively.
 */

export type ToolPhase = 'planning' | 'execution';

/** Execution tools hidden while the agent is still in the planning phase. */
export const DEFAULT_HIDDEN_IN_PLANNING: ReadonlyArray<string> = [
  'write',
  'edit',
  'bash',
  'network',
  'subagent',
  'review',
];

export type ToolSelectionContext = {
  tools: Tool[];
  history: Message[];
  phase?: ToolPhase;
  activeFile?: string;
};

export type DynamicToolSelectionOptions = {
  /** Tools to hide while planning. Defaults to `DEFAULT_HIDDEN_IN_PLANNING`. */
  hideInPlanning?: ReadonlyArray<string>;
  /** Extra tools to hide when the active file is markdown. Default `[]`. */
  hideForMarkdown?: ReadonlyArray<string>;
};

/**
 * Returns `true` when the conversation since the last user message has already
 * used an execution tool — i.e. the agent is in its working/doing phase.
 */
export function isPlanningPhase(history: Message[]): boolean {
  let lastUserIndex = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.role === 'user') {
      lastUserIndex = i;
      break;
    }
  }
  if (lastUserIndex === -1) return false; // no user message in scope — assume execution
  const hidden = new Set(DEFAULT_HIDDEN_IN_PLANNING);
  for (let i = lastUserIndex + 1; i < history.length; i++) {
    const m = history[i];
    if (m?.role !== 'assistant' || !m.tool_calls) continue;
    for (const tc of m.tool_calls) {
      if (hidden.has(tc.name.toLowerCase())) return false;
    }
  }
  return true;
}

/**
 * The most recently referenced file path in history (from read/write/edit calls).
 * Tool messages don't carry their args, so we correlate by tool_call_id into
 * the assistant message that issued each call.
 */
export function activeFile(history: Message[]): string | undefined {
  const byId = new Map<string, unknown>();
  for (const m of history) {
    if (m?.role !== 'assistant' || !m.tool_calls) continue;
    for (const tc of m.tool_calls) byId.set(tc.id, tc.arguments);
  }
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m?.role !== 'tool') continue;
    const args = byId.get(m.tool_call_id);
    const path = stringArg(args, 'path');
    if (path) return path;
  }
  return undefined;
}

/**
 * Names of tools already referenced in the conversation. These must remain in
 * the advertised set for provider schema-consistency.
 */
export function referencedToolNames(history: Message[]): Set<string> {
  const names = new Set<string>();
  for (const m of history) {
    if (m?.role === 'assistant' && m.tool_calls) {
      for (const tc of m.tool_calls) names.add(tc.name.toLowerCase());
    }
    if (m?.role === 'tool') names.add(m.name.toLowerCase());
  }
  return names;
}

/**
 * Returns the filtered tool list for the next model call.
 */
export function selectToolsForTurn(
  ctx: ToolSelectionContext,
  opts: DynamicToolSelectionOptions = {},
): Tool[] {
  const tools = ctx.tools;
  const phase = ctx.phase ?? (isPlanningPhase(ctx.history) ? 'planning' : 'execution');
  const file = ctx.activeFile ?? activeFile(ctx.history);

  // Keep every tool already referenced in history, unconditionally.
  const mustKeep = referencedToolNames(ctx.history);

  const hidden = new Set<string>();
  if (phase === 'planning') {
    for (const name of opts.hideInPlanning ?? DEFAULT_HIDDEN_IN_PLANNING) {
      hidden.add(name.toLowerCase());
    }
  }
  if (file && isMarkdown(file)) {
    for (const name of opts.hideForMarkdown ?? []) hidden.add(name.toLowerCase());
  }

  if (hidden.size === 0) return tools;
  return tools.filter(
    (t) => !hidden.has(t.name.toLowerCase()) || mustKeep.has(t.name.toLowerCase()),
  );
}

function isMarkdown(path: string): boolean {
  return /\.(md|mdx|markdown|txt)$/i.test(path);
}

function stringArg(args: unknown, key: string): string | null {
  if (typeof args !== 'object' || args === null) return null;
  const v = (args as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : null;
}
