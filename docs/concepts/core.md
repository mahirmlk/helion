# Headless Agent

`Agent` (and the shared `runLoop` kernel) in `packages/agent-core/src/agent.ts` is the headless loop. It takes a `ModelProvider`, a list of `Tool`s, a system prompt, and a `SessionStore`, and produces an `AsyncIterable<AgentEvent>`:

```ts
import { Agent } from '@helion/agent-core';

const agent = new Agent({ provider, tools, systemPrompt });
for await (const event of agent.run([{ role: 'user', content: 'Hi' }])) {
  console.log(event);
}
```

The event stream is a tagged union (`session_start`, `text_delta`, `tool_call_*`, `tool_result`, `usage`, `permission_required`, `compaction`, `message_end`, `session_end`, …). Both UIs (CLI, Desktop) consume it; nothing about a specific UI leaks into the core.

Each model turn emits a usage event. Token counts carry a `token_source` of
`provider`, `estimated`, or `mixed`; cache read/write counts are separate from
uncached input. `cost_usd` is a local pricing-catalog estimate when available,
not provider billing, and `cost_source` identifies that estimate or reports it
unavailable.

## Key properties

- **Streams events as they happen** — no buffering, no `await` on the UI.
- **Persists after every message** — the session is durable at all times (see [Sessions](./sessions)).
- **Permission checks are explicit** — every tool call goes through the engine (see [Permissions](./permissions)).
- **Budget is checked every step** — `usage.wouldExceedBudget()` can short-circuit and end the session.

## Self-regulation layer

The loop has guardrails that keep it bounded, schema-valid, and resumable (all in `packages/agent-core/src/`):

- **Tool-output capping** (`tool-output.ts`, on by default) — a hard token budget per tool result (`maxToolOutputTokens`, default 2000). Oversized outputs are middle-truncated with a "use read to see more" marker so one noisy call can never blow up the context window.
- **Stale-context pruning** (`stale-context.ts`, on by default) — read results that predate a later edit of the same file are replaced with a notice before each request, so the model is told to re-read instead of reasoning about an outdated snapshot.
- **Loop circuit breaker** (`loop-detector.ts`) — product agents built through the shared context builder enable it by default. It learns identical failed tool calls; a repeat attempt is intercepted with a warning, and a third occurrence hard-stops the session (`session_end reason: 'error'`) before more tokens are burned. Direct `Agent` embeddings can opt in by passing `loopDetector`.
- **Dynamic tool selection** (`tool-select.ts`, opt-in via `dynamicToolSelection`) — while the agent is still planning, execution tools (`write`, `edit`, `bash`, `network`, `subagent`, `review`) are hidden from the advertised schema to cut tokens; tools already referenced in history are always kept for provider schema consistency.
- **Per-tool execution timeout** (`toolTimeoutMs`) — product agents built through the shared context builder limit each approved tool execution to 10 minutes. A timeout aborts the tool signal and reports `E_TOOL_TIMEOUT`; permission prompts remain operator-managed and resolve on an answer or run abort. Direct `Agent` embeddings can choose a shorter timeout.
- **Graceful interruption** — a mid-stream abort flushes any in-flight compaction and appends a salvage system note, then emits a single `session_end { reason: 'aborted' }`, leaving a schema-valid, resumable session.
- **Project rules / episodic memory** — `AgentOptions.rules` text is composed at the top of the system prompt (see [Rules & Episodic Memory](./rules)).

## Plan mode

`PlanAgent` runs the same `runLoop` in a read-only mode: the agent proposes a plan (`plan_proposed` event) and you approve before any tool runs. This is the safety mode for "make me a plan first."
