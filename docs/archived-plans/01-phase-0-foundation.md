> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: ✅ DELIVERED** — Phase 0 was completed as planned. The `agent-core` package, `Agent` interface, `AgentEvent` stream, and a minimal ReAct loop with Anthropic provider are fully implemented. The monorepo structure has evolved from 4 packages to 29 packages. See `CHANGELOG.md` and `ARCHITECTURE.md` for the current state.

---

# Phase 0 — Foundation

**Goal:** Stand up the `agent-core` package, the canonical `Agent` interface, the event stream, and a minimal ReAct loop that talks to one provider (Anthropic) and one stub tool. No file ops, no UI, no local models — just the loop.

**Duration:** 2–3 weeks

**Exit criteria:** From a unit test, the agent can be invoked with a user message, decide to call a stub `echo` tool, observe the result, and stream a final assistant message. The same flow works from a Bun script.

---

## Tasks

### 0.1 — Monorepo scaffolding (Day 1)

- [ ] Create Bun workspace at the repo root: `package.json` with `"workspaces": ["packages/*"]`
- [ ] Set up `bun install` with Bun 1.1+ (Node 20+ as fallback)
- [ ] Add root `tsconfig.base.json` with strict mode, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`
- [ ] Add Biome config (`biome.json`) for lint + format
- [ ] Add `.gitignore`, `.editorconfig`
- [ ] Create `packages/` directory layout:
  ```
  packages/
    agent-core/       # the loop, types, event stream
    provider-anthropic/
    provider-openai/  # stub for now, real impl in Phase 2
    tools/            # tool registry, JSON Schema validation
    cli/              # empty placeholder, filled in Phase 4
  apps/
    desktop/          # empty placeholder, filled in Phase 6
  ```
- [ ] Add `vitest` config at root, with one passing smoke test

**Acceptance:** `bun install` and `bun test` both succeed on an empty workspace.

### 0.2 — Core types (Day 1–2)

In `packages/agent-core/src/types.ts`:

```ts
// Provider-agnostic message format
export type Role = 'system' | 'user' | 'assistant' | 'tool';

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { kind: 'base64' | 'url'; data: string } };

export type Message =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentBlock[] }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[]; finish_reason?: string }
  | { role: 'tool'; tool_call_id: string; content: string };

export type ToolCall = {
  id: string;
  name: string;
  arguments: unknown; // validated by registry before execution
};

export type JSONSchema = {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  // ...standard JSON Schema draft-07 fields
};

// Tool definition
export type Tool = {
  name: string;
  description: string;
  parameters: JSONSchema;
  execute: (args: unknown, ctx: ToolContext) => Promise<string>;
};

export type ToolContext = {
  cwd: string;
  env: Record<string, string>;
  abortSignal: AbortSignal;
  permissions: PermissionEngine;
};
```

In `packages/agent-core/src/events.ts`:

```ts
export type AgentEvent =
  | { type: 'message_start'; role: 'assistant' }
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; arguments_delta: string }
  | { type: 'tool_call_end'; id: string; arguments: unknown }
  | { type: 'tool_result'; id: string; output: string; is_error: boolean }
  | { type: 'message_end'; finish_reason: 'stop' | 'tool_use' | 'max_tokens' | 'error' }
  | { type: 'usage'; input_tokens: number; output_tokens: number }
  | { type: 'permission_required'; request: PermissionRequest }
  | { type: 'error'; error: { message: string; code?: string } };

export type PermissionRequest = {
  kind: 'file_read' | 'file_write' | 'shell' | 'network';
  target: string;       // path or command or URL
  reason: string;
  scope: 'once' | 'session' | 'always';
};
```

- [ ] Export all types from `packages/agent-core/src/index.ts`
- [ ] Add unit tests for type guards (especially `isToolCall`, `isMessage`)

**Acceptance:** `tsc --noEmit` clean. No `any` in the public surface.

### 0.3 — ModelProvider interface (Day 2–3)

In `packages/agent-core/src/provider.ts`:

```ts
import type { Message, Tool } from './types.js';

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
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; arguments_delta: string }
  | { type: 'tool_call_end'; id: string; arguments: unknown }
  | { type: 'message_end'; finish_reason: string; usage?: { input_tokens: number; output_tokens: number } }
  | { type: 'error'; error: { message: string; code?: string } };

export interface ModelProvider {
  readonly id: 'anthropic' | 'openai' | 'groq' | 'ollama' | 'vllm' | 'custom';
  readonly model: string;
  complete(req: CompletionRequest): AsyncIterable<CompletionChunk>;
  countTokens(text: string): Promise<number>;
  readonly capabilities: {
    toolCalling: 'native' | 'prompted' | 'none';
    streaming: 'sse' | 'none';
    maxContextTokens: number;
  };
}
```

- [ ] Write the interface
- [ ] Add a `NullProvider` test double (returns a canned stream)
- [ ] Document each method in JSDoc

**Acceptance:** A test can drive the agent loop with `NullProvider` and assert the exact event sequence.

### 0.4 — Tool registry (Day 3)

In `packages/tools/src/registry.ts`:

```ts
import Ajv from 'ajv';
import type { Tool, ToolContext } from '@helion/agent-core';

export class ToolRegistry {
  private tools = new Map<string, Tool>();
  private ajv = new Ajv({ allErrors: true, strict: false });

  register(tool: Tool): void { /* ... */ }
  get(name: string): Tool | undefined { /* ... */ }
  list(): Tool[] { /* ... */ }

  async execute(name: string, args: unknown, ctx: ToolContext): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`Unknown tool: ${name}`);
    const validate = this.ajv.compile(tool.parameters);
    if (!validate(args)) {
      throw new Error(`Invalid arguments for ${name}: ${this.ajv.errorsText(validate.errors)}`);
    }
    return tool.execute(args, ctx);
  }
}
```

- [ ] Use `ajv` for JSON Schema validation
- [ ] Add a stub `EchoTool` for Phase 0 testing
- [ ] Add tests: valid args execute, invalid args throw, unknown tool throws

**Acceptance:** Registry tests pass.

### 0.5 — Agent loop (Day 4–7)

In `packages/agent-core/src/agent.ts`:

```ts
export type AgentOptions = {
  provider: ModelProvider;
  tools: ToolRegistry;
  systemPrompt: string;
  maxSteps?: number;        // default 25
  maxTokens?: number;       // default 8192
  permissions: PermissionEngine;
  cwd: string;
};

export class Agent {
  constructor(private opts: AgentOptions) {}

  async *run(messages: Message[]): AsyncIterable<AgentEvent> {
    const history = [...messages];
    for (let step = 0; step < (this.opts.maxSteps ?? 25); step++) {
      const stream = this.opts.provider.complete({
        model: this.opts.provider.model,
        messages: history,
        tools: this.opts.tools.list(),
        max_tokens: this.opts.maxTokens ?? 8192,
      });

      let assistantMessage: Message = { role: 'assistant', content: '' };
      const pendingToolCalls: ToolCall[] = [];

      for await (const chunk of stream) {
        // ...translate chunks to AgentEvents, build assistantMessage
        yield /* AgentEvent */;
        // ...accumulate
      }

      history.push(assistantMessage);

      if (pendingToolCalls.length === 0) return; // done

      // Execute each tool call sequentially
      for (const call of pendingToolCalls) {
        const result = await this.opts.tools.execute(call.name, call.arguments, {
          cwd: this.opts.cwd,
          env: process.env,
          abortSignal: AbortSignal.none,
          permissions: this.opts.permissions,
        });
        history.push({ role: 'tool', tool_call_id: call.id, content: result });
        yield { type: 'tool_result', id: call.id, output: result, is_error: false };
      }
    }
    yield { type: 'error', error: { message: 'Max steps reached', code: 'max_steps' } };
  }
}
```

- [ ] Implement the loop
- [ ] Yield events as chunks arrive, don't buffer
- [ ] Handle `max_tokens` finish_reason by erroring clearly
- [ ] Add a no-op `PermissionEngine` that auto-approves everything (real engine in Phase 1)

**Acceptance:** A test runs the agent with `NullProvider` + `EchoTool`, asserts the event sequence is `message_start → text_delta → message_end` for a no-tool turn, and `message_start → tool_call_* → tool_result → message_start → text_delta → message_end` for a tool turn.

### 0.6 — Anthropic provider (Day 7–10)

In `packages/provider-anthropic/src/index.ts`:

- [ ] Use `@anthropic-ai/sdk`
- [ ] Convert `Message[]` → Anthropic `MessageParam[]`
  - Assistant `tool_calls` → `content: [{ type: 'tool_use', id, name, input }]`
  - Tool results → `content: [{ type: 'tool_result', tool_use_id, content }]`
- [ ] Stream `messages.stream({...})`, translate Anthropic events → `CompletionChunk`:
  - `message_start` → `{ type: 'message_start' }`
  - `content_block_start` (type=text) → `{ type: 'text_delta', text: '' }`
  - `content_block_delta` (type=text_delta) → `{ type: 'text_delta', text: delta.text }`
  - `content_block_start` (type=tool_use) → `{ type: 'tool_call_start', id, name }`
  - `content_block_delta` (type=input_json_delta) → `{ type: 'tool_call_delta', id, arguments_delta: delta.partial_json }`
  - `content_block_stop` (tool_use) → buffer assembled JSON, emit `{ type: 'tool_call_end', id, arguments: JSON.parse(buffer) }`
  - `message_delta` → `{ type: 'message_end', finish_reason, usage }`
- [ ] Handle `AbortSignal` from `CompletionRequest.signal`
- [ ] Map Anthropic errors to `CompletionChunk` error events

**Acceptance:** Live test against `claude-3-5-sonnet` with `ANTHROPIC_API_KEY` env var; agent echoes a message and produces a final response.

### 0.7 — Smoke test script (Day 10)

`packages/agent-core/scripts/smoke.ts`:

```ts
import Anthropic from '@anthropic-ai/sdk';
import { Agent } from '../src/agent.js';
import { AnthropicProvider } from '@helion/provider-anthropic';
import { ToolRegistry } from '@helion/tools';
import { EchoTool } from './fixtures/echo-tool.js';

const registry = new ToolRegistry();
registry.register(EchoTool);

const provider = new AnthropicProvider({
  model: 'claude-3-5-sonnet-20241022',
  apiKey: process.env.ANTHROPIC_API_KEY!,
});

const agent = new Agent({
  provider,
  tools: registry,
  systemPrompt: 'You are a helpful assistant. Use the echo tool when asked.',
  permissions: autoApprove,
  cwd: process.cwd(),
});

for await (const event of agent.run([{ role: 'user', content: 'Please call echo with the message "hi".' }])) {
  console.log(JSON.stringify(event));
}
```

- [ ] Run against real Anthropic API
- [ ] Verify tool call is made and result is returned
- [ ] Add a CI step that runs this with a fixture provider (no live API)

**Acceptance:** Manual run works. CI fixture run works.

---

## Files Created

```
helion/
├── package.json
├── tsconfig.base.json
├── biome.json
├── vitest.config.ts
├── .gitignore
├── .editorconfig
├── README.md
├── ARCHITECTURE.md
├── AGENTS.md
├── CONTRIBUTING.md
├── plans/
└── packages/
    ├── agent-core/
    │   ├── package.json
    │   ├── src/
    │   │   ├── index.ts
    │   │   ├── types.ts
    │   │   ├── events.ts
    │   │   ├── provider.ts
    │   │   ├── agent.ts
    │   │   └── permissions.ts        # no-op stub
    │   ├── scripts/smoke.ts
    │   └── test/
    │       ├── agent.test.ts
    │       ├── types.test.ts
    │       └── fixtures/
    │           ├── null-provider.ts
    │           └── echo-tool.ts
    ├── provider-anthropic/
    │   ├── package.json
    │   ├── src/index.ts
    │   └── test/translate.test.ts
    ├── provider-openai/
    │   └── package.json              # stub: throws "not implemented"
    └── tools/
        ├── package.json
        ├── src/
        │   ├── index.ts
        │   ├── registry.ts
        │   └── echo.ts
        └── test/registry.test.ts
```

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Anthropic SDK breaking changes | Pin to a minor version; only depend on `messages.stream()` |
| Stream backpressure causing UI issues later | Don't `await` UI rendering inside the loop; just yield events |
| Type drift between providers and core | Strict `JSONSchema` type; use `ajv` at the boundary, narrow `unknown` to typed args |

---

## Definition of Done (this phase)

- [ ] `bun install` works from a clean clone
- [ ] `bun test` passes (≥10 unit tests, 1 live smoke test marked `@live`)
- [ ] `bun run smoke` (with `ANTHROPIC_API_KEY`) produces a tool call end-to-end
- [ ] `tsc --noEmit` clean across all packages
- [ ] `biome check` clean
- [ ] No `any` or unsafe casts in `packages/agent-core/src/`
- [ ] `ARCHITECTURE.md` and `AGENTS.md` reflect the implemented structure
