import type { CacheAnnotations } from './cache.js';
import type { Message, Tool } from './types.js';

export type CompletionRequest = {
  model: string;
  messages: Message[];
  tools: Tool[];
  temperature?: number;
  max_tokens?: number;
  stop?: string[];
  signal?: AbortSignal;
  cache?: CacheAnnotations;
};

export type CompletionChunk =
  | { type: 'message_start' }
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; text: string }
  | { type: 'thinking_end' }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; arguments_delta: string }
  | { type: 'tool_call_end'; id: string; name: string; arguments: unknown }
  | {
      type: 'message_end';
      finish_reason: string;
      usage?: {
        input_tokens: number;
        output_tokens: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
      };
    }
  | {
      type: 'error';
      error: { message: string; code?: string; retryable?: boolean };
    };

export type ProviderId = 'anthropic' | 'openai' | 'groq' | 'ollama' | 'vllm' | 'custom';

export type ProviderCapabilities = {
  toolCalling: 'native' | 'prompted' | 'none';
  streaming: 'sse' | 'none';
  maxContextTokens: number;
  supportsImages: boolean;
  supportsPromptCache: boolean;
  /** Provider offers an exact count via `countRequestTokens` (e.g. Anthropic). */
  supportsExactCount?: boolean;
};

export interface ModelProvider {
  readonly id: ProviderId;
  readonly model: string;
  readonly capabilities: ProviderCapabilities;
  complete(req: CompletionRequest): AsyncIterable<CompletionChunk>;
  /**
   * Synchronous local token estimate for a single text. Used on the hot path
   * (context budgets, compaction checks, tool-output truncation, cache
   * breakpoints) where an await on every call would force everything upstream
   * to be async. Providers may implement this as a quick heuristic.
   */
  estimateTokens(text: string): number;
  /**
   * Optional exact token count for a single text via the provider's counting
   * API. When omitted, callers use `estimateTokens`. Reserved for final
   * billing/verification — the hot path uses `estimateTokens`.
   */
  countTokens?(text: string): Promise<number>;
  /**
   * Exact token count for a whole request (system + messages + tools). Returns
   * `null` when the provider has no exact API or it errored (caller falls back
   * to `estimateTokens`). Optional — local estimators may omit it.
   */
  countRequestTokens?(request: CompletionRequest): Promise<number | null>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly providerId: ProviderId,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/**
 * HTTP statuses a provider may recover from on a fresh request: request
 * timeout, rate limit, server errors, and Anthropic's overloaded (529).
 */
export function isRetryableProviderStatus(status: number | undefined): boolean {
  return (
    status === 408 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 529
  );
}

/** Network/overload signals recognized in provider error messages. */
export function isRetryableProviderMessage(message: string): boolean {
  const msg = message.toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('rate') ||
    msg.includes('limit') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('timeout') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset') ||
    msg.includes('network') ||
    msg.includes('fetch') ||
    msg.includes('overloaded')
  );
}
