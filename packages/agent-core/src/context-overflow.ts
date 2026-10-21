import type { ModelProvider } from './provider.js';
import type { Message, Tool } from './types.js';

/**
 * The fraction of the model's context window kept free.
 *
 * The window has to fit the prompt *and* the model's answer, and a local
 * token estimate is an over-count more often than an under-count, so the
 * check runs against a slightly smaller limit.
 *
 * The check is therefore stricter than the window: a prompt that would
 * just fit may be refused. That is deliberate — a refusal is recoverable
 * and says why, while a request the model cannot answer is not.
 */
export const DEFAULT_CONTEXT_MARGIN = 0.05;

/**
 * The largest share of the window that is reserved for the answer.
 *
 * The agent asks for a fixed output budget, which on a small window can be
 * larger than the window itself. Reserving all of it would leave no room
 * for the prompt at all, so the reservation is capped.
 */
export const MAX_OUTPUT_RESERVE_RATIO = 0.25;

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
  /**
   * The tokens the model's answer may take.
   *
   * The prompt and the answer share the window, so the answer's budget is
   * reserved before the prompt is measured.
   */
  outputTokens?: number;
  /** Fraction of the window kept free. */
  marginRatio?: number;
}): ContextOverflowCheck {
  const margin = opts.marginRatio ?? DEFAULT_CONTEXT_MARGIN;
  const window = opts.provider.capabilities.maxContextTokens;
  const reserved = Math.min(
    Math.max(0, opts.outputTokens ?? 0),
    Math.floor(window * MAX_OUTPUT_RESERVE_RATIO),
  );
  const limit = Math.max(1, Math.floor(window * (1 - margin)) - reserved);
  const estimatedTokens = estimateRequestTokens(opts.provider, opts.messages, opts.tools);
  return {
    estimatedTokens,
    limit,
    overflow: estimatedTokens > limit,
  };
}

/**
 * Per-message token estimates, cached by the provider and the message.
 *
 * The history grows by a few messages per step, and the earlier ones do not
 * change. Re-encoding the whole conversation on every step would make the
 * check quadratic in the length of the run.
 *
 * The cache is per provider: the estimate is in *that* provider's token
 * units, and a process may host more than one provider — the CLI swaps the
 * model mid-session, and the router has a slot per model. An estimate from
 * one tokenizer must not be measured against another's window.
 */
const messageEstimateCache = new WeakMap<ModelProvider, WeakMap<Message, number>>();

/** The estimated size of a request, in tokens. */
export function estimateRequestTokens(
  provider: ModelProvider,
  messages: readonly Message[],
  tools: readonly Tool[],
): number {
  let estimates = messageEstimateCache.get(provider);
  if (!estimates) {
    estimates = new WeakMap<Message, number>();
    messageEstimateCache.set(provider, estimates);
  }
  let total = 0;
  for (const message of messages) {
    let estimate = estimates.get(message);
    if (estimate === undefined) {
      estimate = provider.estimateTokens(messageText(message));
      estimates.set(message, estimate);
    }
    total += estimate;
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
