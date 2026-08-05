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

## Key properties

- **Streams events as they happen** — no buffering, no `await` on the UI.
- **Persists after every message** — the session is durable at all times (see [Sessions](./sessions)).
- **Permission checks are explicit** — every tool call goes through the engine (see [Permissions](./permissions)).
- **Budget is checked every step** — `usage.wouldExceedBudget()` can short-circuit and end the session.

## Plan mode

`PlanAgent` runs the same `runLoop` in a read-only mode: the agent proposes a plan (`plan_proposed` event) and you approve before any tool runs. This is the safety mode for "make me a plan first."
