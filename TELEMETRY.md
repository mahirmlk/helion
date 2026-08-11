# Helion — Telemetry & Privacy Policy

> **Purpose:** Documents what Helion collects, what it never collects, and how
> users can control telemetry.

---

## What we collect

Helion collects **operational metrics only** — data needed to diagnose
performance issues and improve reliability:

| Category | Examples | Why |
|---|---|---|
| **Token usage** | input_tokens, output_tokens, cache_read | Cost tracking, budget enforcement |
| **Latency** | time-to-first-chunk, tool execution time | Performance budgets (§11) |
| **Tool names** | `read`, `write`, `bash`, `edit` | Usage analytics, feature prioritisation |
| **Error codes** | `provider_threw`, `RAG_FALLBACK` | Reliability monitoring |
| **Model identifiers** | `claude-sonnet-4-5`, `gpt-4o` | Provider compatibility tracking |

---

## What we never collect

- **Source code** — never transmitted, not even hashes
- **File paths** — never included in telemetry events
- **User prompts or assistant responses** — content stays on-device
- **Authentication tokens** — API keys are never logged or sent
- **Personal information** — no PII is collected

---

## Opt-in / Opt-out

Telemetry is **opt-in**. It is disabled by default.

To enable telemetry, set in your config:

```yaml
telemetry:
  enabled: true
```

To disable:

```yaml
telemetry:
  enabled: false
```

Or set the environment variable:

```bash
HELION_TELEMETRY=0   # disable
HELION_TELEMETRY=1   # enable
```

---

## Data destination

Telemetry is sent to the Helion project's telemetry endpoint (configured in
`models.yaml` under `telemetry.endpoint`).传输使用 HTTPS，数据在传输中加密。

No telemetry data is stored locally beyond the current session unless the user
explicitly opts into local analytics (future feature).

---

## Third-party providers

When using third-party model providers (Anthropic, OpenAI, etc.), those
providers have their own privacy policies. Helion does not share telemetry
data with third-party providers.

---

## Compliance

Helion's telemetry system is designed to be:

- **GDPR-compliant**: no PII, opt-in only, right to deletion
- **SOC 2-ready**: encrypted transport, access controls, audit logging
- **HIPAA-aware**: no health data collected by design

For questions about telemetry, open an issue in the Helion repository.
