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
  | { type: 'error'; error: { message: string; code?: string } };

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
  countTokens(text: string): Promise<number>;
  /**
   * Exact token count for a whole request (system + messages + tools). Returns
   * `null` when the provider has no exact API or it errored (caller falls back
   * to `countTokens`). Optional — local estimators may omit it.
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
