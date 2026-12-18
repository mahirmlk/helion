import { type Message, type Tool, mergeSummary } from '@helion/agent-core';
import type { RelatedFile } from './related.js';
import type { Tokenizer } from './tokenizer.js';

const isSummaryBlock = (m: Message): boolean =>
  (m.role === 'assistant' || m.role === 'system') &&
  typeof m.content === 'string' &&
  m.content.startsWith('<earlier_summary>');

export type ContextBudget = {
  system: number;
  repoMap: number;
  tools: number;
  workingFiles: number;
  historyMax: number;
  total: number;
};

export const DEFAULT_BUDGET: ContextBudget = {
  system: 2_000,
  repoMap: 4_000,
  tools: 8_000,
  workingFiles: 8_000,
  historyMax: 100_000,
  total: 200_000,
};

export type BudgetMarginOptions = {
  /** Fraction of the provider's real window to keep free. Default 0.05 (95% cap). */
  marginRatio?: number;
};

/**
 * Derive a context budget from a provider's real `maxContextTokens`, keeping a
 * safety margin (default 5%) so the assembled window never overflows the model's
 * actual context limit (SCALING item 15). Component budgets scale proportionally
 * and are capped at `DEFAULT_BUDGET` so larger windows don't inflate line items.
 */
export function budgetForMaxContext(
  maxContextTokens: number,
  opts: BudgetMarginOptions = {},
): ContextBudget {
  const { marginRatio = 0.05 } = opts;
  const usable = Math.max(1, Math.floor(maxContextTokens * (1 - marginRatio)));
  const scale = Math.min(1, usable / DEFAULT_BUDGET.total);
  const scaleValue = (v: number): number => Math.max(1, Math.round(v * scale));
  return {
    system: scaleValue(DEFAULT_BUDGET.system),
    repoMap: scaleValue(DEFAULT_BUDGET.repoMap),
    tools: scaleValue(DEFAULT_BUDGET.tools),
    workingFiles: scaleValue(DEFAULT_BUDGET.workingFiles),
    historyMax: scaleValue(DEFAULT_BUDGET.historyMax),
    total: usable,
  };
}

export type ContextWindow = {
  system: string;
  repoMap: string;
  tools: Tool[];
  workingFiles: Map<string, string>;
  history: Message[];
  summary: string | null;
  /** Pre-rendered retrieved snippets (RAG). Rendered by the caller. */
  retrieved: string | null;
  /** Auto-included related files (Phase 9-E). */
  related: RelatedFile[];
  totalTokens: number;
};

export type Compactor = (
  history: Message[],
  opts: { systemHint?: string; maxSummaryTokens?: number },
) => Promise<string>;

export type SummarizeOptions = {
  systemHint?: string;
  maxSummaryTokens?: number;
};

export type CompactionPlan = {
  toSummarize: Message[];
  keep: Message[];
  maxSummaryTokens: number;
};

export type ContextManagerOptions = {
  /** Messages per level-0 chunk and the fan-out used to roll summaries up. */
  summaryInterval?: number;
  /** Token budget for the accumulated summary text. */
  summaryTokenBudget?: number;
};

export class ContextManager {
  readonly summaryInterval: number;
  readonly summaryTokenBudget: number;
  readonly budget: ContextBudget;

  constructor(
    private readonly tokenizer: Tokenizer,
    budget: ContextBudget = DEFAULT_BUDGET,
    options: ContextManagerOptions = {},
  ) {
    this.budget = budget;
    this.summaryInterval = options.summaryInterval ?? 10;
    this.summaryTokenBudget = options.summaryTokenBudget ?? 4_000;
  }

  build(opts: {
    system: string;
    repoMap?: string;
    tools: Tool[];
    workingFiles?: Map<string, string>;
    history: Message[];
    summary?: string;
    retrieved?: string;
    related?: RelatedFile[];
  }): ContextWindow {
    const repoMap = opts.repoMap ?? '';
    const workingFiles = opts.workingFiles ?? new Map<string, string>();
    const summary = opts.summary ?? null;

    const window: ContextWindow = {
      system: opts.system,
      repoMap,
      tools: opts.tools,
      workingFiles,
      history: opts.history,
      summary,
      retrieved: opts.retrieved ?? null,
      related: opts.related ?? [],
      totalTokens: 0,
    };
    window.totalTokens = this.estimate(window);
    return window;
  }

  toMessages(window: ContextWindow): Message[] {
    const messages: Message[] = [];
    messages.push({ role: 'system', content: this.composeSystemMessage(window) });
    if (!window.summary) {
      messages.push(...window.history);
      return messages;
    }
    const historySystem = window.history.filter((m) => m.role === 'system' && !isSummaryBlock(m));
    const historyUsers = window.history.filter((m) => m.role === 'user');
    const historyAssistantAndTools = window.history.filter(
      (m) => m.role !== 'system' && m.role !== 'user' && !isSummaryBlock(m),
    );
    messages.push(...historySystem, ...historyUsers);
    if (historyUsers.length > 0) messages.push(earlierSummaryMessage(window.summary));
    messages.push(...historyAssistantAndTools);
    return messages;
  }

  needsCompaction(window: ContextWindow): boolean {
    return window.totalTokens > this.budget.total * 0.9;
  }

  estimate(window: ContextWindow): number {
    let total = 0;
    total += this.tokenizer.count(window.system);
    total += this.tokenizer.count(window.repoMap);
    for (const t of window.tools) {
      total += this.tokenizer.count(t.name);
      total += this.tokenizer.count(t.description);
      total += this.tokenizer.count(JSON.stringify(t.parameters));
    }
    for (const [, content] of window.workingFiles) {
      total += this.tokenizer.count(content);
    }
    if (window.summary) total += this.tokenizer.count(window.summary);
    if (window.retrieved) total += this.tokenizer.count(window.retrieved);
    for (const f of window.related) {
      total += this.tokenizer.count(f.path);
      if (f.content) total += this.tokenizer.count(f.content);
    }
    for (const m of window.history) {
      total += this.countMessageTokens(m);
    }
    return total;
  }

  /**
   * Split the window into what gets summarized and what stays raw. Synchronous —
   * no model call — so the caller can truncate the context and continue while
   * the summarization runs in the background.
   */
  planCompaction(window: ContextWindow): CompactionPlan {
    const maxSummaryTokens =
      this.summaryTokenBudget - (window.summary ? this.tokenizer.count(window.summary) : 0);
    const conversation = window.history.filter((m) => m.role !== 'system' && !isSummaryBlock(m));
    const users = conversation.filter((m) => m.role === 'user');
    const assistantAndTools = conversation.filter((m) => m.role !== 'user');
    if (users.length === 0 || assistantAndTools.length === 0) {
      return {
        toSummarize: [],
        keep: window.history.filter((m) => !isSummaryBlock(m)),
        maxSummaryTokens,
      };
    }
    let cutPoint = Math.max(1, Math.floor(assistantAndTools.length / 2));
    // Never split an assistant tool_calls message from its tool results:
    // nudge the cut forward past a trailing assistant-with-calls and any
    // run of tool messages, so each pair lands wholly on one side. A
    // summarizer that sees a bare tool result (or a call without its
    // result) invents context the model then treats as fact.
    cutPoint = adjustCutForToolPairs(assistantAndTools, cutPoint);
    const summarizedMessages = new Set(assistantAndTools.slice(0, cutPoint));
    return {
      toSummarize: conversation.filter(
        (message) => message.role === 'user' || summarizedMessages.has(message),
      ),
      keep: [
        ...window.history.filter((m) => m.role === 'system' && !isSummaryBlock(m)),
        ...users,
        ...assistantAndTools.slice(cutPoint),
      ],
      maxSummaryTokens,
    };
  }

  /**
   * Hierarchical bottom-up summarization. Level 0 chunks the raw messages into
   * groups of `summaryInterval` and summarizes each group; higher levels
   * summarize groups of summaries until a single summary remains. Bounds each
   * model call to `summaryInterval` inputs while still covering the whole chunk.
   */
  async summarizeHierarchy(
    messages: Message[],
    compactor: Compactor,
    opts: SummarizeOptions = {},
  ): Promise<string> {
    if (messages.length === 0) return '';
    const options: { systemHint?: string; maxSummaryTokens: number } = {
      ...(opts.systemHint !== undefined ? { systemHint: opts.systemHint } : {}),
      maxSummaryTokens: Math.max(opts.maxSummaryTokens ?? this.summaryTokenBudget, 1),
    };
    let summaries: string[] = [];
    for (const chunk of chunkMessages(messages, this.summaryInterval)) {
      summaries.push(await compactor(chunk, options));
    }
    while (summaries.length > 1) {
      const next: string[] = [];
      for (let i = 0; i < summaries.length; i += this.summaryInterval) {
        const group = summaries.slice(i, i + this.summaryInterval);
        if (group.length === 1) {
          next.push(group[0]!);
        } else {
          next.push(
            await compactor(
              [{ role: 'assistant', content: group.join('\n\n'), finish_reason: 'stop' }],
              options,
            ),
          );
        }
      }
      summaries = next;
    }
    return summaries[0] ?? '';
  }

  async compact(
    window: ContextWindow,
    compactor: Compactor,
    opts: SummarizeOptions = {},
  ): Promise<ContextWindow> {
    const plan = this.planCompaction(window);
    if (plan.toSummarize.length === 0) return window;
    const summary = await this.summarizeHierarchy(plan.toSummarize, compactor, {
      systemHint: opts.systemHint ?? window.system,
      ...(opts.maxSummaryTokens !== undefined ? { maxSummaryTokens: opts.maxSummaryTokens } : {}),
    });
    return {
      ...window,
      history: plan.keep,
      summary: mergeSummary(window.summary, summary),
    };
  }

  private countMessageTokens(m: Message): number {
    let total = this.tokenizer.count(`${m.role}\n`);
    if (typeof m.content === 'string') {
      total += this.tokenizer.count(`${m.content}\n`);
    } else {
      for (const block of m.content) {
        if (block.type === 'text') {
          total += this.tokenizer.count(block.text);
        } else {
          // Images are tokenized by modality and resolution, not by their
          // base64 length; a flat per-image cost is the honest local estimate.
          total += IMAGE_TOKEN_ESTIMATE;
        }
      }
    }
    // An assistant turn's tool calls are part of the request the provider
    // sees; the serialized arguments are usually the bulk of it.
    if (m.role === 'assistant') {
      for (const call of m.tool_calls ?? []) {
        total += this.tokenizer.count(call.name);
        total += this.tokenizer.count(stringifyForEstimate(call.arguments));
        total += TOOL_CALL_OVERHEAD_TOKENS;
      }
    }
    return total;
  }

  private composeSystemMessage(window: ContextWindow): string {
    const parts: string[] = [window.system];
    if (window.repoMap) {
      parts.push(`<repo_map>\n${window.repoMap}\n</repo_map>`);
    }
    if (window.retrieved) {
      parts.push(`<retrieved_snippets>\n${window.retrieved}\n</retrieved_snippets>`);
    }
    if (window.related.length > 0) {
      const blocks: string[] = [];
      for (const f of window.related) {
        blocks.push(
          f.content
            ? `<related_file path="${xmlAttr(f.path)}">\n${xmlText(f.content)}\n</related_file>`
            : `<related_file path="${xmlAttr(f.path)}" source="${xmlAttr(f.source)}"/>`,
        );
      }
      parts.push(`<related_files>\n${blocks.join('\n')}\n</related_files>`);
    }
    if (window.workingFiles.size > 0) {
      const files: string[] = [];
      for (const [path, content] of window.workingFiles) {
        files.push(`<file path="${xmlAttr(path)}">\n${xmlText(content)}\n</file>`);
      }
      parts.push(`<working_files>\n${files.join('\n')}\n</working_files>`);
    }
    return parts.join('\n\n');
  }
}

function earlierSummaryMessage(summary: string): Message {
  return {
    role: 'assistant',
    content: `<earlier_summary>\n${summary}\n</earlier_summary>`,
    finish_reason: 'stop',
  };
}

// Escape XML/angle-bracket delimiters in untrusted file content so a file whose
// bytes contain `</file>`, `<working_files>` etc. cannot break out of the
// prompt structure and inject instructions. `&`, `<`, `>` cover the whole
// breakout surface.
function xmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function xmlAttr(value: string): string {
  return xmlText(value).replace(/"/g, '&quot;');
}

function chunkMessages<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/** True for an assistant turn that issued tool calls. */
function isToolCallTurn(m: Message): boolean {
  return m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0;
}

/**
 * Nudge a compaction cut forward so tool_call/tool_result pairs stay
 * together. If the message just before the cut opened tool calls, or the
 * message at the cut is a tool result, advance past the whole tool run
 * (clamped to leave at least the pair boundary — the cut may reach the end,
 * meaning everything is summarized and `keep` holds only system messages).
 */
function adjustCutForToolPairs(conversation: Message[], cut: number): number {
  let next = Math.min(Math.max(cut, 1), conversation.length);
  while (next < conversation.length) {
    const before = conversation[next - 1];
    const at = conversation[next];
    if (!before || !at) break;
    if (isToolCallTurn(before) || at.role === 'tool') next += 1;
    else break;
  }
  return next;
}

/**
 * Flat local estimate for one image block. Providers bill images by
 * resolution, which the message alone does not carry; the estimate errs
 * high (a typical screenshot costs ~1.1–1.6k tokens on current APIs).
 */
const IMAGE_TOKEN_ESTIMATE = 1_600;

/** Per-call framing cost of a tool call (id, name field, JSON framing). */
const TOOL_CALL_OVERHEAD_TOKENS = 8;

function stringifyForEstimate(args: unknown): string {
  if (args === undefined || args === null) return '';
  if (typeof args === 'string') return args;
  try {
    return JSON.stringify(args) ?? '';
  } catch {
    return '';
  }
}
