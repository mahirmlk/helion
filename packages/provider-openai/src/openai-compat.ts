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
  /**
   * The model is a reasoning model: it returns its thinking in a separate
   * field, and it rejects the fields the older completions API used.
   *
   * Auto-detected from the model name when it is not set.
   */
  reasoning?: boolean;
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
  /** True when the model returns its thinking in a separate field. */
  private readonly reasoning: boolean;
  private readonly providerOptions: OpenAICompatProviderOptions;

  constructor(options: OpenAICompatProviderOptions) {
    this.providerOptions = options;
    if (options.toolCalling === 'prompted') {
      // This adapter speaks the native tool-calling protocol. The prompted
      // protocol is a different one — the tool definitions go into the
      // prompt — and it lives in `@helion/provider-prompted`. Accepting the
      // flag here would advertise a capability this adapter does not have.
      throw new Error(
        "OpenAICompatProvider cannot use toolCalling 'prompted'. Wrap it in PromptedProvider instead.",
      );
    }
    this.model = options.model;
    this.id = options.providerId ?? detectProviderId(options.baseURL);
    this.defaultMaxTokens = options.defaultMaxTokens ?? DEFAULT_MAX_TOKENS;
    this.tokenizer = options.tokenizerEncoding
      ? createTokenizer(options.tokenizerEncoding)
      : defaultTokenizer;
    this.reasoning = options.reasoning ?? isReasoningModel(options.model);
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

  withModel(model: string): ModelProvider {
    return new OpenAICompatProvider({ ...this.providerOptions, model });
  }

  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    const messages = toOpenAIMessages(req.messages);
    // A provider that cannot call tools must not be sent any: offering them
    // would make the endpoint advertise a capability it does not have.
    const tools = this.capabilities.toolCalling === 'none' ? [] : toOpenAITools(req.tools);

    const maxTokens = req.max_tokens ?? this.defaultMaxTokens;
    const params: OpenAI.Chat.ChatCompletionCreateParamsStreaming = {
      model: this.model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      ...(tools.length > 0 ? { tools } : {}),
      // A reasoning model rejects the sampling fields of the older API and
      // counts the output tokens under a different name.
      ...(this.reasoning ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
      ...(!this.reasoning && req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.stop ? { stop: req.stop } : {}),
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
    /** True while the model is still producing its thinking. */
    let thinking = false;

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
        // Reasoning models return their thinking in a separate field. The
        // name differs between endpoints: OpenRouter calls it `reasoning`,
        // DeepSeek and others `reasoning_content`.
        const reasoning = readReasoningDelta(delta);
        if (reasoning !== undefined) {
          if (reasoning.length > 0) {
            yield { type: 'thinking_delta', text: reasoning };
          }
          thinking = true;
        } else if (thinking && (delta?.content || delta?.tool_calls)) {
          // The thinking block ended: the model moved on to the answer.
          yield { type: 'thinking_end' };
          thinking = false;
        }
        if (delta?.tool_calls) {
          for (const tcDelta of delta.tool_calls) {
            const index = tcDelta.index ?? 0;
            let call = calls.get(index);
            if (!call) {
              call = {
                id: null,
                name: '',
                arguments: '',
                fragments: [],
                started: false,
              };
              calls.set(index, call);
              callOrder.push(index);
            }
            // The id is taken once, while the call is still unannounced.
            // An endpoint that re-identifies a call after it was announced
            // would otherwise split it across two ids — and the model
            // expects the id it used.
            if (tcDelta.id && !call.started) call.id = tcDelta.id;
            if (tcDelta.function?.name && !call.name) {
              call.name = tcDelta.function.name;
            }
            const fragment = tcDelta.function?.arguments;
            if (fragment) {
              call.arguments += fragment;
              if (!call.started) call.fragments.push(fragment);
            }
            if (call.started) {
              // The call was already announced: the fragment belongs to it.
              if (fragment) {
                yield {
                  type: 'tool_call_delta',
                  id: call.id!,
                  arguments_delta: fragment,
                };
              }
              continue;
            }
            if (call.id === null) {
              // The endpoint has not named the call yet. Announcing it now
              // would mean announcing a synthetic id and then changing it,
              // which splits one call across two ids — and the model would
              // be sent an id it never used. The fragments wait.
              continue;
            }
            // The call can be announced now: its id is known.
            call.started = true;
            yield { type: 'tool_call_start', id: call.id, name: call.name };
            for (const buffered of call.fragments) {
              yield { type: 'tool_call_delta', id: call.id, arguments_delta: buffered };
            }
            call.fragments = [];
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
      if (!call.started) {
        // The endpoint never named the call. It is announced now, with a
        // synthetic id, and every event about it carries that id.
        const id = call.id ?? makeToolCallId(index);
        call.id = id;
        call.started = true;
        yield { type: 'tool_call_start', id, name: call.name };
        for (const buffered of call.fragments) {
          yield { type: 'tool_call_delta', id, arguments_delta: buffered };
        }
        call.fragments = [];
      }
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
        id: call.id!,
        name: call.name,
        arguments: parsed,
      };
    }

    if (thinking) {
      // The stream ended while the model was still thinking.
      yield { type: 'thinking_end' };
      thinking = false;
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

/**
 * A synthetic id for a call the endpoint never named.
 *
 * It is unique within the stream only. Every event about the call carries
 * it, so the call is never split across two ids.
 */
function makeToolCallId(index: number): string {
  return `tcdc_${index}`;
}

/**
 * The reasoning text in a delta, if the endpoint sends any.
 *
 * The field name differs between endpoints: OpenRouter uses `reasoning`,
 * DeepSeek and others `reasoning_content`. A delta that carries neither
 * returns `undefined` — the difference matters, because an empty reasoning
 * delta is still *part* of a thinking block.
 */
function readReasoningDelta(delta: unknown): string | undefined {
  if (typeof delta !== 'object' || delta === null) return undefined;
  const d = delta as { reasoning?: unknown; reasoning_content?: unknown };
  if (typeof d.reasoning === 'string') return d.reasoning;
  if (typeof d.reasoning_content === 'string') return d.reasoning_content;
  return undefined;
}

/**
 * Whether a model is a reasoning model.
 *
 * These models count their output tokens under `max_completion_tokens`,
 * reject the sampling fields of the older API, and return their thinking in
 * a separate field. The names are the only signal an OpenAI-compatible
 * endpoint gives, so the provider can also be told explicitly.
 */
export function isReasoningModel(model: string): boolean {
  const name = model.toLowerCase();
  // Strip a provider prefix such as "openai/o1" or "accounts/fireworks/models/x".
  const bare = name.split('/').pop() ?? name;
  return /^o[134](-|$)/.test(bare) || /^gpt-5/.test(bare) || bare.includes('reasoner');
}

/** A tool call being assembled from the stream. */
type PendingToolCall = {
  /**
   * The id the endpoint gave the call, once it is known.
   *
   * `null` until then: a call is not announced before its id is known, so
   * every event about it carries the same id.
   */
  id: string | null;
  name: string;
  /** The raw JSON text of the arguments, assembled from the fragments. */
  arguments: string;
  /** The argument fragments seen so far, in order. */
  fragments: string[];
  /** True once `tool_call_start` has been emitted for this call. */
  started: boolean;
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

export type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionMessageToolCall,
  ChatCompletionTool,
};
