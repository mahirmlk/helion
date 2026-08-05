# models.yaml

`models.yaml` is the source of truth for which providers Helion knows about and which
model to use for which task. Resolution order is:

1. CLI flag (`--model provider:model`)
2. `--provider` flag
3. `models.yaml` `default` block
4. Env-var probe (`ANTHROPIC_API_KEY` → anthropic, `OPENAI_API_KEY` → openai, …)
5. Error: "no provider configured. Run `helion connect` or set `ANTHROPIC_API_KEY`."

## Schema

```yaml
providers:
  anthropic:
    type: anthropic            # anthropic | openai | custom
    apiKey: ${env:ANTHROPIC_API_KEY}
    baseURL: https://api.anthropic.com
    toolCalling: native        # native | prompted | none
    organization: ''

  ollama:
    type: openai
    baseURL: http://127.0.0.1:11434/v1
    apiKey: ollama
    toolCalling: native

  my-proxy:
    type: openai
    baseURL: https://my-proxy.example.com/v1
    apiKey: ${env:MY_PROXY_KEY}
    toolCalling: native

models:
  default:
    providerId: anthropic
    model: claude-sonnet-4-5
  small:
    providerId: anthropic
    model: claude-haiku-4-5
  local:
    providerId: ollama
    model: qwen2.5-coder:7b

  byKind:
    code:
      providerId: anthropic
      model: claude-sonnet-4-5
    chat:
      providerId: anthropic
      model: claude-sonnet-4-5
    analysis:
      providerId: my-proxy
      model: gpt-5.5
```
