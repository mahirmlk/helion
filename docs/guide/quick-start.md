# Quick Start

> First run. No config file required. The CLI detects `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
> `GROQ_API_KEY`, or a local Ollama server automatically.

```bash
export ANTHROPIC_API_KEY=sk-...
helion doctor                            # checks connectivity and reports issues

helion                                   # start an interactive session
helion --model=qwen2.5-coder:7b         # use a local Ollama model
helion run -p "summarize src/"           # one-shot, non-interactive
helion resume <session-id>               # pick up where you left off
helion sessions list                     # see all your past sessions
helion connect                           # first-run wizard for adding providers
```

## Configure

Drop a `models.yaml` into `.helion/` (project) or `~/.config/helion/` (user) to declare
providers and per-task routing.

```yaml
providers:
  anthropic:
    type: anthropic
    apiKey: ${env:ANTHROPIC_API_KEY}
  openai:
    type: openai
    apiKey: ${env:OPENAI_API_KEY}
  ollama:
    type: openai
    baseURL: http://127.0.0.1:11434/v1
    apiKey: ollama

models:
  default:
    providerId: anthropic
    model: claude-sonnet-4-5
  local:
    providerId: ollama
    model: qwen2.5-coder:7b
```

See [models.yaml](../configuration/models-yaml) for the full schema.

## Project rules

Drop a `.helion/rules.md` into the project root and Helion loads it on every
session — persistent conventions the agent should follow. The agent can also
add to it from inside a session (see [Project Rules & Episodic Memory](../concepts/rules)).

A repository's `AGENTS.md` is loaded too, but as untrusted content: it may
describe conventions, and it can never change what you asked for.
