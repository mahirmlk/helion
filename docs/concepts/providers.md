# Provider Layer

`ModelProvider` is the boundary between the agent loop and model APIs:

```ts
export interface ModelProvider {
  readonly id: 'anthropic' | 'openai' | 'groq' | 'ollama' | 'vllm' | 'custom';
  readonly model: string;
  readonly capabilities: {
    toolCalling: 'native' | 'prompted' | 'none';
    streaming: 'sse' | 'none';
    maxContextTokens: number;
    supportsImages: boolean;
    supportsPromptCache: boolean;
    supportsExactCount?: boolean;
  };
  complete(req: CompletionRequest): AsyncIterable<CompletionChunk>;
  estimateTokens(text: string): number;
  countTokens?(text: string): Promise<number>;
  countRequestTokens?(request: CompletionRequest): Promise<number | null>;
}
```

The agent loop sees only this interface. Concrete providers live in `packages/provider-*` and are never imported by `agent-core`.

## Built-in providers

- **`provider-anthropic`** — the Messages API. Streams through the beta prompt-caching client, so stable prefixes (system prompt, tools, conversation) are served from cache on repeated turns. Cache hits are reported on the `usage` event (`cache_read_input_tokens` / `cache_creation_input_tokens`) and priced at a fraction of normal input. Optional `useExactCounting` calls the official count-tokens API via `countRequestTokens`, advertising `supportsExactCount`.
- **`provider-openai`** — an OpenAI-compatible client that works against OpenAI, Groq, Ollama, vLLM, and LM Studio with no code changes.
- **`provider-prompted`** — the fallback for models without native tool calling. Injects tool definitions as XML and parses `<tool_call>` blocks from the response with a streaming state machine, emitting the same `CompletionChunk` events as the native path. The agent loop never knows it's running on a weak model.

## Token counting & safety margins

`estimateTokens(text)` is a synchronous local heuristic via `@helion/native` — the `BpeTokenizer` (cl100k/o200k from `gpt-tokenizer`) or the `UnicodeTokenizer` heuristic, selected by `createTokenizer()`. Providers take a `tokenizerEncoding` option. `countTokens?(text)` is an optional async provider-specific method (e.g. Anthropic's exact count-tokens API). When available, `countRequestTokens(request)` returns an exact count for the whole request.

Context budgeting keeps a safety margin so the assembled window never overflows the model's real limit: `budgetForMaxContext(maxContextTokens, { marginRatio })` derives a `ContextBudget` keeping 5% of the window free by default, and `countWithMargin`/`wouldExceedMaxTokens` apply the same margin per string. When a provider advertises `supportsExactCount`, the agent confirms a local-estimate compaction trigger with the exact API before summarizing.

## Prompt caching

`CacheStrategy` in `agent-core` decides where `cache_control: { type: 'ephemeral' }` breakpoints go (end of system prompt, end of tool definitions, end of conversation prefix). Providers that support caching (`capabilities.supportsPromptCache`) report how many tokens were read from / written into the cache, which `UsageTracker` converts into accurate per-turn cost.
