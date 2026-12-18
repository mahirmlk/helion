import Anthropic from '@anthropic-ai/sdk';
import type { MessageStream } from '@anthropic-ai/sdk/lib/MessageStream';
import type { PromptCachingBetaMessageStream } from '@anthropic-ai/sdk/lib/PromptCachingBetaMessageStream';
import type { RawPromptCachingBetaMessageStreamEvent } from '@anthropic-ai/sdk/resources/beta/prompt-caching/messages';
import type { RawMessageStreamEvent } from '@anthropic-ai/sdk/resources/messages';
import {
  type CompletionChunk,
  type CompletionRequest,
  type ModelProvider,
  type ProviderCapabilities,
  type ProviderId,
  isRetryableProviderMessage,
  isRetryableProviderStatus,
  retryAfterMsFromHeaders,
} from '@helion/agent-core';
import { type NativeTokenizer, type TokenizerEncoding, createTokenizer } from '@helion/native';
import { DEFAULT_AGENT, type PooledAgent } from '@helion/provider-shared';
import {
  fromAnthropicFinishReason,
  fromAnthropicToolUseBlock,
  toAnthropicMessages,
  toAnthropicTools,
} from './translate.js';

export type AnthropicProviderOptions = {
  apiKey: string;
  model?: string;
  baseURL?: string;
  maxContextTokens?: number;
  defaultMaxTokens?: number;
  httpAgent?: PooledAgent;
  /** Tokenizer encoding for local `countTokens` estimation (cl100k default). */
  tokenizerEncoding?: Exclude<TokenizerEncoding, 'heuristic'>;
  /** Use the official Anthropic count-tokens API for exact request counts. */
  useExactCounting?: boolean;
};

const DEFAULT_MODEL = 'claude-sonnet-4-5';
const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_MAX_CONTEXT = 200_000;
const MIN_MAX_CONTEXT = 1_000;
const MAX_MAX_CONTEXT = 10_000_000;

const tokenizer: NativeTokenizer = createTokenizer('cl100k');

export class AnthropicProvider implements ModelProvider {
  readonly id: ProviderId = 'anthropic';
  readonly model: string;
  readonly capabilities: ProviderCapabilities;

  private readonly client: Anthropic;
  private readonly defaultMaxTokens: number;
  private readonly useExactCounting: boolean;
  private readonly localTokenizer: NativeTokenizer;
  private readonly providerOptions: AnthropicProviderOptions;

  constructor(options: AnthropicProviderOptions) {
    this.providerOptions = options;
    this.model = options.model ?? DEFAULT_MODEL;
    this.defaultMaxTokens = options.defaultMaxTokens ?? DEFAULT_MAX_TOKENS;
    this.useExactCounting = options.useExactCounting ?? false;
    this.localTokenizer = options.tokenizerEncoding
      ? createTokenizer(options.tokenizerEncoding)
      : tokenizer;
    this.capabilities = {
      toolCalling: 'native',
      streaming: 'sse',
      maxContextTokens: sanitizeMaxContextTokens(options.maxContextTokens) ?? DEFAULT_MAX_CONTEXT,
      supportsImages: true,
      supportsPromptCache: true,
      ...(options.useExactCounting ? { supportsExactCount: true } : {}),
    };
    this.client = new Anthropic({
      apiKey: options.apiKey,
      httpAgent: options.httpAgent ?? DEFAULT_AGENT,
      ...(options.baseURL ? { baseURL: options.baseURL } : {}),
    });
  }

  withModel(model: string): ModelProvider {
    return new AnthropicProvider({ ...this.providerOptions, model });
  }

  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    const { system, messages } = toAnthropicMessages(req.messages, req.cache?.breakpoints);
    const tools = toAnthropicTools(req.tools, req.cache?.breakpoints);

    const options: Anthropic.RequestOptions = { ...(req.signal ? { signal: req.signal } : {}) };

    const cached = (req.cache?.breakpoints.length ?? 0) > 0;

    if (cached) {
      const params: Anthropic.MessageStreamParams = {
        model: this.model,
        messages,
        max_tokens: req.max_tokens ?? this.defaultMaxTokens,
        ...(system ? { system } : {}),
        ...(tools.length > 0 ? { tools } : {}),
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        ...(req.stop ? { stop_sequences: req.stop } : {}),
      };

      let stream: PromptCachingBetaMessageStream;
      try {
        stream = this.client.beta.promptCaching.messages.stream(params, options);
      } catch (err) {
        yield toErrorChunk(err);
        return;
      }
      yield* this.consumePromptCachingStream(stream);
      return;
    }

    const params: Anthropic.MessageStreamParams = {
      model: this.model,
      messages,
      max_tokens: req.max_tokens ?? this.defaultMaxTokens,
      ...(system ? { system } : {}),
      ...(tools.length > 0 ? { tools } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.stop ? { stop_sequences: req.stop } : {}),
    };

    let stream: MessageStream;
    try {
      stream = this.client.messages.stream(params, options);
    } catch (err) {
      yield toErrorChunk(err);
      return;
    }

    try {
      yield { type: 'message_start' };

      let usage:
        | {
            input_tokens: number;
            output_tokens: number;
            cache_read_input_tokens?: number;
            cache_creation_input_tokens?: number;
          }
        | undefined;

      for await (const event of stream) {
        if (event.type === 'message_start') {
          usage = extractMessageStartUsage(event);
          continue;
        }
        const chunk = toCompletionChunk(event, stream.receivedMessages, usage);
        if (chunk) yield chunk;
      }
    } catch (err) {
      yield toErrorChunk(err);
    }
  }

  private async *consumePromptCachingStream(
    stream: PromptCachingBetaMessageStream,
  ): AsyncIterable<CompletionChunk> {
    try {
      yield { type: 'message_start' };

      let usage:
        | {
            input_tokens: number;
            output_tokens: number;
            cache_read_input_tokens?: number;
            cache_creation_input_tokens?: number;
          }
        | undefined;

      for await (const event of stream) {
        if (event.type === 'message_start') {
          usage = extractMessageStartUsage(event);
          continue;
        }
        const chunk = toCompletionChunk(event, stream.receivedMessages, usage);
        if (chunk) yield chunk;
      }
    } catch (err) {
      yield toErrorChunk(err);
    }
  }

  /**
   * Synchronous local heuristic for the hot path (context budgets, tool-output
   * truncation, cache breakpoints). Backed by the local tokenizer with a 5%
   * safety margin.
   */
  estimateTokens(text: string): number {
    return this.localTokenizer.countWithMargin(text);
  }

  async countTokens(text: string): Promise<number> {
    return this.localTokenizer.countWithMargin(text);
  }

  /**
   * Exact token count for a full request (system + messages + tools), via the
   * official Anthropic count-tokens API (SCALING item 15). Falls back to the
   * local estimator on any error or when `useExactCounting` is disabled.
   */
  async countRequestTokens(req: CompletionRequest): Promise<number | null> {
    if (!this.useExactCounting) return null;
    const { system, messages } = toAnthropicMessages(req.messages, req.cache?.breakpoints);
    const tools = toAnthropicTools(req.tools, req.cache?.breakpoints);
    const params: Anthropic.Beta.MessageCountTokensParams = {
      model: this.model,
      messages,
      ...(system ? { system } : {}),
      ...(tools.length > 0 ? { tools } : {}),
    };
    try {
      const result = await this.client.beta.messages.countTokens(params);
      return result.input_tokens;
    } catch {
      return this.localTokenizer.countWithMargin(
        `${system ?? ''}\n${JSON.stringify(messages)}\n${JSON.stringify(tools)}\n`,
      );
    }
  }
}

function toErrorChunk(err: unknown): CompletionChunk {
  if (err instanceof Anthropic.APIError) {
    const retryAfterMs = retryAfterMsFromHeaders(err.headers);
    return {
      type: 'error',
      error: {
        message: err.message,
        code: String(err.status),
        retryable: isRetryableProviderStatus(err.status),
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      },
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    type: 'error',
    error: {
      message,
      code: 'unknown',
      retryable: isRetryableProviderMessage(message),
    },
  };
}

/** Positive integers are clamped to [1_000, 10_000_000]; anything else falls back to the default. */
function sanitizeMaxContextTokens(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isInteger(value) || value <= 0) return undefined;
  return Math.min(Math.max(value, MIN_MAX_CONTEXT), MAX_MAX_CONTEXT);
}

type AnthropicStreamEvent = RawMessageStreamEvent | RawPromptCachingBetaMessageStreamEvent;

type StreamUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
};

function extractMessageStartUsage(
  event: Extract<AnthropicStreamEvent, { type: 'message_start' }>,
): StreamUsage {
  const usage = event.message.usage;
  const base = {
    input_tokens: usage.input_tokens,
    output_tokens: usage.output_tokens,
  };
  if (
    'cache_read_input_tokens' in usage &&
    usage.cache_read_input_tokens !== null &&
    usage.cache_read_input_tokens !== undefined
  ) {
    return {
      ...base,
      cache_read_input_tokens: usage.cache_read_input_tokens,
      cache_creation_input_tokens:
        'cache_creation_input_tokens' in usage ? (usage.cache_creation_input_tokens ?? 0) : 0,
    };
  }
  return base;
}

export function toCompletionChunk(
  event: AnthropicStreamEvent,
  receivedMessages: ReadonlyArray<{
    content: ReadonlyArray<{ type: string }>;
  }>,
  usage?: StreamUsage,
): CompletionChunk | null {
  switch (event.type) {
    case 'message_start':
      return null;
    case 'content_block_start': {
      const blockType = (event.content_block as { type?: string }).type;
      if (blockType === 'text') {
        return { type: 'text_delta', text: '' };
      }
      if (blockType === 'thinking') {
        return { type: 'thinking_delta', text: '' };
      }
      if (blockType === 'tool_use') {
        return {
          type: 'tool_call_start',
          id: (event.content_block as { id: string; name: string }).id,
          name: (event.content_block as { id: string; name: string }).name,
        };
      }
      return null;
    }
    case 'content_block_delta': {
      const deltaType = (event.delta as { type?: string }).type;
      if (deltaType === 'text_delta') {
        return { type: 'text_delta', text: (event.delta as { text: string }).text };
      }
      if (deltaType === 'thinking_delta') {
        return {
          type: 'thinking_delta',
          text: (event.delta as unknown as { thinking: string }).thinking,
        };
      }
      if (deltaType === 'signature_delta') {
        // Signature deltas accompany thinking blocks; nothing to surface yet.
        return null;
      }
      if (deltaType === 'input_json_delta') {
        // Deltas must carry the real `toolu_...` id so the agent's
        // `pendingCalls` accumulator can append partial JSON to the right call.
        const block = toolUseAt(receivedMessages, event.index);
        return {
          type: 'tool_call_delta',
          id: block?.id ?? String(event.index),
          arguments_delta: (event.delta as { partial_json: string }).partial_json,
        };
      }
      return null;
    }
    case 'content_block_stop': {
      // Pair each stop to its own content block by index — with multiple
      // tool_use blocks, `.at(-1)` mis-attributes every end event to the last.
      const block = toolUseAt(receivedMessages, event.index);
      if (block) {
        return {
          type: 'tool_call_end',
          id: block.id,
          name: block.name,
          arguments: fromAnthropicToolUseBlock(block).arguments,
        };
      }
      const contentBlock = receivedMessages.at(-1)?.content[event.index];
      if (contentBlock?.type === 'thinking') {
        return { type: 'thinking_end' };
      }
      return null;
    }
    case 'message_delta': {
      const base = {
        output_tokens: event.usage.output_tokens,
        ...(usage?.input_tokens !== undefined ? { input_tokens: usage.input_tokens } : {}),
      };
      if (usage?.cache_read_input_tokens !== undefined) {
        return {
          type: 'message_end',
          finish_reason: fromAnthropicFinishReason(event.delta.stop_reason),
          usage: {
            ...base,
            cache_read_input_tokens: usage.cache_read_input_tokens,
            ...(usage.cache_creation_input_tokens !== undefined
              ? { cache_creation_input_tokens: usage.cache_creation_input_tokens }
              : {}),
          },
        };
      }
      return {
        type: 'message_end',
        finish_reason: fromAnthropicFinishReason(event.delta.stop_reason),
        usage: base,
      };
    }
    case 'message_stop':
      return null;
    default:
      return null;
  }
}

type ToolUseBlock = { type: 'tool_use'; id: string; name: string; input: unknown };

// The streaming `receivedMessages` already contains the in-flight assistant
// message; `index` addresses its content blocks 1:1 with the stream events.
function toolUseAt(
  receivedMessages: ReadonlyArray<{
    content: ReadonlyArray<{ type: string }>;
  }>,
  index: number,
): ToolUseBlock | undefined {
  const block = receivedMessages.at(-1)?.content[index];
  return block && block.type === 'tool_use' ? (block as ToolUseBlock) : undefined;
}

export {
  toAnthropicMessages,
  toAnthropicTools,
  fromAnthropicToolUseBlock,
  fromAnthropicFinishReason,
} from './translate.js';
