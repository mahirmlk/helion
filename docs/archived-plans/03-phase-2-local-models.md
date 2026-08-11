> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: ✅ DELIVERED** — Phase 2 was completed as planned. Provider abstraction (`ModelProvider` interface), Anthropic provider, OpenAI-compat provider, Ollama support, prompted tool-calling fallback (`provider-prompted`), and model routing are fully implemented. The `models.yaml` config system supports custom providers. See `packages/provider-anthropic/`, `packages/provider-openai/`, `packages/provider-prompted/`, and `packages/provider-shared/` for the current implementations.

---

# Phase 2 — Local Models

**Goal:** Make Helion work with local models via Ollama, LM Studio, and vLLM. Build the provider abstraction properly. Add a prompted tool-calling fallback for models that can't do native tool use. Introduce the model router.

**Duration:** 2–3 weeks

**Exit criteria:** The Phase 1 eval set passes on `qwen2.5-coder:7b` via Ollama at ≥60% of the rate it passes on Sonnet. The agent loop itself is provider-agnostic — switching providers requires only a config change.

---

## Tasks

### 2.1 — Refactor provider layer (Week 1)

**`packages/agent-core/src/provider.ts`** — already defined in Phase 0. Confirm it stays clean and is the only import boundary.

- [ ] Audit all imports in `agent-core` for any `from '@anthropic-ai/sdk'` or `from 'openai'` — these are forbidden in core
- [ ] Add ESLint rule `no-restricted-imports` to enforce (or Biome equivalent)
- [ ] All `Message`, `Tool`, `CompletionChunk` types are provider-agnostic

**Acceptance:** Grep finds zero provider SDK imports in `packages/agent-core/src/`. CI enforces it.

### 2.2 — OpenAI-compatible provider (Week 1)

**`packages/provider-openai/src/index.ts`** — uses `openai` SDK, but talks to anything speaking the `/v1/chat/completions` protocol.

- [ ] Implement `ModelProvider.complete()`:
  - Map `Message[]` → OpenAI `ChatCompletionMessageParam[]`
  - `tool_calls` in assistant message → `{ role: 'assistant', tool_calls: [...] }`
  - Tool results → `{ role: 'tool', tool_call_id, content }`
  - Tools → `{ type: 'function', function: { name, description, parameters } }`
  - Stream via `client.chat.completions.create({ stream: true, ... })`
- [ ] Translate SSE chunks:
  - `choices[0].delta.content` → `{ type: 'text_delta', text }`
  - `choices[0].delta.tool_calls` (with `index`, `id`, `function.name`, `function.arguments`) → `tool_call_start`, `tool_call_delta`, `tool_call_end`
  - `choices[0].finish_reason` → `message_end`
  - `usage` (when `stream_options.include_usage = true`) → emit a final usage chunk
- [ ] `countTokens()`: rough estimate using `gpt-tokenizer` package (tiktoken-compatible)
- [ ] Capabilities: `toolCalling: 'native'` for models that support it; expose a config to force `'prompted'`

**Acceptance:** Works against OpenAI (`gpt-4o`), Groq (`llama-3.3-70b-versatile`), and Ollama (`qwen2.5-coder:7b`).

### 2.3 — Ollama-specific concerns (Week 1–2)

- [ ] Auto-detect Ollama: if `OLLAMA_HOST` env var is set or local server at `http://localhost:11434`, use Ollama's API directly (faster, no OpenAI translation)
- [ ] Set `num_ctx` to model's max (e.g., 32k for Qwen2.5) — Ollama defaults to 2048
- [ ] Pre-warm the model on session start (avoids 5s first-request penalty)
- [ ] Tool calling on Ollama: only certain models support it (qwen2.5, llama3.1+, mistral-nemo, hermes-3). Capability detection happens at first call by sending a tiny tool-call probe; cache the result.
- [ ] Graceful error: if a model can't do tool calling, the `ModelRouter` (2.5) automatically routes to prompted mode

**Acceptance:** Ollama adapter passes the Phase 1 eval set with `qwen2.5-coder:7b` at the target rate.

### 2.4 — Prompted tool-calling fallback (Week 2)

The hardest part of supporting weak local models. The agent loop must work *the same way* regardless of how the model emits tool calls.

**`packages/provider-prompted/src/index.ts`** — wraps any text-completion provider, injects tools as prompt, parses the response.

**System prompt fragment (injected when `toolCalling: 'prompted'`):**
```
You have access to the following tools. To use a tool, respond with a <tool_call>...</tool_call> block.

<tool_call>
{"name": "read", "arguments": {"path": "src/index.ts"}}
</tool_call>

You may call multiple tools in one turn. After tool execution, you'll receive the results and can continue reasoning. If you don't need a tool, just respond with text.
```

**Parser:** after each model response, scan for `<tool_call>...</tool_call>` blocks (allow newlines/whitespace), JSON-parse each, validate against the tool's schema, then emit the same `CompletionChunk` events as the native path.

```ts
function parseToolCalls(text: string): ToolCall[] {
  const re = /<tool_call>\s*(\{[\s\S]*?\})\s*</tool_call>/g;
  const out: ToolCall[] = [];
  let m;
  let i = 0;
  while ((m = re.exec(text)) !== null) {
    try {
      const obj = JSON.parse(m[1]);
      if (typeof obj.name === 'string' && typeof obj.arguments === 'object') {
        out.push({ id: `tc_${i++}`, name: obj.name, arguments: obj.arguments });
      }
    } catch {
      // skip malformed block
    }
  }
  return out;
}
```

**Re-prompt on parse failure:**
- If parser finds 0 tool calls but the model wrote text that *looks* like it's about to (e.g., `I'll now read the file: <tool_call>{...` with no closing tag), inject a follow-up: "Your previous response was incomplete. Please finish the <tool_call>...</tool_call> block or re-respond."
- If parser finds malformed JSON inside a block, inject: "Your previous tool call had invalid JSON. Please re-emit the tool call with valid JSON."
- Cap re-prompts at 2 per turn — after that, surface the error and let the model try text-only.

- [ ] Implement parser
- [ ] Implement re-prompt logic
- [ ] Fuzz test the parser with malformed inputs (truncated, nested braces, unicode)

**Acceptance:** `qwen2.5-coder:7b` via prompted mode passes ≥60% of Phase 1 eval set. `llama-3.8b` passes ≥40%.

### 2.5 — Model router (Week 2–3)

**`packages/agent-core/src/router.ts`:**

```ts
export type RouterConfig = {
  default: ModelConfig;
  small?: ModelConfig;       // cheap, fast (for sub-tasks, summaries)
  local?: ModelConfig;       // local-only mode
  review?: ModelConfig;      // for code review
  byCapability?: Record<string, ModelConfig>;
};

export type ModelConfig = {
  providerId: string;
  model: string;
  options?: Record<string, unknown>;
};

export class ModelRouter {
  constructor(private registry: ProviderRegistry, private config: RouterConfig) {}

  pick(task: AgentTask): ModelProvider { /* ... */ }
}
```

- [ ] `pick()` strategy:
  - If `task.localOnly` and `config.local` exists → local
  - If `task.budget < threshold` → `config.small`
  - If `task.kind === 'review'` and `config.review` → review model
  - Else → `config.default`
- [ ] `ProviderRegistry` is a singleton that lazy-instantiates providers from a `models.yaml` config
- [ ] Per-session model override: `--model` CLI flag (Phase 4 UI)

**Config file (`~/.config/helion/models.yaml`):**
```yaml
providers:
  anthropic:
    type: anthropic
    apiKey: ${ANTHROPIC_API_KEY}
  ollama:
    type: openai-compatible
    baseUrl: http://localhost:11434/v1
    apiKey: ollama

models:
  default:
    providerId: anthropic
    model: claude-3-5-sonnet-20241022
  small:
    providerId: anthropic
    model: claude-3-5-haiku-20241022
  local:
    providerId: ollama
    model: qwen2.5-coder:7b
  review:
    providerId: anthropic
    model: claude-3-5-sonnet-20241022
```

- [ ] Implement `yaml` parsing with `${ENV_VAR}` interpolation
- [ ] Validate on load: every `providerId` exists; required fields present

**Acceptance:** Config file loads, registry instantiates providers on demand, `router.pick()` returns the right provider for each task type.

### 2.6 — Eval set v2 (Week 3)

- [ ] Add `model` and `promptMode` fields to each case in `evals/v1/cases.yaml`
- [ ] Add a runner mode `--all-models` that runs the full case set against every configured model
- [ ] Add 5 new cases specifically designed for local-model stress (long outputs, ambiguous replacements, multi-tool)
- [ ] Generate a comparison report: `evals/results/comparison-{date}.md` with per-model pass rates

**Acceptance:** A single command runs the eval set against all configured models and produces a markdown comparison table.

---

## Files Created

```
packages/
├── provider-openai/
│   ├── src/
│   │   ├── index.ts
│   │   ├── translate.ts        # Message[] ↔ OpenAI ChatCompletionMessageParam
│   │   ├── stream.ts           # SSE → CompletionChunk
│   │   └── tokens.ts           # tiktoken-based counting
│   └── test/
│       ├── translate.test.ts
│       └── stream.test.ts
├── provider-prompted/
│   ├── src/
│   │   ├── index.ts
│   │   ├── format.ts           # tools → prompt text
│   │   ├── parse.ts            # text → tool calls
│   │   ├── repair.ts           # re-prompt on malformed
│   │   └── wrappers/
│   │       ├── anthropic-prompted.ts
│   │       ├── openai-prompted.ts
│   │       └── ollama-prompted.ts
│   └── test/
│       ├── parse.test.ts
│       ├── repair.test.ts
│       └── fuzz.test.ts
└── agent-core/src/
    ├── router.ts
    ├── registry.ts             # ProviderRegistry
    └── config.ts               # models.yaml loader
```

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Local model quality varies wildly | Document recommended models per task type; provide a `helion doctor` command that probes model capabilities |
| Prompted mode is fragile to model updates | Pin recommended model versions; regression-test the parser against real model outputs on every release |
| Token counting is approximate for local models | Use provider-reported counts when available; fall back to `gpt-tokenizer` as a rough estimate |
| Ollama server not running | Detect at startup, print a clear error: "Ollama not reachable at http://localhost:11434. Run `ollama serve` or configure `OLLAMA_HOST`." |

---

## Definition of Done (this phase)

- [ ] `helion --model=qwen2.5-coder:7b` (via Ollama) runs the agent loop
- [ ] Phase 1 eval set passes on Sonnet (≥80%) and on Qwen 7B (≥60%)
- [ ] Provider abstraction holds: no provider SDK imports in `agent-core`
- [ ] Model router selects correctly per task type
- [ ] `models.yaml` config works with env-var interpolation
- [ ] `helion doctor` command reports provider connectivity and model capabilities
