# Helion — Telemetry & Privacy Policy

> **Status: telemetry is not implemented.** The `packages/telemetry` library
> exists and is tested in isolation, but **no product surface constructs a
> `TelemetryClient`** — the CLI, the Desktop, the daemon, and `helion run`
> never instantiate it, and no telemetry event leaves the device. There is
> no `telemetry:` config key to enable and no `HELION_TELEMETRY` build flag;
> any document that says otherwise described a plan, not the product.
>
> The design below is what the package *will* do if and when a surface wires
> it. Until then, treat every claim in this file as the intended contract,
> not current behavior.

---

## What we would collect

Operational metrics only — data needed to diagnose performance issues and
improve reliability:

| Category | Examples | Why |
|---|---|---|
| **Token usage** | input_tokens, output_tokens, cache_read | Cost tracking, budget enforcement |
| **Latency** | time-to-first-chunk, tool execution time | Performance budgets (§11) |
| **Tool names** | `read`, `write`, `bash`, `edit` | Usage analytics, feature prioritisation |
| **Error codes** | `provider_threw`, `RAG_FALLBACK` | Reliability monitoring |
| **Model identifiers** | `claude-sonnet-4-5`, `gpt-4o` | Provider compatibility tracking |

## What we would never collect

- **Source code** — never transmitted, not even hashes
- **File paths** — never included in telemetry events
- **User prompts or assistant responses** — content stays on-device
- **Authentication tokens** — API keys are never logged or sent
- **Personal information** — no PII is collected

## Opt-in / Opt-out

Telemetry is designed to be **opt-in** and disabled by default. Because no
surface wires the client today, there is nothing to enable or disable and
no endpoint is configured anywhere.

---

## Third-party providers

When using third-party model providers (Anthropic, OpenAI, etc.), those
providers have their own privacy policies. Helion does not share telemetry
data with third-party providers.

---

## For implementers

When wiring telemetry into a surface, the requirements are:

1. **Opt-in only** — no event is recorded unless the operator explicitly
   enables telemetry in their own (not the repository's) configuration.
2. **Strict payload allowlist** — only the fields listed above; the event
   types are the closed set in `TelemetryEvent`.
3. **HTTPS-only endpoints** — the flush POST must refuse plain HTTP.
4. **This file flips to present tense** in the same PR that wires it, and
   the architecture's telemetry section is updated with it.
