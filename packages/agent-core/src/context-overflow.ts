import type { ModelProvider } from './provider.js';
import type { Message, Tool } from './types.js';

/**
 * The fraction of the model's context window kept free.
 *
 * The window has to fit the prompt *and* the model's answer, and a local
 * token estimate is an over-count more often than an under-count, so the
 * check runs against a slightly smaller limit.
 */
export const DEFAULT_CONTEXT_MARGIN = 0.05;

export type ContextOverflowCheck = {
  /** The estimated size of the request, in tokens. */
  estimatedTokens: number;
  /** The limit the request is measured against. */
  limit: number;
  /** True when the request does not fit. */
  overflow: boolean;
};

/**
 * Estimate whether a request fits the model's context window.
 *
 * The provider's own estimate is used, so the number is in the same units
 * as the provider's `maxContextTokens`.
 */
export function checkContextOverflow(opts: {
  provider: ModelProvider;
  messages: readonly Message[];
  tools: readonly Tool[];
  /** Fraction of the window kept free. */
  marginRatio?: number;
}): ContextOverflowCheck {
  const margin = opts.marginRatio ?? DEFAULT_CONTEXT_MARGIN;
  const limit = Math.max(1, Math.floor(opts.provider.capabilities.maxContextTokens * (1 - margin)));
  const estimatedTokens = estimateRequestTokens(opts.provider, opts.messages, opts.tools);
  return {
    estimatedTokens,
    limit,
    overflow: estimatedTokens > limit,
  };
}

/** The estimated size of a request, in tokens. */
export function estimateRequestTokens(
  provider: ModelProvider,
  messages: readonly Message[],
  tools: readonly Tool[],
): number {
  let total = 0;
  for (const message of messages) {
    total += provider.estimateTokens(messageText(message));
  }
  for (const tool of tools) {
    total += provider.estimateTokens(toolText(tool));
  }
  return total;
}

/** The text of a message, for the token estimate. */
function messageText(message: Message): string {
  const parts: string[] = [];
  if (typeof message.content === 'string') {
    parts.push(message.content);
  } else {
    for (const block of message.content) {
      if (block.type === 'text') {
        parts.push(block.text);
        continue;
      }
      // An image is not text, but it does occupy the window. A fixed
      // allowance is close enough for a pre-flight check.
      parts.push(' '.repeat(IMAGE_TOKEN_ALLOWANCE));
    }
  }
  if (message.role === 'assistant' && message.tool_calls && message.tool_calls.length > 0) {
    for (const call of message.tool_calls) {
      parts.push(`${call.name} ${JSON.stringify(call.arguments ?? {})}`);
    }
  }
  return parts.join('\n');
}

/** The text of a tool definition, for the token estimate. */
function toolText(tool: Tool): string {
  return `${tool.name}\n${tool.description}\n${JSON.stringify(tool.parameters ?? {})}`;
}

/** A rough allowance for an image, in "characters" the estimator sees. */
const IMAGE_TOKEN_ALLOWANCE = 1_000;
