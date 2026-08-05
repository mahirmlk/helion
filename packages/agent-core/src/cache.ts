import type { CompletionRequest } from './provider.js';
import type { Message } from './types.js';

/**
 * Provider-neutral description of where to place a prompt-cache breakpoint.
 *
 * A breakpoint marks the *end* of a stable prefix: everything before it is
 * eligible to be served from the provider's prompt cache on a subsequent
 * request that reuses the same prefix. Providers that support prompt caching
 * translate these into their native marker (e.g. Anthropic's
 * `cache_control: { type: 'ephemeral' }`).
 */
export type CacheBreakpoint =
  | { kind: 'system' }
  | { kind: 'tool'; index: number }
  | { kind: 'message'; index: number };

export type CacheAnnotations = {
  breakpoints: CacheBreakpoint[];
};

export type CacheStrategyOptions = {
  enabled?: boolean;
  /** Minimum token count for a cached prefix to be worth a breakpoint. */
  minCacheableTokens?: number;
  /** Provider limit on breakpoints per request (Anthropic allows 4). */
  maxBreakpoints?: number;
  /** Cache the system prompt. */
  cacheSystem?: boolean;
  /** Cache the tool definitions. */
  cacheTools?: boolean;
  /** Cache the conversation prefix. */
  cacheConversation?: boolean;
};

const DEFAULT_MIN_CACHEABLE_TOKENS = 1024;
const DEFAULT_MAX_BREAKPOINTS = 4;

export type TokenCounter = (text: string) => Promise<number> | number;

/**
 * Decides where prompt-cache breakpoints should go in a completion request.
 *
 * The stable prefixes (system prompt, tool definitions, conversation history)
 * are the parts that repeat verbatim across turns of an agent loop. Placing a
 * breakpoint at the end of each lets the provider serve the prefix from cache
 * on the next call, cutting both cost and latency.
 */
export class CacheStrategy {
  private readonly opts: Required<CacheStrategyOptions>;

  constructor(options: CacheStrategyOptions = {}) {
    this.opts = {
      enabled: true,
      minCacheableTokens: DEFAULT_MIN_CACHEABLE_TOKENS,
      maxBreakpoints: DEFAULT_MAX_BREAKPOINTS,
      cacheSystem: true,
      cacheTools: true,
      cacheConversation: true,
      ...options,
    };
  }

  get enabled(): boolean {
    return this.opts.enabled;
  }

  async annotate(request: CompletionRequest, countTokens: TokenCounter): Promise<CacheAnnotations> {
    if (!this.opts.enabled) return { breakpoints: [] };

    const breakpoints: CacheBreakpoint[] = [];

    const system = request.messages.find((m) => m.role === 'system');
    const systemTokens = system ? await countTokens(system.content) : 0;
    const toolsTokens = await this.countToolsTokens(request.tools, countTokens);

    if (this.opts.cacheSystem && system && systemTokens >= this.opts.minCacheableTokens) {
      breakpoints.push({ kind: 'system' });
    }

    if (
      this.opts.cacheTools &&
      request.tools.length > 0 &&
      systemTokens + toolsTokens >= this.opts.minCacheableTokens
    ) {
      breakpoints.push({ kind: 'tool', index: request.tools.length - 1 });
    }

    const conversationIndex = findLastNonSystemIndex(request.messages);
    if (this.opts.cacheConversation && conversationIndex !== -1) {
      const prefixTokens = systemTokens + toolsTokens;
      const conversationTokens = await this.countMessagesPrefixTokens(
        request.messages,
        conversationIndex,
        countTokens,
      );
      if (prefixTokens + conversationTokens >= this.opts.minCacheableTokens) {
        breakpoints.push({ kind: 'message', index: conversationIndex });
      }
    }

    return { breakpoints: breakpoints.slice(0, this.opts.maxBreakpoints) };
  }

  private async countToolsTokens(
    tools: CompletionRequest['tools'],
    countTokens: TokenCounter,
  ): Promise<number> {
    let total = 0;
    for (const t of tools) {
      total += await countTokens(t.name);
      total += await countTokens(t.description);
      total += await countTokens(JSON.stringify(t.parameters));
    }
    return total;
  }

  private async countMessagesPrefixTokens(
    messages: Message[],
    endIndex: number,
    countTokens: TokenCounter,
  ): Promise<number> {
    let total = 0;
    for (let i = 0; i <= endIndex; i++) {
      const m = messages[i];
      if (!m) continue;
      if (m.role === 'system') continue;
      if (typeof m.content === 'string') {
        total += await countTokens(`${m.role}\n${m.content}\n`);
      } else {
        total += await countTokens(m.role);
        for (const block of m.content) {
          if (block.type === 'text') total += await countTokens(block.text);
          else total += 200;
        }
      }
    }
    return total;
  }
}

export function findLastNonSystemIndex(messages: Message[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role !== 'system') return i;
  }
  return -1;
}
