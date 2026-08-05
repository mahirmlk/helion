# `mcp.json` configuration reference

Helion loads MCP server definitions from `mcp.json`. The search order is:

1. `--mcp-config <path>` CLI flag (explicit override)
2. `<cwd>/mcp.json`
3. `<cwd>/.helion/mcp.json`
4. `~/.config/helion/mcp.json` (user-wide)

If multiple files are found, project entries override user entries by server name (see "Merging" below).

## Top-level shape

```json
{
  "servers": {
    "<server-id>": { "type": "stdio" | "sse" | "http", /* … */ }
  }
}
```

The top-level object must have a `servers` map. Each key is a stable id used in tool names (`mcp_<id>_<tool>`), logs, and `/mcp` output.

## Server types

### `stdio` — spawn a local process

```json
{
  "type": "stdio",
  "command": "npx",
  "args": ["-y", "@modelcontextprotocol/server-github"],
  "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "${env:GITHUB_TOKEN}" }
}
```

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `command` | string | yes | Executable to run (absolute path, name on `$PATH`, or `npx` etc.) |
| `args` | string[] | no | Arguments to the executable |
| `env` | record<string,string> | no | Extra environment variables (merged with the Helion process env) |

### `sse` — Server-Sent Events

```json
{
  "type": "sse",
  "url": "https://mcp.example.com/sse",
  "headers": { "Authorization": "Bearer ${env:API_TOKEN}" }
}
```

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `url` | string | yes | SSE endpoint URL |
| `headers` | record<string,string> | no | HTTP headers (e.g. for auth) |

### `http` — Streamable HTTP (MCP 2025 spec)

```json
{
  "type": "http",
  "url": "https://mcp.example.com/mcp",
  "headers": { "Authorization": "Bearer ${env:API_TOKEN}" }
}
```

Same fields as `sse`. The client auto-detects whether to use the streamable HTTP transport or fall back.

## Environment interpolation

Any string value in `mcp.json` may contain `${env:VAR_NAME}` references. They are resolved at load time; if the variable is unset, Helion refuses to start and prints a clear error.

```json
{
  "command": "npx",
  "args": ["-y", "@scope/server", "--token", "${env:API_TOKEN}"],
  "env": { "DEBUG": "1" }
}
```

## Merging

When both project and user configs define the same `<server-id>`, the project entry wins. Distinct entries from each file are combined. This lets teams ship a base config in `~/.config/helion/mcp.json` and override specific servers per-project.

## Permissions

MCP tools go through the same permission engine as built-ins. The tool name as it appears in `permissions.json` is the helion-prefixed form:

```json
{
  "allow": ["Read", "mcp_github_*"],
  "deny": ["mcp_github_create_issue"],
  "ask": ["mcp_*"]
}
```

Wildcards use the same syntax as the static permission engine.

## Diagnostics

Run `helion doctor` to check the syntax of your `mcp.json` and report load errors. The doctor output now includes a per-server status when `--provider` is used (for HTTP servers it probes the URL; stdio servers are validated structurally).

`/mcp` inside an interactive session shows the current connection state, registered tool names, and descriptions for every loaded server.
