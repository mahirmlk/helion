import Anthropic from '@anthropic-ai/sdk';
import type { MessageStream } from '@anthropic-ai/sdk/lib/MessageStream';
import type { PromptCachingBetaMessageStream } from '@anthropic-ai/sdk/lib/PromptCachingBetaMessageStream';
import type { RawPromptCachingBetaMessageStreamEvent } from '@anthropic-ai/sdk/resources/beta/prompt-caching/messages';
import type { RawMessageStreamEvent } from '@anthropic-ai/sdk/resources/messages';
import type {
  CompletionChunk,
  CompletionRequest,
  ModelProvider,
  ProviderCapabilities,
  ProviderId,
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

const tokenizer: NativeTokenizer = createTokenizer('cl100k');

export class AnthropicProvider implements ModelProvider {
  readonly id: ProviderId = 'anthropic';
  readonly model: string;
  readonly capabilities: ProviderCapabilities;

  private readonly client: Anthropic;
  private readonly defaultMaxTokens: number;
  private readonly useExactCounting: boolean;
  private readonly localTokenizer: NativeTokenizer;

  constructor(options: AnthropicProviderOptions) {
    this.model = options.model ?? DEFAULT_MODEL;
    this.defaultMaxTokens = options.defaultMaxTokens ?? DEFAULT_MAX_TOKENS;
    this.useExactCounting = options.useExactCounting ?? false;
    this.localTokenizer = options.tokenizerEncoding
      ? createTokenizer(options.tokenizerEncoding)
      : tokenizer;
    this.capabilities = {
      toolCalling: 'native',
      streaming: 'sse',
      maxContextTokens: options.maxContextTokens ?? DEFAULT_MAX_CONTEXT,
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
    return {
      type: 'error',
      error: {
        message: err.message,
        code: String(err.status),
      },
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { type: 'error', error: { message, code: 'unknown' } };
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

function toCompletionChunk(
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
      if (event.content_block.type === 'text') {
        return { type: 'text_delta', text: '' };
      }
      if (event.content_block.type === 'tool_use') {
        return {
          type: 'tool_call_start',
          id: event.content_block.id,
          name: event.content_block.name,
        };
      }
      return null;
    }
    case 'content_block_delta': {
      if (event.delta.type === 'text_delta') {
        return { type: 'text_delta', text: event.delta.text };
      }
      if (event.delta.type === 'input_json_delta') {
        return {
          type: 'tool_call_delta',
          id: event.index.toString(),
          arguments_delta: event.delta.partial_json,
        };
      }
      return null;
    }
    case 'content_block_stop': {
      const lastToolUse = receivedMessages
        .flatMap((m) => m.content)
        .filter(
          (b): b is { type: 'tool_use'; id: string; name: string; input: unknown } =>
            b.type === 'tool_use',
        )
        .at(-1);
      if (lastToolUse) {
        return {
          type: 'tool_call_end',
          id: lastToolUse.id,
          name: lastToolUse.name,
          arguments: fromAnthropicToolUseBlock(lastToolUse).arguments,
        };
      }
      return null;
    }
    case 'message_delta': {
      const base = {
        input_tokens: usage?.input_tokens ?? 0,
        output_tokens: event.usage.output_tokens,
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

export {
  toAnthropicMessages,
  toAnthropicTools,
  fromAnthropicToolUseBlock,
  fromAnthropicFinishReason,
} from './translate.js';
