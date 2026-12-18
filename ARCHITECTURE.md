# Helion — Architecture

> **Status:** locked-in design. Any deviation from this document requires updating this file in the same PR.

This document is the canonical technical reference for Helion. It answers: *what are the major subsystems, how do they talk, what are the key interfaces, and what are the non-negotiable constraints?*

For *what gets built and when*, see [`docs/archived-plans/`](./docs/archived-plans/) (historical reference).
For *how agents operate within the project*, see [`AGENTS.md`](./AGENTS.md).
For *how to contribute*, see [`CONTRIBUTING.md`](./CONTRIBUTING.md).

---

## 1. System Overview

Helion is a **headless agent core** consumed by **two UIs** (CLI, Desktop). The core exposes an `AsyncIterable<AgentEvent>` stream; the UIs render it. Nothing about the UI is allowed to leak into the core, and nothing about a specific provider is allowed to leak into the core.

```
┌─────────────────────────────────────────────────────────────────────┐
│                            UIs (presentation)                       │
│  ┌─────────────────────────────┐    ┌──────────────────────────────┐ │
│  │  CLI (Ink + React)          │    │  Desktop (Tauri + React)     │ │
│  │  packages/cli               │    │  apps/desktop                │ │
│  └─────────────┬───────────────┘    └──────────────┬───────────────┘ │
│                │                                   │                 │
│                └─────────────┬─────────────────────┘                 │
│                              │ consumes AgentEvent                  │
└──────────────────────────────┼──────────────────────────────────────┘
                               │
┌──────────────────────────────┼──────────────────────────────────────┐
│  Headless Core               │                                      │
│  ┌───────────────────────────▼───────────────────────────────────┐   │
│  │  Agent Loop  (ReAct + plan-checkpoint)                        │   │
│  │  packages/agent-core                                         │   │
│  └──────┬─────────────┬──────────────┬──────────────┬───────────┘   │
│         │             │              │              │               │
│  ┌──────▼─────┐  ┌────▼─────┐  ┌─────▼──────┐  ┌────▼─────┐         │
│  │ Context    │  │ Tools    │  │ Permission │  │ Session  │         │
│  │ Manager    │  │ Registry │  │ Engine     │  │ Store    │         │
│  └──────┬─────┘  └────┬─────┘  └─────┬──────┘  └────┬─────┘         │
│         │             │              │              │               │
│  ┌──────▼─────────────▼──────────────▼──────────────▼───────────┐   │
│  │              Shared Infrastructure                            │   │
│  │   FileStore   ShellExec   Tokenizer   UsageTracker   Retrieval│   │
│  └───────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────┘
                               │
┌──────────────────────────────┼──────────────────────────────────────┐
│  Provider Layer (swap-able, no core imports)                        │
│  ┌─────────────────┐  ┌─────────────────┐  ┌────────────────────┐    │
│  │  Anthropic      │  │  OpenAI-compat  │  │  Prompted fallback │    │
│  │  packages/      │  │  (OpenAI, Groq, │  │  (wraps any text   │    │
│  │  provider-      │  │  Ollama, vLLM)  │  │  completion)       │    │
│  │  anthropic      │  │  packages/      │  │  packages/         │    │
│  │                 │  │  provider-openai│  │  provider-prompted │    │
│  └─────────────────┘  └─────────────────┘  └────────────────────┘    │
└─────────────────────────────────────────────────────────────────────┘
                               │
┌──────────────────────────────┼──────────────────────────────────────┐
│  External Surfaces                                                    │
│  • Cloud APIs (Anthropic, OpenAI, Groq)                                │
│  • Local servers (Ollama, vLLM, LM Studio)                            │
│  • MCP servers (stdio + HTTP+SSE)                                     │
│  • Local filesystem + sandboxed shell                                 │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 2. Repository Layout

Helion is a **Bun workspace** monorepo.

```
helion/
├── README.md
├── ARCHITECTURE.md              ← you are here
├── AGENTS.md                    ← agent definitions for the project
├── CONTRIBUTING.md
├── LICENSE
├── package.json                 ← root: workspaces, scripts, devDeps
├── tsconfig.base.json
├── biome.json
├── vitest.config.ts
├── .gitignore
│
├── packages/                    ← libraries, no UI
│   ├── agent-core/              ← the loop, types, events, usage, cache strategy
│   ├── provider-anthropic/      ← Anthropic Messages API (with prompt caching)
│   ├── provider-openai/         ← OpenAI-compat: OpenAI, Groq, Ollama, vLLM
│   ├── provider-shared/         ← shared connection pooling (keep-alive agent)
│   ├── provider-prompted/       ← fallback for models without native tool use
│   ├── tools/                   ← built-in tools
│   ├── fs/                      ← FileStore, edit engine, path-jail
│   ├── shell/                   ← sandboxed shell executor
│   ├── permissions/             ← static + interactive engine
│   ├── context/                 ← context manager, compact, tokenizer
│   ├── repo-map/                ← ranked symbol overview (TS, in @helion/native)
│   ├── rag/                     ← retrieval layer: chunking + BM25 ranking
│   ├── sessions/                ← SQLite + append-only journal hybrid store
│   ├── native/                  ← tokenizer, streaming tool-call parser, repo map, render engine
│   ├── mcp/                     ← MCP client + adapter
│   ├── security/                ← sandbox policy + escape-test definitions
│   ├── sandbox-helper/          ← Windows AppContainer + Job Object helper (Rust)

│   ├── subagents/               ← user-defined @-invoked subagents
│   ├── skills/                  ← reusable procedures (markdown) — library, not wired into any surface
│   ├── hooks/                   ← pre/post-tool-event shell hooks — library, not wired into any surface
│   ├── plugins/                 ← installable bundles — library, not wired into any surface
│   ├── daemon/                  ← persistent background daemon
│   ├── lsp/                     ← LSP client (diagnostics, semantic queries)
│   ├── reach/                   ← internet-access tools — library, not wired into any surface (its URL guard moved to @helion/security)
│   ├── mcp-servers/             ← in-repo MCP servers (examples, used by the eval suites)
│   ├── telemetry/               ← opt-in telemetry — library, not wired into any surface (see TELEMETRY.md)
│   └── ui/                      ← shared React components
│
├── apps/
│   └── desktop/                 ← Tauri app (React frontend + Rust shell)
│
├── evals/                       ← deterministic suites, real-model runner, benchmark adapters
├── docs/                        ← VitePress site source
├── examples/                    ← example mcp.json, models.yaml
└── scripts/                     ← release, ci helpers
```

### Why this layout?

- **`packages/*` are libraries, not apps.** They have a single `index.ts` entry, are published to a workspace registry, and have no UI dependencies.
- **`apps/desktop` is the only "app."** The CLI is treated as a library + binary, not an app — its entry is `packages/cli/src/bin/helion.ts`.
- **`packages/ui` is shared components** that both the CLI and the Desktop import. This is what makes the two UIs consistent.
- **`packages/agent-core` is the heart.** It depends on other packages but no package depends on it back except `tools`, `permissions`, `context`, `mcp`, and the two UIs.

---

## 3. Core Types & Interfaces

These are the contracts that hold the system together. They live in `packages/agent-core/src/`.

### 3.1 `AgentEvent` — the event stream

Every interaction between the core and the UIs is an `AsyncIterable<AgentEvent>`. The UIs do not call into the agent; they consume events and emit user inputs (messages, permission decisions, model switches) through separate channels.

```ts
export type AgentEvent =
  | { type: 'session_start'; session_id: string; model: string }
  | { type: 'status'; status: 'thinking'; tool?: string }
  | { type: 'message_start'; role: 'assistant' }
  | { type: 'text_delta'; delta: string }
  | { type: 'thinking_delta'; delta: string }
  | { type: 'thinking_end' }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; arguments_delta: string }
  | { type: 'tool_call_end'; id: string; arguments: unknown }
  | { type: 'tool_result'; id: string; name: string; output: string; is_error: boolean; duration_ms: number }
  | { type: 'permission_required'; request: PermissionRequest; requestId: string }
  | { type: 'permission_resolved'; request: PermissionRequest; requestId: string; decision: 'allow' | 'deny' }
  | { type: 'usage'; input_tokens: number; output_tokens: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; cost_usd: number }
  | { type: 'compaction'; before_tokens: number; after_tokens: number; summary: string }
  | { type: 'edit_ghost'; id: string; name: string; path?: string; ready: boolean; preview?: string }
  | { type: 'plan_proposed'; steps: Array<{ id: string; tool: string; args: unknown; rationale: string }>; text: string }
  | { type: 'plan_step_status'; planId: string; stepId: string; stepIndex: number; status: 'pending' | 'running' | 'done' | 'error' }
  | { type: 'message_end'; finish_reason: 'stop' | 'tool_use' | 'max_tokens' | 'error' | 'plan' }
  | { type: 'error'; error: { message: string; code?: string } }
  | { type: 'session_end'; reason: 'completed' | 'aborted' | 'error' | 'budget_exceeded' | 'max_steps' | 'plan'; message?: string };
```

**Why a single tagged union, not a class hierarchy:** discriminated unions are exhaustive in TypeScript; the UI can render every variant with a switch, and adding a new event type is a single file change that the compiler will surface everywhere it's not handled.

The `usage` event carries prompt-cache metrics when the provider reports them: `cache_read_input_tokens` (tokens served from a cached prefix) and `cache_creation_input_tokens` (tokens written into the cache). Both feed the cost model — cached reads are priced at a fraction of normal input — and are surfaced in the UI as cache hit totals.

`reason: 'plan'` on `session_end` indicates the session ended because the agent finished by proposing a plan that requires user approval before execution. It is not a pause; the session terminates and a new run begins after approval.

**`edit_ghost` lifecycle:** while provider tool-call arguments stream, the shared agent callback feeds edit/write deltas to `StreamingEditCoordinator`. Once a complete change is available, CLI and Desktop receive an `edit_ghost` preview containing the changed block only. The coordinator stages changes in `SpeculativeVfs` but discards the overlay at tool-call end or run cancellation; it never writes the project tree. The ordinary permission engine remains authoritative: only the real tool call can write after its permission decision, and a denied call has no filesystem side effect. Ghost previews are informational and are not stored as conversation history.

### 3.2 `Message` — the conversation log

```ts
export type Role = 'system' | 'user' | 'assistant' | 'tool';

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { kind: 'base64' | 'url'; data: string; mime_type: string } };

export type Message =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentBlock[] }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[]; finish_reason: string }
  | { role: 'tool'; tool_call_id: string; name: string; content: string };
```

This is the **canonical** representation. Provider adapters translate to/from their native formats at the boundary.

### 3.3 `Tool` — the tool contract

```ts
export type JSONSchema = {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  // ...standard JSON Schema draft-07 fields
} & Record<string, unknown>;

export type Tool = {
  name: string;             // globally unique
  description: string;      // what the model sees
  parameters: JSONSchema;   // validated with Ajv before execution
  execute: (args: unknown, ctx: ToolContext) => Promise<ToolResult>;
  tags?: ReadonlyArray<string>;
  origin?: ToolOrigin;      // defaults to 'builtin'
  source?: string;          // e.g. MCP server id or plugin name
  authorizeEffectAtExecution?: boolean;
  planPermissionActions?: (
    args: unknown,
    ctx: ToolContext,
  ) => Promise<ReadonlyArray<PermissionAction>> | ReadonlyArray<PermissionAction>;
};

export type ToolContext = {
  cwd: string;
  env: Readonly<Record<string, string>>;
  abortSignal: AbortSignal;
  permissions: PermissionEngine;
  provider?: ModelProvider;
  onPermissionRequest?: PermissionRequestHandler;
  /** The parent run's usage tracker, so delegated work (subagents) counts
   *  against the same budget as the parent. */
  usage?: UsageTracker;
  /** The files this run has successfully written or edited so far — the
   *  run's own ledger, not a model-supplied list. */
  changedPaths?: ReadonlyArray<string>;
  /** The actions the agent approved for this call. Present only when the
   *  tool declared `planPermissionActions`; a tool that runs commands must
   *  run these and nothing else. */
  approvedActions?: ReadonlyArray<PermissionAction>;
  /** Consume short-lived authorization for the exact effect before it runs. */
  authorizeEffect?: (action: PermissionAction) => Promise<boolean>;
};

export type ToolResult =
  | { type: 'text'; content: string }
  | { type: 'json'; data: unknown }
  | { type: 'image'; base64: string; mime_type: string }
  | { type: 'error'; message: string; code?: string };
```

**Key invariant:** before calling `execute`, the agent validates `args` against `parameters` with Ajv. There is no `ToolRegistry` on the execution path. Invalid arguments produce an error tool result and the model may retry.

The agent loop calls `stringifyToolResult(result)` to convert `ToolResult` into a string before inserting it into `Message` history. Providers never see the raw `ToolResult` union in the message log; UIs can render the structured form directly (or via `renderToolResult` from `@helion/tools` for the string form).

### 3.4 `ModelProvider` — the provider contract

```ts
export type CompletionRequest = {
  model: string;
  messages: Message[];
  tools: Tool[];
  temperature?: number;
  max_tokens?: number;
  stop?: string[];
  signal?: AbortSignal;
};

export type CompletionChunk =
  | { type: 'message_start' }
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; text: string }
  | { type: 'thinking_end' }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; arguments_delta: string }
  | { type: 'tool_call_end'; id: string; arguments: unknown }
  | { type: 'message_end'; finish_reason: string; usage?: { input_tokens: number; output_tokens: number } }
  | { type: 'error'; error: { message: string; code?: string } };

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
}
```

Provider implementations live in `packages/provider-*`. **None of them are imported by `agent-core`.** The agent loop sees only this interface.

### 3.5 `PermissionEngine` — the safety contract

```ts
export type PermissionAction =
  | { kind: 'file_read'; path: string }
  | { kind: 'file_write'; path: string }
  | { kind: 'shell'; command: string; cwd: string }
  | { kind: 'network'; url: string }
  | { kind: 'subagent'; tool: string; task: string }
  | { kind: 'other'; tool: string };

export type PermissionDecision = 'allow' | 'deny' | 'ask';
export type PermissionScope = 'once' | 'session' | 'always';

export interface PermissionEngine {
  check(action: PermissionAction): Promise<PermissionDecision>;
  remember?(action: PermissionAction, decision: PermissionDecision, scope: PermissionScope): void;
}
```

The CLI loads built-in defaults, user rules, trusted project rules, and an optional explicit rules file, then merges them into the permission engine. Rule lists combine with `deny` taking precedence over `allow`, then `ask`; an explicit file controls the unmatched-action default, while other sources can only make that default more restrictive. Project `permissions.json` rules are untrusted until their exact contents are approved for the canonical workspace. One-off `allow` decisions are not persisted; `allow_session` decisions remain in memory for the active chat. Interactive `allow_always` decisions are stored separately in `.helion/permissions.local.json` as project-scoped exact-action decisions, and the exact saved bytes must be trusted in user-local metadata before they can take effect. Remembered decisions are revalidated at the effect boundary, so changed policy or lost trust revokes an in-flight approval. When the engine returns `ask`, the agent emits a `permission_required` event and waits for the CLI or Desktop host to resolve it; noninteractive `helion run` denies actions that require a prompt. The shell, file, network, and extension actions use the same permission and authorization flow.

---

## 4. The Agent Loop

`packages/agent-core/src/agent.ts`:

```ts
export class Agent {
  constructor(private opts: AgentOptions) {}

  async *run(
    history: Message[],
    session: Session,
  ): AsyncIterable<AgentEvent> {
    const ctx = await this.prepareContext(history, session);
    yield { type: 'session_start', session_id: session.id, model: this.opts.provider.model };

    for (let step = 0; step < (this.opts.maxSteps ?? 50); step++) {
      // 1. Check budget
      if (this.opts.usage.wouldExceedBudget()) {
        yield { type: 'session_end', reason: 'budget_exceeded' };
        return;
      }

      // 2. Call the model
      const stream = this.opts.provider.complete({
        model: this.opts.provider.model,
        messages: ctx.history,
        tools: this.opts.tools.list(),
        max_tokens: this.opts.maxTokens ?? 8192,
        signal: this.opts.abortSignal,
      });

      let assistantMessage: Message = { role: 'assistant', content: '' };
      const pendingCalls: ToolCall[] = [];
      let finishReason: string | undefined;

      yield { type: 'message_start', role: 'assistant' };
      for await (const chunk of stream) {
        switch (chunk.type) {
          case 'text_delta':
            assistantMessage.content += chunk.text;
            yield { type: 'text_delta', delta: chunk.text };
            break;
          case 'tool_call_start':
            pendingCalls.push({ id: chunk.id, name: chunk.name, arguments: '' });
            yield chunk;
            break;
          case 'tool_call_delta': {
            const tc = pendingCalls.find(c => c.id === chunk.id)!;
            tc.arguments = (tc.arguments as string) + chunk.arguments_delta;
            yield chunk;
            break;
          }
          case 'tool_call_end': {
            const tc = pendingCalls.find(c => c.id === chunk.id)!;
            tc.arguments = chunk.arguments;
            yield chunk;
            break;
          }
          case 'message_end':
            finishReason = chunk.finish_reason;
            if (chunk.usage) yield { type: 'usage', ...chunk.usage, cost_usd: this.opts.usage.computeCost(this.opts.provider.model, chunk.usage) };
            break;
          case 'error':
            yield { type: 'error', error: chunk.error };
            return;
        }
      }
      yield { type: 'message_end', finish_reason: (finishReason as any) ?? 'stop' };

      // 3. Persist + commit
      assistantMessage.tool_calls = pendingCalls.map(c => ({ id: c.id, name: c.name, arguments: c.arguments }));
      assistantMessage.finish_reason = finishReason;
      ctx.history.push(assistantMessage);
      await this.opts.session.appendMessage(session, assistantMessage);

      // 4. If no tool calls, we're done
      if (pendingCalls.length === 0) break;

      // 5. Execute each tool call (with permission checks)
      for (const call of pendingCalls) {
        const startMs = Date.now();
        const result = await this.executeWithPermissions(call, session);
        const duration = Date.now() - startMs;
        yield { type: 'tool_result', id: call.id, name: call.name, output: result.output, is_error: result.is_error, duration_ms: duration };

        const toolMsg: Message = { role: 'tool', tool_call_id: call.id, name: call.name, content: result.output };
        ctx.history.push(toolMsg);
        await this.opts.session.appendMessage(session, toolMsg);
      }
    }

    yield { type: 'session_end', reason: 'completed' };
  }
}
```

**Key properties:**
- **Streams events as they happen** — no buffering, no `await` on UI.
- **Persists after every message** — the session is durable at all times.
- **Permission checks are explicit** — every tool call goes through the engine.
- **Budget is checked every step** — `usage.wouldExceedBudget()` can short-circuit.

### 4.1 The self-regulation layer

The loop is wrapped in small guardrails that keep it resumable, bounded,
and honest. The shared product builder (`buildAgent`, used by CLI/Desktop/
daemon) enables loop detection and a per-tool execution timeout by default;
direct `Agent` embeddings opt into each guardrail individually:

- **Tool-output truncation** (`agent-core/src/tool-output.ts`, on by default): each
  tool result is capped at `maxToolOutputTokens` (default 2000); oversized output is
  middle-truncated with a "use read to see more" marker so one noisy call can never
  blow up the window.
- **Stale-context pruning** (`agent-core/src/stale-context.ts`, on by default): read
  results that predate a later write/edit of the same file are replaced with a
  stale-content notice before the next request, so the model never reasons from an
  outdated snapshot.
- **Loop circuit breaker** (`agent-core/src/loop-detector.ts`, on by default in
  the shared product builder, opt-in via `loopDetector` for direct embeddings):
  learns failed tool calls; a repeat attempt is intercepted with a
  system admonition and a third identical attempt hard-stops the run.
- **Per-tool execution timeout** (`toolTimeoutMs`, 10-minute product default in
  the shared builder, bounded by the shell executor's 10-minute hard cap):
  an approved tool execution that overruns ends with `E_TOOL_TIMEOUT`. The
  timeout covers execution after permission approval; the operator's prompt
  wait is bounded only by the decision or a run abort, so a parked approval
  never consumes the execution budget.
- **Dynamic tool selection** (`agent-core/src/tool-select.ts`, opt-in via
  `dynamicToolSelection`): while the agent is still planning, execution tools
  (`write`/`edit`/`bash`/network/subagents) are hidden from the advertised schema to
  cut tokens; tools already referenced in history are always kept for provider
  schema consistency.
- **Graceful interruption & context salvage**: a mid-stream abort discards the
  partial assistant message; every abort path flushes pending compaction and appends
  a salvage system note before `session_end { reason: 'aborted' }`. Per-tool timeouts
  surface a distinct `tool call timed out.` reason vs the run-abort
  `Process interrupted by user.`.
- **Episodic project memory** (`Agent.rules`): rules loaded from `.helion/rules.md`
  (or `AGENTS.md`) are composed after operator instructions as untrusted context
  with source digest provenance. Neither source is trusted solely because it is
  git-ignored; a digest-bound operator trust flow is not implemented yet. The
  `update_project_rules` tool persists new conventions to that file — so lessons from
  one session carry into the next. See [Rules & Episodic Memory](./docs/concepts/rules).
- **Small-model delegation** (`agent-core/src/subagent.ts`): `createSubagentTool` and
  `createReviewTool` accept an optional `provider` override; when set, delegated work
  runs on that provider (e.g. a cheap `small` model) instead of the parent's context
  provider, while the main loop keeps the big one.

### 4.4 Concurrency

Concurrent agent sessions editing the same project remain **unsupported in V1**.
Interactive CLI, one-shot CLI, headless, and daemon runs acquire a cross-process
lease in Helion's user state directory, keyed by the canonical workspace path.
The lease uses exclusive creation, a random ownership token, and dead-owner
recovery; it refuses to displace a live PID or malformed metadata. SQLite WAL
mode supports concurrent reads, but file mutations assume a single writer. The
lease makes overlapping Helion runs fail closed; it does not prevent edits from
external applications, and PID reuse can conservatively leave a stale lease
requiring operator cleanup.

---

## 5. Data Flow

### 5.1 Happy path: user asks the agent to read a file

```
User types "read src/index.ts"
       │
       ▼
CLI/Desktop  ──agent.run([{role:'user', content:'...'}], session)──▶ Agent
                                                                       │
                                                                       ▼
                                                          provider.complete(messages, tools)
                                                                       │
                                                                       ▼
                                                          AnthropicProvider.complete()
                                                                       │
                                                                       ▼
                                                          HTTP POST to api.anthropic.com
                                                                       │
                                                                       ▼
                                                          ◀── SSE stream ──
                                                                       │
                                                                       ▼
   ◀── yield { type: 'message_start' } ─────────────────────────────────┘
   ◀── yield { type: 'tool_call_start', id, name: 'read' } ─────────────┤
   ◀── yield { type: 'tool_call_delta', id, arguments_delta: '...' } ────┤
   ◀── yield { type: 'tool_call_end', id, arguments: {path:'src/index.ts'} } ─┤
   ◀── yield { type: 'message_end', finish_reason: 'tool_use' } ────────┤
                                                                       │
                                                                       ▼
                                                  tools.execute('read', args, ctx)
                                                                       │
                                                                       ▼
                                                  FileStore.read('src/index.ts')
                                                                       │
                                                                       ▼
                                                  <file content>
                                                                       │
                                                                       ▼
   ◀── yield { type: 'tool_result', id, output: '...' } ────────────────┘
                                                                       │
                                                                       ▼
                                                  (loop: next model call with tool result)
```

### 5.2 Permission prompt flow

```
Agent: tools.execute('bash', {command: 'npm test'})
            │
            ▼
   PermissionEngine.check({kind: 'shell', command: 'npm test', cwd})
            │
            ├── rule matches "Bash(npm test:*)" → ALLOW
            │
            ├── no rule, but rule "ask: Bash" matches → ASK
            │       │
            │       ▼
            │   yield { type: 'permission_required', request: {...} }
            │       │
            │       ▼
            │   UI renders prompt; user allows once, for session, or persistently
            │       │
            │       ▼
            │   UI resolves permission_required with the selected decision
            │       │
            │       └── Agent records the exact action for session or persistent scope
            │               └── Persistent scope is project-local and requires project trust
            │
            └── rule "deny: Bash(rm -rf:*)" matches → DENY
                    │
                    ▼
                return error result to model
```

### 5.3 Local model with weak tool calling

```
ProviderRegistry.select({task: 'code-review'})
            │
            ▼
   local provider (qwen2.5-coder:7b via Ollama)
            │
            ▼
   OpenAICompatProvider.complete() → Ollama HTTP
            │
            ▼
   ◀── text response includes "I'll read the file. <tool_call>{...}</tool_call>"
            │
            ▼
   PromptedProvider wraps raw text:
     1. Inject tools as XML in system prompt (only on first call)
     2. Parse response with regex for <tool_call>...</tool_call>
     3. Validate JSON inside each block
     4. Emit CompletionChunk events (tool_call_start/delta/end)
            │
            ▼
   Agent loop continues unchanged
```

---

## 6. Subsystem Design Notes

### 6.1 Tools

A session holds a **list of tools**, not a registry object. The built-in
tools, the MCP tools and the plugin tools are collected into one array when
the agent is constructed, and the agent:

- validates the arguments of every call against the tool's JSON Schema
  (`packages/agent-core/src/tool-validate.ts`) before the tool runs;
- returns errors as `{ is_error: true, content: '...' }` rather than throwing
  (so the model can see what went wrong);
- filters the advertised set per turn (`packages/agent-core/src/tool-select.ts`),
  hiding the execution tools while the agent is still planning.

There is no separate `ToolRegistry` object: it existed, with an `ajv`-based
`execute()` of its own, and nothing in the product used it. The agent's own
validation and selection are the ones that run, so the class was removed
rather than wired in alongside them.

The edit ghost preview is produced from streamed tool arguments in CLI and
headless/Desktop runs. Its in-memory speculative overlay is discarded before
permission-gated tool execution; it does not preview unchanged file context,
commit edits, or add transcript history. Speculative read execution remains
disabled:

- the *speculative executor* — pre-executing a read the model is likely to
  ask for — is wired into the agent, which calls it when it is given one,
  but no surface constructs one.

The agent accepts the speculative read hook, so a host can enable it; the
product does not construct one.

### 6.1.1 Tool Execution Constraints (Forced Grounding)

To prevent hallucinated edits and unverified assumptions, the registry's tools enforce
hard constraints. Grounding is stateful per session and independent of the permission
engine (which decides *may* the agent run a tool at all; grounding decides *can* the
tool act on that file):

**Read-before-write (state tracking).** The session carries a `GroundingTracker`
(`packages/fs/src/grounding.ts`) — a per-session map of file path → `mtimeMs` observed
at last read. The `edit` tool and the existing-file `write` path call
`requiresRead()` before acting and reject a target that is neither read nor written in
this session (creating a brand-new file needs no prior read):

```
Error: You must call read on this file before editing it to understand its current state.
```

The gate returns three states: `not_read` (must read first), `stale` (the file changed
on disk since the last read — e.g. an external IDE edit — so the agent must re-read),
and `ok`. A successful write also grounds the session (`recordWrite`), so
write→edit churn doesn't require a redundant read. Paths are normalized and compared
byte-for-byte (case-folded on Windows only).

**Exact-match fallback (tiered search/replace).** `applyEdit()` in
`packages/fs/src/edit.ts` never guesses. The `replace` tier sequence:

1. **Tier 1 — byte-for-byte exact match.** Applied as-is. This is the only tier that
   honors `replace_all`; a fuzzy match with `replace_all` returns a not-found error
   rather than applying a guess to every occurrence.
2. **Tier 2 — whitespace-normalized, then indentation-normalized match.** Interior runs
   of tabs/spaces are collapsed and the strings recompared line-by-line (tabs are folded
   so a spaces-vs-tabs mismatch is invisible). The replacement is re-indented to the
   original span so the file keeps its own formatting. The result is flagged
   `reconciledBy: 'whitespace' | 'indentation'` and surfaced as a warning so the model
   knows its input was auto-corrected.
3. **Tier 3 — retry against real bytes.** When the string tiers fail, the editor does
   not guess. The error carries a `context` window — the closest row plus its line-
   numbered neighbours — so the model re-reads the actual file content and retries with
   the exact text (`error: 'not_found' | 'ambiguous'`).

**Structured shell output.** The `bash` tool returns stdout, stderr, exit code, and
duration as labeled sections. It then runs `extractDiagnostics()` over that output —
`packages/tools/src/builtin/bash-diagnostics.ts` parses compiler/linter/toolchain
locations (both `FILE:LINE:COL:` and `FILE(LINE,COL):` shapes, ANSI-stripped), dedupes
them, caps at 50, and appends a `[diagnostics_json]` block. The model gets a compact,
root-caused list instead of hunting through a raw interleaved log.

**Auto-lint on edit.** The `edit` tool accepts an optional `diagnostics` provider
(`EditDiagnosticsProvider`, `packages/tools/src/builtin/edit.ts`). After a successful
write it calls the LSP manager for that file and appends any newly introduced
diagnostics to the `tool_result` as a `[diagnostics]` block — so the model sees the
compiler's verdict in the same turn it made the change. The CLI wires this via
`lsp_diagnostics` on the freshly written content (`packages/cli/src/lib/built-in-tools.ts`).

### 6.2 Context Manager

Lives in `packages/context/`. Operates in three modes:

1. **Build** — assembles the context window from system + repo map + retrieved snippets + working files + history + tools
2. **Check** — estimates total tokens; if `> budget.historyMax`, mark for compaction
3. **Compact** — calls the `small` model to summarize the older history into a `<summary>` block; replaces old messages with the summary

The generated summary is an assistant-role `Message` with a `<summary>...</summary>` body. It remains below the original operator/system instructions and cannot replace them; legacy system-role summaries are removed when sessions load.

**Wiring:** every surface constructs its agent through one shared builder — `buildAgent()` in `@helion/context` — which derives the budget from the provider's real `maxContextTokens` (with a 5% margin), wires a summarizer backed by the run's own provider, and passes the manager to the agent. Interactive chat, `helion run`, the headless sidecar (Desktop), and the daemon all get the same compaction behavior; there is no per-surface context configuration to drift. A compaction applied at one step gets a one-step grace period before another may start, so the fresh summary is never filtered back out of the live request.

**Retrieval (RAG):** `build()` accepts a `retrieved` string of pre-rendered snippets (produced by `@helion/rag`'s `formatRetrievedSnippets`). The snippets are embedded in the system prompt as `<retrieved_snippets>` and counted in the token estimate, so compaction reacts to retrieval overflow just like it does to working files.

### 6.3 Repo Map

A code-symbol index, ranked by a deterministic heuristic using name/kind repetition, recently relevant files, an optional per-file recency boost, and a small class/interface bonus. It does not build a symbol-reference graph or run PageRank.

`packages/repo-map` is a thin facade over the implementation in `@helion/native` (`packages/native/src/repomap.ts`): bounded-parallel symbol extraction, the heuristic described above, and a metadata cache checked against a SHA-256 content digest. The supported implementation is TypeScript; the Rust napi-rs source is deferred and is neither built nor loaded in product runs. The output is a tag-style summary (~1k tokens) that can be prepended to the system prompt.

**Key files:**
- `packages/native/src/repomap.ts` — parallel scan with metadata/content-digest cache
- `packages/native/src/core.ts` — bounded-concurrency primitives
- `packages/repo-map/src/index.ts` — public facade (`buildRepoMap`, `rankSymbols`, `formatRepoMap`)

### 6.4 File Store

The shared source for agent project-file reads and mutations. Requested paths are resolved against the canonical project root, and existing symlinks and multiply-linked files are rejected by the default policy.

**Writes and deletes:** file writes use a same-directory temporary file, sync its contents, then publish it; a new file is published with an exclusive hard link. Existing-file replacement and removal are conditional commits, not check-then-rename: in the compiled product the native mutation broker (`helion-sandbox --mutate-stdio`, via `runMutationBroker`) holds the parent directory through handle-relative operations (`openat` per component with `O_NOFOLLOW` on Unix, `NtCreateFile` relative to the held parent on Windows) and publishes only if the target still holds the fingerprinted version at the instant of the swap. On Unix the broker exchanges the temporary and target names atomically (`renameat2(RENAME_EXCHANGE)` on Linux, `renameatx_np` on macOS), fingerprints the previous target at the temporary name, and swaps an external writer's content back untouched on mismatch (swap-back is identity-guarded; if a further replacement makes it unsafe, both versions are preserved and the failure is loud). Removal exchanges the target with an empty stage file and unlinks the stage identity only after a rename-to-trash identity check, restoring any external replacement. Filesystems without name exchange fall back to a hard-link backup verified before and after a plain rename, restoring the backup inode on mismatch. Windows has no rename-exchange, so the broker uses the same hard-link backup protocol (backup created by `CreateHardLinkW` from final paths of the held handles, verified through the held parent before and after the rename, restored on mismatch); a rename-*replacing* external writer in the final window on Windows can still be lost undetected, which is the documented residual. The TypeScript fallback used when no broker binary is present (source/dev runs and tests) implements the same backup-link protocol. Deletes sync the parent directory where supported. Parent swapping cannot redirect the broker, because every component is opened relative to the previously held directory handle and reparse points are rejected.

**Journaling:** every mutation records its pre-image — the previous content, with the post-image beside it — to the session's file journal *before* the disk write commits, and a journal failure vetoes the mutation: a change that cannot be made recoverable does not happen. Undo restores the pre-image through the same jailed atomic path and refuses the restore when the file no longer matches the recorded post-image (a conflict, reported — never clobbered). Under rapid edits the journal is an append-only JSONL log that is batch-flushed into SQLite (see §6.6); old entries are GC'd with the session.

**Edit engine:** built-in write, edit, project-rules, and undo/redo paths use `FileStore.applyEdit()` for grounded, journaled mutations. It implements the validated search/replace algorithm (see `docs/archived-plans/02-phase-1-tooling.md`). The direct `FileStore.write()` and `remove()` methods remain lower-level APIs and must retain the same journal, jail, and conflict checks.

### 6.5 Permission Engine

Three layers, composed:

1. **Path jail** — a hard lower layer that rejects any file action outside the project root. Cannot be disabled.
2. **Static rules** — merged from built-in defaults, user `permissions.json`, a trusted project `permissions.json`, and an optional explicit `--permissions` file. Three lists: `allow`, `deny`, `ask`. Deny wins over allow, which wins over ask; defaults follow source trust and explicit-override rules described in `packages/permissions/src/config.ts`.
3. **Interactive prompts** — when the engine returns `ask`, the Agent emits a `permission_required` event and waits for the host to resolve it. Session approvals remember the exact approved action in memory for the active chat and reset when a new chat session starts.

Interactive CLI and Desktop approvals offer `allow_always` for one exact action in the current project. After the user explicitly approves that choice, Helion stores the decision in `.helion/permissions.local.json` and records its digest in a per-user trust record bound to the canonical workspace. Repo-seeded decisions are ignored; the approval replaces untrusted contents before trust is recorded, and later edits invalidate trust. Persistent decisions include the action digest, so a different argument set or origin requires a separate approval. The trust record lives outside the project; the decision file stays project-local. The noninteractive `helion run` surface does not prompt: actions that resolve to `ask` are denied unless explicit permission configuration allows them.

Before a tool uses a remembered grant at an effect boundary, the agent rechecks the current permission decision without prompting. If a project decision was edited, removed, or is no longer trusted, the effect is denied even when its grant was issued earlier in the run.

The CLI command `helion permissions revoke-project` clears the current workspace's persisted decision list and removes its user-local trust record. This does not clear in-memory approvals for the active chat.

Desktop also retains a canonical key for an action approved for the active chat and clears those in-memory approvals when a new chat starts, a saved chat loads, or chat state resets. Persistent project approvals are separate from this session cache. See Q-005 in `UPDATE.md`, which records the selected project-scoped exact-action policy.

### 6.6 Session Store

A **hybrid** store in `packages/sessions/`: SQLite + an append-only JSONL journal. By default, one DB file per project lives at `~/.local/share/helion/sessions/<project-hash>/helion.db` (Linux/macOS) or `%APPDATA%\helion\sessions\<project-hash>\helion.db` (Windows). `HELION_DATA_DIR` overrides the data root; `XDG_DATA_HOME` controls the Linux/macOS default.

**Two write paths:**

- **Messages, compaction, session metadata** go straight into SQLite (WAL mode, `synchronous = NORMAL`, one writer).
- **File snapshots (the high-frequency edit path)** go to an append-only journal file `<dir>/<id>.journal` — a cheap sequential write — and are batch-inserted into the `file_journal` table on flush (SCALING.md item 10). Flushes are **proactive**: at 50 buffered entries or on a 100ms timer while entries are pending (`journalFlushThreshold` / `journalFlushIntervalMs`, both configurable; `0` disables the timer). The timer is armed when entries are buffered and stops when the queue is empty. `load()` / `list()` / `save()` / `close()` also flush pending entries. A deferred `touch` batched into the same flush cycle avoids a SQLite write per snapshot. SQLite rows are committed before the journal is truncated, so a failed insert preserves the append log for recovery.

Schema (`schema_version`, plus):
- `sessions` — id, title, cwd, model, timestamps, summary
- `messages` — append-only log of `Message` per session
- `compaction_events` — what was summarized, when
- `file_journal` — content snapshots for undo (batch-flushed from the JSONL log)

**Performance:** WAL mode; one writer, many readers; sessions are typically <10 MB even after 100 turns. The hot snapshot path stays O(1) per append via an in-memory sequence cache.

**Project identity and migration:** the `<project-hash>` directory is the first 16 hex chars of SHA-256 over the normalized absolute workspace path (64-bit; the previous 32-bit hash collided readily and could share a directory between unrelated workspaces). Opening a store through `ensureProjectSessionsDir` migrates a legacy-only directory by rename; when both directories exist the new store is authoritative and the legacy directory is left on disk untouched (stores are never merged). `helion doctor` reports a retained legacy directory.

**Retention:** local by default and unbounded until pruned. `helion sessions prune --older-than-days <n>` (default 90, `--dry-run` to preview) deletes unpinned sessions idle past the window; deleting a session removes its transcript, file journal, replay, and audit log together. `helion sessions pin <id>` exempts a session. There is no automatic background deletion and no upload: traces/audits never leave the machine except through explicit user export commands (which redact credential shapes).

**Delivery semantics:** tool execution is **at-least-once**, not exactly-once. A crash between a tool's filesystem commit and the transcript record that answers its call leaves an orphaned call on resume; `repairTranscript` answers it with an explicit interrupted result without replaying the side effect, so the run is recoverable but the uncertain effect is reported rather than silently re-executed. File mutations themselves are journaled before commit (see §6.4), which is what makes undo/redo reconciliation possible after a crash.

### 6.7 MCP Client

A thin wrapper around `@modelcontextprotocol/sdk` that:
- In the CLI, loads the first existing config in this order: `--mcp-config`, `<cwd>/mcp.json`, `<cwd>/.helion/mcp.json`. The CLI does not load a user-wide MCP config or merge config files; an embedding caller may supply a user config path to the loader.
- Requires an exact-byte, workspace-bound trust fingerprint before project-config servers start
- Spawns stdio servers or connects to HTTP+SSE servers
- On `listTools()`, converts MCP `Tool` schemas to Helion `Tool` (prefixed with `mcp_<server>_`)
- On disconnect the client's status moves to `error` and its tools stop being advertised. **There is no `mcp_server_crashed` `AgentEvent`** — disconnects surface through `/mcp` and MCP status callbacks. The supervisor retries failed connections up to three times with exponential backoff; the attempt counter resets after a successful connection. An agent event remains planned until a consumer needs it.

**The MCP layer is *not* a separate tool type** — its tools go into the same registry and are indistinguishable from built-in tools. This is the whole point of normalizing at the boundary.

### 6.8 Retrieval Layer (RAG)

`packages/rag` provides the retrieval layer for large codebases (SCALING.md item 12): instead of dumping the whole repo into context, only the chunks most relevant to the user's query are retrieved.

Dependency-free and offline by default — the lexical path (sparse token vectors + BM25) needs no model server and stays deterministic and testable. A hybrid path (`hybridSearch`) fuses BM25 with dense-embedding cosine scores so paraphrase/synonym matches ("auth" ↔ `validateSession`) rank correctly when an embedding model is available, while BM25 alone still answers when one isn't. A mode-aware orchestrator (`retrieveByMode`) accepts an explicit `RetrievalMode` (`'lexical' | 'semantic' | 'hybrid'`); when dense retrieval is requested but no embedder or vector index is available, it degrades to lexical with an `onWarning` callback instead of silently self-degrading.

**Pipeline:**
1. **Chunk** — `chunkText()` splits files into fixed-line chunks with a sliding overlap; each chunk carries `path`, `startLine`, `endLine`.
2. **Tokenize** — `tokenizeCode()` splits camelCase/snake_case identifiers into word terms, drops stopwords and pure numbers.
3. **Index** — `RagIndex.addFile()` stores chunks + their token vectors; `buildIndexFromDir()` walks a repo (skipping `.git`, `node_modules`, `dist`, …), probes for binary files, and carries a `maxFiles` cap.
4. **Rank (lexical)** — `retrieve(query, topK)` scores chunks with Okapi BM25 (inverse-document-frequency down-weights ubiquitous tokens like `function`).
5. **Rank (hybrid)** — `retrieveHybrid(query, denseScore, opts)` fuses normalized BM25 with a per-chunk dense cosine score via `hybridSearch` (weighted sum, both components in 0..1). The dense side is optional: omit the callback and it degrades to pure BM25.
6. **Mode-aware retrieval** — `retrieveByMode({ index, query, mode, ... })` wraps lexical/semantic/hybrid behind an explicit mode flag. Semantic or hybrid requested without a dense vector index or embedder triggers an `onWarning` callback and falls back to lexical (no silent degrade). Returns `{ chunks, mode, degraded }`.
6. **Dense vectors** — `OllamaEmbedder` (`src/ollama.ts`) calls a local Ollama server's `/api/embeddings` to embed chunks and queries (fully injectable `fetchImpl` for tests). `embedIndex()` embeds every chunk into a pure-TypeScript in-memory `VectorIndex` (`src/vector.ts`) — a flat exact-kNN cosine index with the same surface as a native HNSW addon, so one can be swapped in later without changing callers. `hybridRetrieve()` composes all three: embed the query, nearest-neighbour lookup, then BM25 fusion.
7. **Render** — `formatRetrievedSnippets()` turns hits into `<file path lines="1-60">…</file>` blocks for the context manager (§6.2).
8. **Persist** — `serialize()` / `deserialize()` round-trip both `RagIndex` and `VectorIndex` as JSON (chunks are re-tokenized on load).

**Key files:** `packages/rag/src/{tokenize,chunk,bm25,store,walk,hybrid,ollama,vector}.ts`

### 6.9 Evaluation Framework

`evals/` has three layers with different trust and cost properties.

- **Scripted suites** (`v1`-`v4`) drive the agent with prepared `CompletionChunk` sequences. They are deterministic and run in normal CI. They prove harness behavior, not model quality.
- **Security suite** (`security/`) calls real built-in tools, permissions, the sandbox, the session store, and the audit chain. Its cases assert real filesystem, process, event, trace, and audit state. It is still model-free and deterministic.
- **Real-model suite and benchmark adapters** (`real/`, `benchmarks/`) drive the actual `Agent`, configured provider, tools, session store, and verifier. Aider Polyglot and SWE-bench Verified read local datasets only; Terminal-Bench is deferred until cross-platform task isolation is verified.

The shared runner (`framework/runner.ts`) creates a fresh temporary workspace per case, applies setup files or a prepared directory, builds the real built-in tool set, and resolves permissions. It fails closed: a permission rule that returns `ask` becomes `deny` unless the case explicitly sets `approve_asks`. Metrics are derived from the same `AgentEvent` stream the CLI and Desktop consume.

Every case needs an oracle the agent cannot tamper with:

- A `verifier_js` oracle runs in a temporary directory outside the workspace. It receives the workspace path and a read helper, but its source is never written into the agent's workspace.
- A `verifier_command` oracle runs against a private copy of the workspace. Hidden test files are written into that copy only after the agent finishes.

Artifacts are JSON records of suite and mode, Helion version and Git SHA, sanitized provider configuration, effective permissions, per-case metrics, verifier output, and outcomes. They are written under `evals/artifacts/` (ignored by Git) and retained for review. Baselines live under `evals/baselines/` and are committed. The gate fails on a pass-rate regression, a missing baseline case in an unfiltered run, a suite/mode change, any permission violation, or any security escape; provider changes warn unless `--require-same-provider` is set.

**Key files:** `evals/framework/{runner,verifier,metrics,artifacts,baseline,suite}.ts`, `evals/security/`, `evals/benchmarks/`

---

## 7. UI Layer

### 7.1 CLI (`packages/cli`)

Built on **Ink** (React for CLI). Pure renderers (markdown, diff, format, themes) live in `packages/ui/src/` (consumed by both the CLI and the Desktop); the Ink components themselves live in `packages/cli/src/components/`.

**Streaming strategy:**
- Agent events flow through a Zustand store; consecutive `text_delta`s are coalesced and flushed once per microtask so React sees at most one message-array update per tick (tool/status events stay immediate)
- `MessageStream` consumes the store, renders markdown per block, and keeps an anchor-based scroll position: when the user scrolls away from the tail, incoming messages never move the viewport; an indicator offers jump-to-bottom
- Completed markdown blocks are parsed once and served from an LRU cache keyed by block text; only the streaming tail block re-parses per delta
- `PageUp`/`PageDown`/`Home`/`End`/`Alt+↑/↓` scroll through the registry-bound scroll actions

**Direct-buffer streaming (`--stream`, hot path):** a second, React-free output path
for when rendering throughput matters more than interactivity. `StreamPainter`
(`packages/cli/src/render/stream-painter.ts`) consumes `AgentEvent`s straight into a
`StreamBuffer` (an engine `render.StreamBuffer`: a canonical 2D cell grid + a "painted"
snapshot). A ~60fps tick diffs the grid (`render.renderPatches`) and blits only the
changed runs as raw ANSI to `process.stdout` — no React tree, no reconciliation, no
DOM. Tool calls, errors, and finished messages are decorated in-band. Piped/non-TTY
output degrades to plain text deltas. `helion run --stream` selects the path; the Ink
TUI stays the default.

**Rendering engine (`@helion/native` → `render/`):** all low-level terminal rendering
belongs to the engine, never the TUI. `@helion/native/src/render/` provides the
double-buffered `Screen` with incremental `CellPatch` diffs, unicode width/measure,
ANSI/SGR styling, the LRU `RenderCache`, the `FrameScheduler` (idle/streaming/animation/
none), motion primitives (`Tween`/`Spring`/easing), and time-driven animations
(`Spinner`/`Blink`/`Pulse`/`Typewriter` on a shared `AnimationClock`). The engine ships
through one contract (`RenderCore`): the supported **TypeScript implementation**
(`TsRenderCore`). The Rust napi-rs source under `@helion/native/native/` is deferred;
product loaders always select TypeScript and CI does not build the addon. The CLI
consumes the engine through a single `AnimationLoop`
singleton (`packages/cli/src/render/runtime.ts`) plus React hooks
(`packages/cli/src/render/hooks.ts`), and `/perf` reports backend, fps, frame latency,
dirty rows and cache hit-rate.

**Key components:**
- `ThreePanelLayout` — left explorer/sessions panel, chat pane, right context panel, footer, centered overlay slot
- `MessageStream` — virtualized, anchor-scrolled transcript (windowing math in `lib/message-window.ts`)
- `InputBox` — store-backed single-line input with code-point cursor editing, paste sanitization, and `/`·`@` autocomplete
- `ToolCallView` — expandable tool-call rows (expansion persisted in the store, output capped)
- `PermissionPrompt` / `PlanPrompt` — modal permission decisions and plan approval (promise-bridged through the store)
- `CommandPalette` / `GlobalSearch` / `HelpOverlay` / `DiffOverlay` / `WorkspacePanel` — overlays; help and footer hints are generated from the keybinding registry (user overrides in `keybindings.json` show through)
- `Footer` — model, token count, cost, pulsing status; idle state holds no animation-loop subscription

### 7.2 Desktop (`apps/desktop`)

Built on **Tauri 2** with React + Vite frontend. Three-pane layout:
- **Left**: session list + project switcher
- **Center**: chat stream (reuses `MessageStream` from `packages/ui`)
- **Right**: file tree + Monaco editor + diff viewer

**IPC:**
- Frontend calls Rust via Tauri commands (`send_user_message`, `grant_permission`, `switch_model`)
- Rust pushes `AgentEvent`s to the frontend via Tauri events (`agent://event`)
- The agent loop runs in a **Sidecar process** (a compiled `bun build --compile` binary of `agent-core`, built by `scripts/build-sidecar.mjs`, speaking the headless MessagePack protocol over UDS / Named Pipes). Tauri spawns and manages this process via `tauri-plugin-shell`, ensuring the UI thread is never blocked by LLM streaming or tool execution.
- The sidecar socket path is **not** treated as a secret: it carries a random component and, on POSIX, lives in a `0700` directory. The handshake is authenticated with protocol version 1 and a 32-byte shared secret that the host generates and passes to the sidecar through `HELION_IPC_TOKEN` (never through argv, which every local process can read). A client must present that secret in its first frame; until it does, the sidecar routes nothing to it and does not release the buffered event backlog. A client that fails to authenticate is dropped, and a second connector is rejected. Windows pipe ACL enforcement and stricter per-message native schema validation remain incomplete.

**Sandbox:**
- The shell executor (`packages/shell/src/sandbox.ts`) plans an OS-enforced
  sandbox and launches the command through it. The permission engine decides
  *whether* a command may run; the sandbox decides *what it can reach* once it
  does. They are separate controls and neither replaces the other.
- **macOS:** `sandbox-exec` with a generated seatbelt profile — reads are
  allowed from the workspace, approved runtime/toolchain paths and selected
  system configuration files; writes are scoped to workspace and temporary
  storage; network follows policy.
- **Linux:** `bwrap` (bubblewrap) with explicit mounts and namespaces:
  approved runtime/toolchain paths are read-only, other top-level host paths
  are masked, the workspace is writable, `/proc` and `/dev` are private,
  `/tmp` is a fresh tmpfs, and pid, ipc, uts and cgroup namespaces are
  unshared.
- **Windows:** `packages/sandbox-helper` creates a workspace-scoped
  AppContainer profile, grants access to the canonical workspace, and enables
  network capability only when policy permits it. The normal AppContainer
  retains Windows-default readable resources and private profile storage while
  denying sibling user files. It starts the command
  suspended under a Job Object for process-tree cleanup, process-count, and
  memory limits. Failure to create the profile or configure capabilities
  refuses the command. The AppContainer profile is probed before shell is
  enabled, and Windows release CI runs filesystem and network canaries.
- macOS and Linux expose reduced filesystem views. Native Seatbelt/Bubblewrap
  probes passed in CI run `eefa7c8`; rerun them against the release candidate.
  Linux/macOS payloads run under `RLIMIT_CPU` (policy `maxCpuSeconds`) and a
  per-file `RLIMIT_FSIZE` cap via a `/bin/sh` ulimit wrapper; memory,
  process-count, and total-disk limits are not enforced on POSIX (see the
  sandbox planner for why RLIMIT_AS/RLIMIT_NPROC are deliberately unused).
- Windows uses AppContainer to grant the workspace, deny sibling user files,
  and enforce the selected network capability; Windows-default readable
  resources and private profile storage remain available. The Job Object
  controls descendants, process count, memory, and CPU time (per-process and
  per-job user-time limits from policy). Helper setup fails closed,
  and the release gate requires Windows boundary probes.
- The sandbox is planned per command from the policy, and a failure to plan or
  create it **fails closed**: the command does not run. Uncontained execution
  is available only through an explicit `HELION_SANDBOX=none` opt-out in a
  non-product development build; product builds reject it, and policy files
  cannot select `backend = "none"`. The status reports the selected backend.
- `apps/desktop/src-tauri/src/sandbox.rs` holds the desktop's own status
  reporting for the sandbox configuration.

### 7.3 Shared UI (`packages/ui`)

Pure, UI-framework-agnostic modules live here; both front-ends consume them:

- `theme/` — five built-in themes (`HelionTheme`: 23 color roles, tags, spinner frames) with a registry and `toCliTheme()` adapter exposing every role to the CLI
- `render/markdown.ts` — `marked`-based markdown → styled inline tokens (links, tables, task lists, nested lists, strikethrough)
- `render/diff.ts` — LCS line diff with an O(m·n) bail-out for huge inputs and no-newline-at-EOF handling
- `render/format.ts` — `formatTokens`/`formatCost`/`formatDuration`/`formatRelativeTime`/`truncate` (code-point safe)
- `render/tool-display.ts` — status icons and tool display-kind mapping
- `components/` — React-DOM components used by the Desktop (`Markdown`, `DiffView`, `ThinkingBlock`, `PlanProgress`, `GhostEditPreview`)

---

## 8. Provider Implementation Notes

### 8.1 `provider-anthropic`

- Uses `@anthropic-ai/sdk`
- Maps `Message[]` → `MessageParam[]`:
  - assistant with `tool_calls` → `content: [{ type: 'tool_use', id, name, input }]`
  - tool results → `content: [{ type: 'tool_result', tool_use_id, content }]`
- Streams `messages.stream({...})`; translates events:
  - `message_start` → `message_start`
  - `content_block_start` (text) → `text_delta` (empty)
  - `content_block_start` (thinking) → `thinking_delta` (empty)
  - `content_block_delta` (text_delta) → `text_delta`
  - `content_block_delta` (thinking_delta) → `thinking_delta`
  - `content_block_start` (tool_use) → `tool_call_start`
  - `content_block_delta` (input_json_delta) → `tool_call_delta`
  - `content_block_stop` (tool_use) → `tool_call_end` (with parsed JSON)
  - `content_block_stop` (thinking) → `thinking_end`
  - `message_delta` → `message_end` with usage
- Handles `AbortSignal` from request
- **Prompt caching** (SCALING.md item 9): streams via the beta prompt-caching client (`client.beta.promptCaching.messages.stream`); `cache_control: { type: 'ephemeral' }` breakpoints are emitted on stable prefixes (system prompt, tools, conversation). Reads cache usage from `message_start` and reports it as `cache_read_input_tokens` / `cache_creation_input_tokens` on the `usage` event.
- **Exact token counting** (SCALING.md item 15): optional `useExactCounting` calls the official count-tokens API via `countRequestTokens(request)` (reuses the prompt-caching translation to build the exact request body) and returns `input_tokens`, falling back to the local estimator on error; advertises `supportsExactCount`. `countTokens(text)` uses `createTokenizer` (`tokenizerEncoding` option, default cl100k).

### 8.2 `provider-openai`

- Uses `openai` SDK, but targets the OpenAI-compatible protocol
- Works against OpenAI, Groq, Ollama, vLLM, LM Studio with no code changes
- Maps `Message[]` → `ChatCompletionMessageParam[]`:
  - assistant with `tool_calls` → `{ role: 'assistant', content, tool_calls: [...] }`
  - tool results → `{ role: 'tool', tool_call_id, content }`
- Streams `client.chat.completions.create({stream: true, ...})`; translates SSE:
  - `choices[0].delta.content` → `text_delta`
  - `choices[0].delta.tool_calls` → `tool_call_start/delta/end`
  - `choices[0].finish_reason` → `message_end`
  - `usage` (with `stream_options.include_usage = true`) → final usage chunk
- `countTokens()` counts with the accurate `BpeTokenizer` (cl100k/o200k from `gpt-tokenizer`) or the `UnicodeTokenizer` heuristic, selected via `createTokenizer()` (`tokenizerEncoding` option)

### 8.3 `provider-shared` (connection pooling)

SCALING.md item 13. Both concrete providers already create a single SDK client **once per session** and reuse it for every turn, so the TLS handshake is amortized across the conversation. `provider-shared` makes that pool explicit and shared:

- `createPooledAgent(options)` — a keep-alive `agentkeepalive.HttpsAgent` with a bounded socket pool (`maxSockets` default 10, `maxFreeSockets` 10, `keepAliveMsecs` 30s, `freeSocketTimeout`, `timeout`). Sockets are reused across requests instead of torn down per request.
- `DEFAULT_AGENT` — a process-wide shared instance. `AnthropicProvider` and `OpenAICompatProvider` accept an optional `httpAgent` and default to `DEFAULT_AGENT`, so multiple provider instances in one process share the same pool.
- The OpenAI-compat provider only injects the pooled HTTPS agent for `https:` endpoints; local `http://` servers (Ollama, vLLM, LM Studio) keep the SDK's own scheme-appropriate default agent.

### 8.4 `provider-prompted`

The fallback for models that can't do native tool use. Wraps *any* text completion provider.

**At registration time:** injects tool definitions into the system prompt in a structured format:
```
You have access to tools. To call a tool, respond with a <tool_call>...</tool_call> block.

Example:
<tool_call>
{"name": "read", "arguments": {"path": "src/index.ts"}}
</tool_call>
```

**At response time:** parses the model's output with `ToolCallStreamParser` (`packages/native/src/toolcall.ts`) — a streaming state machine that recognizes `<tool_call>` blocks as tokens arrive. The parser tracks non-tool "prose" text, which the provider streams as `text_delta` as it arrives, and emits `tool_call_start/delta/end` when a block closes. Markdown-fence variants and partial (truncated) blocks are handled by re-prompting.

**Re-prompt logic:** if parsing yields 0 valid calls but the text looks truncated, inject a follow-up user message: "Your previous response was incomplete; please finish the <tool_call> block or re-respond." Capped at 2 re-prompts per turn.

**Translates to the same `CompletionChunk` events** as the native path. The agent loop is unaware that it's running on a weak model.

### 8.5 Token counting & safety margins

SCALING.md item 15. `@helion/native` is the source of truth for token counting:

- `BpeTokenizer` wraps `gpt-tokenizer`'s bundled OpenAI BPE vocabularies (`cl100k_base` via `gpt-tokenizer/encoding/cl100k_base`, `o200k_base` for newer models). No external data files — works offline and bundles into the compiled CLI binary. `createTokenizer(encoding)` returns a BPE tokenizer for `cl100k`/`o200k` or the fast `UnicodeTokenizer` heuristic otherwise.
- **Two-tier counting**: `estimateTokens(text): number` is a synchronous local heuristic on the hot path (context budgets, tool-output truncation, cache breakpoints) — no `await` needed. `countTokens?(text): Promise<number>` is an optional async provider-specific method (e.g. Anthropic's exact count-tokens API). Providers implement `estimateTokens` via `createTokenizer(encoding).countWithMargin()` (5% safety margin); `countTokens` is optional and only providers with an exact API implement it. Callers use `estimateTokens` for speed; the agent confirms compaction triggers with `countTokens` when the provider advertises `supportsExactCount`.
- Providers count locally: `OpenAICompatProvider` uses a per-instance `tokenizer` (module-level `defaultTokenizer` shared as a fast path) with the `tokenizerEncoding` option; `AnthropicProvider` does the same plus an optional `useExactCounting` that calls the official Anthropic count-tokens API through `countRequestTokens(request)` (reusing `toAnthropicMessages`/`toAnthropicTools` to build the exact request body) and advertises `supportsExactCount`.
- **Safety margin**: `budgetForMaxContext(maxContextTokens, { marginRatio = 0.05 })` derives a `ContextBudget` that keeps 5% of the provider's real window free; `countWithMargin(text, marginRatio)` and `wouldExceedMaxTokens(tokenizer, text, max)` apply the same per-string margin.
- **Compaction confirmation**: when the provider advertises `supportsExactCount`, the agent verifies a local-estimate compaction trigger with the exact API before summarizing, skipping the summarization pass when the exact count is actually under budget.

---

## 9. Configuration

### 9.1 `models.yaml`

```yaml
# ~/.config/helion/models.yaml (or project root: .helion/models.yaml)
providers:
  anthropic:
    type: anthropic
    apiKey: ${env:ANTHROPIC_API_KEY}
  openai:
    type: openai
    apiKey: ${env:OPENAI_API_KEY}
  groq:
    type: openai
    baseUrl: https://api.groq.com/openai/v1
    apiKey: ${env:GROQ_API_KEY}
  ollama:
    type: openai
    baseUrl: http://localhost:11434/v1
    apiKey: ollama
  vllm:
    type: openai
    baseUrl: http://localhost:8000/v1
    apiKey: dummy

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

### 9.2 `permissions.json`

```json
{
  "allow": ["Read", "Glob", "Grep", "Bash(git:*)", "Bash(npm test:*)"],
  "deny": ["Bash(rm -rf:*)", "Bash(sudo:*)", "Write(/etc/*)"],
  "ask": ["Bash", "Write", "Edit", "mcp_*"]
}
```

### 9.3 `mcp.json`

```json
{
  "servers": {
    "filesystem": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "."]
    },
    "github": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_TOKEN": "${env:GITHUB_TOKEN}" }
    }
  }
}
```

### 9.4 Config resolution

1. CLI flags override everything (`--model`, `--mcp-config`, etc.)
2. Project root: `.helion/`, `.helion.{yaml,json}`
3. User config: `~/.config/helion/`
4. Defaults baked into the binary

This general config summary does not describe MCP file discovery; see §6.7 and
[`docs/mcp/configuration.md`](./docs/mcp/configuration.md). The CLI uses one
MCP config file and does not implicitly load or merge a user-wide MCP file.

### 9.5 Telemetry

**Telemetry is not implemented.** `packages/telemetry` is a tested library, but no product surface constructs a `TelemetryClient` — the CLI, the Desktop, the daemon, and `helion run` never instantiate it, no event leaves the device, and there is no `telemetry:` config key or `HELION_TELEMETRY` build flag. The intended contract (opt-in only, strict payload allowlist, HTTPS-only endpoints) is documented in [`TELEMETRY.md`](./TELEMETRY.md); that file flips to present tense in the PR that wires a surface.

---

## 10. Non-Negotiable Constraints

These are the rules every PR must respect. Violations are blocking.

1. **`packages/agent-core` may not import any provider SDK** (`@anthropic-ai/sdk`, `openai`, etc.). The provider boundary is sacred.
2. **No `any`, no `as unknown as X` casts in `agent-core`**. All type narrowing happens at the boundary.
3. **Every file mutation goes through `FileStore.applyEdit()`** and is journaled before disk write. No `fs.writeFile` in tool implementations.
4. **Every tool call is validated against its JSON Schema** before execution.
5. **Every product shell command goes through the platform containment planner.** No raw `child_process.exec`, and no product path runs a command without a sandbox plan. When the platform's supported mechanism is unavailable, the command is refused. Windows uses AppContainer for filesystem/network isolation and a Job Object for process limits; helper setup failure refuses the command. What each platform actually enforces is listed in §7.2.
6. **Every `AgentEvent` is a tagged union variant.** Adding a new variant is a single-file change but the compiler enforces exhaustive handling.
7. **The CLI and Desktop consume the same `AsyncIterable<AgentEvent>`.** No UI-specific events in the stream.
8. **Surface parity, with explicit bounded exceptions.** Both surfaces share the agent core, the permission contract, the session store, abort, and the event stream; the Desktop's sidecar receives the same project rules and repository map the CLI builds. The deliberate exceptions, each CLI-only today: **MCP servers** (the sidecar does not start them — wiring them means sidecar lifecycle management for server processes), **retrieval `@`-mentions** (an interactive-input feature), and the **slash-command surface** (`/undo`, `/diff`, sessions, workspaces — CLI host commands, not agent capabilities). A capability joins this list only with a written reason; it is not a place to park work.
9. **Plugins may only interact with the core via the tool list and `HookRegistry`.** No direct imports of `agent-core` internals.
10. **`ToolResult` is a discriminated union**, not a flat string. Callers switch on `result.type` - `text | json | image | error`.
11. **Evaluation oracles are independent of the agent.** A verifier's source and hidden tests never enter the agent workspace. Real-model results are labeled real-model, include provider/model/repetitions, and are never mixed with deterministic scripted results.

---

## 11. Performance Budgets

| Operation | Budget | Notes |
|---|---|---|
| Single message stream latency (first chunk) | ≤ 1.5s p95 | Excludes network |
| Single tool call (file read) | ≤ 50ms p95 | Excludes disk seek |
| Search/replace edit (10k-line file) | ≤ 100ms p95 | |
| Repo map generation (10k-file project) | ≤ 5s p95 first time, ≤ 200ms cached | |
| Retrieval query (100k chunks indexed) | ≤ 100ms p95 | BM25 over sparse vectors |
| Journal snapshot append | ≤ 5ms p95 | JSONL append; SQLite flush is batched |
| Context compaction | ≤ 10s p95 | For 100k → 5k token summary |
| TUI render (per event) | ≤ 16ms p95 | One frame |
| Desktop IPC roundtrip | ≤ 5ms p95 | Tauri local |
| CLI startup (cold) | ≤ 200ms p95 | Bun binary |
| Desktop startup (cold) | ≤ 1.5s p95 | Tauri |

---

## 12. Release status

The 0.1.0 acceptance record (gate evidence and decision state) lives in
[`docs/releases/0.1.0/acceptance.md`](./docs/releases/0.1.0/acceptance.md).
It currently records local evidence on the tested SHA with the release
decision at HOLD pending hosted gates.

## 13. Open Questions

These are intentionally unresolved. They need user research or in-the-wild experience.

1. **Should MCP tool names be prefixed with the server name?** Currently yes (`mcp_github_create_issue`); some users find it noisy. Consider a UI option to display short names.
2. **Should context compaction be visible to the user?** Currently it emits a `compaction` event but the summary isn't shown by default. Some users may want to see it.
3. **Should the CLI be the default or the Desktop?** TBD based on Phase 4–6 feedback.
4. **How aggressive should the sandbox be by default?** Currently a moderate policy. May need per-OS tuning based on real-world usage.
5. **What's the right eval-case mix?** The deterministic suites currently hold 15 v1 + 10 v2 + 4 v3 + 2 v4 cases; the security suite has 11 direct checks, and the real-model suite has 6 cases. These cases have no maintained easy/medium/hard distribution. The benchmark adapters add Aider Polyglot and SWE-bench Verified subsets on demand. May need domain-specific subsets (frontend, backend, ML).

---

## 14. External specifications

The implementation is informed by a small number of open specifications, not by other agent products:

- **Model Context Protocol** — `modelcontextprotocol/specification` (the tool-server standard that the `mcp/` package speaks)
- **JSON Schema draft-07** — used for tool parameter validation via `ajv`
- **OpenAI Chat Completions** — the wire format that `provider-openai` speaks, also used by Groq, Ollama, vLLM, LM Studio, OpenRouter, LiteLLM, and any other OpenAI-compatible endpoint
- **ULID** — used for session and task identifiers
- **SQLite** — the on-disk format for session storage
