import {
  type CompletionChunk,
  type CompletionRequest,
  type ModelProvider,
  type ProviderCapabilities,
  type ProviderId,
  isRetryableProviderMessage,
  isRetryableProviderStatus,
} from '@helion/agent-core';
import { type NativeTokenizer, type TokenizerEncoding, createTokenizer } from '@helion/native';
import { DEFAULT_AGENT, type PooledAgent } from '@helion/provider-shared';
import OpenAI from 'openai';
import type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionMessageToolCall,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import { fromOpenAIFinishReason, toOpenAIMessages, toOpenAITools } from './translate.js';

export type OpenAICompatProviderOptions = {
  apiKey: string;
  model: string;
  baseURL?: string;
  maxContextTokens?: number;
  defaultMaxTokens?: number;
  organization?: string;
  providerId?: ProviderId;
  supportsPromptCache?: boolean;
  supportsImages?: boolean;
  toolCalling?: 'native' | 'prompted' | 'none';
  httpAgent?: PooledAgent;
  /** Tokenizer encoding for `countTokens` (cl100k default). */
  tokenizerEncoding?: Exclude<TokenizerEncoding, 'heuristic'>;
};

const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_MAX_CONTEXT = 128_000;
const MIN_MAX_CONTEXT = 1_000;
const MAX_MAX_CONTEXT = 10_000_000;

const defaultTokenizer = createTokenizer('cl100k');

export class OpenAICompatProvider implements ModelProvider {
  readonly id: ProviderId;
  readonly model: string;
  readonly capabilities: ProviderCapabilities;

  private readonly client: OpenAI;
  private readonly defaultMaxTokens: number;
  private readonly tokenizer: NativeTokenizer;

  constructor(options: OpenAICompatProviderOptions) {
    this.model = options.model;
    this.id = options.providerId ?? detectProviderId(options.baseURL);
    this.defaultMaxTokens = options.defaultMaxTokens ?? DEFAULT_MAX_TOKENS;
    this.tokenizer = options.tokenizerEncoding
      ? createTokenizer(options.tokenizerEncoding)
      : defaultTokenizer;
    this.capabilities = {
      toolCalling: options.toolCalling ?? 'native',
      streaming: 'sse',
      maxContextTokens: sanitizeMaxContextTokens(options.maxContextTokens) ?? DEFAULT_MAX_CONTEXT,
      supportsImages: options.supportsImages ?? false,
      supportsPromptCache: options.supportsPromptCache ?? false,
    };
    const baseURL = options.baseURL;
    const isHttps = !baseURL || new URL(baseURL).protocol === 'https:';
    this.client = new OpenAI({
      apiKey: options.apiKey,
      ...(options.baseURL ? { baseURL: options.baseURL } : {}),
      ...(options.organization ? { organization: options.organization } : {}),
      ...(isHttps ? { httpAgent: options.httpAgent ?? DEFAULT_AGENT } : {}),
    });
  }

  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    const messages = toOpenAIMessages(req.messages);
    const tools = toOpenAITools(req.tools);

    const params: OpenAI.Chat.ChatCompletionCreateParamsStreaming = {
      model: this.model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      ...(tools.length > 0 ? { tools } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.stop ? { stop: req.stop } : {}),
      ...(req.max_tokens ? { max_tokens: req.max_tokens } : { max_tokens: this.defaultMaxTokens }),
    };

    const requestOptions: OpenAI.RequestOptions = {
      ...(req.signal ? { signal: req.signal } : {}),
    };

    let stream: Awaited<ReturnType<typeof this.client.chat.completions.create>>;
    try {
      stream = await this.client.chat.completions.create(params, requestOptions);
    } catch (err) {
      yield toErrorChunk(err);
      return;
    }

    let finishReason = 'stop';
    let usage: { input_tokens: number; output_tokens: number } | undefined;

    yield { type: 'message_start' };

    /**
     * The tool calls seen in this stream, keyed by the *index* the endpoint
     * uses to refer to them.
     *
     * The index is the only stable key: an OpenAI-compatible endpoint sends
     * the call's id and function name in the first delta and only the index
     * in the argument fragments that follow. Keying by the id of the delta
     * that happens to carry one therefore loses every fragment after the
     * first.
     */
    const calls = new Map<number, PendingToolCall>();
    const callOrder: number[] = [];

    try {
      for await (const raw of stream as AsyncIterable<ChatCompletionChunk>) {
        const choice = raw.choices?.[0];
        if (choice?.finish_reason) {
          finishReason = choice.finish_reason;
        }
        const delta = choice?.delta;
        if (delta?.content) {
          yield { type: 'text_delta', text: delta.content };
        }
        if (delta?.tool_calls) {
          for (const tcDelta of delta.tool_calls) {
            const index = tcDelta.index ?? 0;
            let call = calls.get(index);
            if (!call) {
              call = {
                id: tcDelta.id ?? makeToolCallId(index),
                name: tcDelta.function?.name ?? '',
                arguments: '',
              };
              calls.set(index, call);
              callOrder.push(index);
              yield { type: 'tool_call_start', id: call.id, name: call.name };
            } else if (tcDelta.id && tcDelta.id !== call.id) {
              // The endpoint re-identified the call. The newest id wins, so
              // every later fragment refers to the same call.
              call.id = tcDelta.id;
            }
            if (tcDelta.function?.name && !call.name) {
              call.name = tcDelta.function.name;
            }
            if (tcDelta.function?.arguments) {
              call.arguments += tcDelta.function.arguments;
              yield {
                type: 'tool_call_delta',
                id: call.id,
                arguments_delta: tcDelta.function.arguments,
              };
            }
          }
        }
        if (raw.usage) {
          usage = {
            input_tokens: raw.usage.prompt_tokens,
            output_tokens: raw.usage.completion_tokens,
          };
        }
      }
    } catch (err) {
      yield toErrorChunk(err);
      return;
    }

    // The call is complete only when its arguments parse. An endpoint that
    // streams a truncated call must not turn into a tool call with half an
    // argument object.
    for (const index of callOrder) {
      const call = calls.get(index);
      if (!call) continue;
      const parsed = parseToolArguments(call.arguments);
      if (parsed === undefined) {
        yield {
          type: 'error',
          error: {
            message: `the model streamed invalid JSON arguments for tool call ${call.id}`,
            code: 'invalid_tool_arguments',
            retryable: false,
          },
        };
        return;
      }
      yield {
        type: 'tool_call_end',
        id: call.id,
        name: call.name,
        arguments: parsed,
      };
    }

    yield {
      type: 'message_end',
      finish_reason: fromOpenAIFinishReason(finishReason),
      ...(usage ? { usage } : {}),
    };
  }

  /**
   * Synchronous local heuristic for the hot path (context budgets, tool-output
   * truncation, cache breakpoints). Backed by the local tokenizer with a 5%
   * safety margin.
   */
  estimateTokens(text: string): number {
    return this.tokenizer.countWithMargin(text);
  }

  async countTokens(text: string): Promise<number> {
    return this.tokenizer.countWithMargin(text);
  }
}

function detectProviderId(baseURL: string | undefined): ProviderId {
  if (!baseURL) return 'openai';
  const lower = baseURL.toLowerCase();
  if (lower.includes('ollama') || lower.includes(':11434')) return 'ollama';
  if (lower.includes('groq')) return 'groq';
  if (lower.includes('vllm')) return 'vllm';
  return 'custom';
}

/** Positive integers are clamped to [1_000, 10_000_000]; anything else falls back to the default. */
function sanitizeMaxContextTokens(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isInteger(value) || value <= 0) return undefined;
  return Math.min(Math.max(value, MIN_MAX_CONTEXT), MAX_MAX_CONTEXT);
}

function makeToolCallId(index: number): string {
  return `tcdc_${index}`;
}

/** A tool call being assembled from the stream. */
type PendingToolCall = {
  id: string;
  name: string;
  /** The raw JSON text of the arguments, assembled from the fragments. */
  arguments: string;
};

/**
 * Parse the assembled arguments.
 *
 * Returns `undefined` when the text is not valid JSON, so the caller can
 * report it rather than execute a call with a half-built argument object.
 * An empty string means "no arguments", which is a valid call.
 */
function parseToolArguments(text: string): unknown | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0) return {};
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function toErrorChunk(err: unknown): CompletionChunk {
  if (err instanceof OpenAI.APIError) {
    return {
      type: 'error',
      error: {
        message: err.message,
        code: String(err.status),
        retryable: isRetryableProviderStatus(err.status),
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

export type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionMessageToolCall,
  ChatCompletionTool,
};
