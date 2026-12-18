# `mcp.json` configuration reference

The CLI **merges** MCP configs per server. Sources, lowest precedence first:

1. User config: `<config-dir>/mcp.json` (the same directory as `models.yaml`)
2. `<cwd>/.helion/mcp.json` (project)
3. `<cwd>/mcp.json` (project)

A higher-precedence source replaces a same-named server wholesale and
contributes its other servers. An explicit `--mcp-config <path>` replaces
discovery entirely (it is the sole source when it exists).

Trust is per origin: project-origin servers start only after the
exact-config trust check approves the fingerprint over every project
source's bytes plus the merged effective config; when it does not,
project servers are skipped (with a warning naming them) and
user/explicit servers still start. `allowLocalhost` is stripped from
project-origin servers regardless — only user and explicit configs may
opt into loopback destinations.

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
| `allowLocalhost` | boolean | no | Allow a loopback destination. See "Network destinations" below. |

### `http` — Streamable HTTP (MCP 2025 spec)

```json
{
  "type": "http",
  "url": "https://mcp.example.com/mcp",
  "headers": { "Authorization": "Bearer ${env:API_TOKEN}" }
}
```

Same fields as `sse`. The client auto-detects whether to use the streamable HTTP transport or fall back.

## Network destinations

Helion refuses to connect an HTTP/SSE MCP server to an internal address. The
client rejects loopback, private (`10/8`, `172.16/12`, `192.168/16`),
link-local, carrier-grade-NAT, unique-local, and cloud-metadata addresses —
in every numeric form (`127.1`, `2130706433`, `0x7f000001`, `::ffff:127.0.0.1`).
Every redirect the server issues is re-checked before it is followed, so a
public URL cannot bounce the client into the internal network.

A **local** MCP server on `http://127.0.0.1:…` is a legitimate setup, so it
can be allowed explicitly:

```json
{
  "type": "http",
  "url": "http://127.0.0.1:3000/mcp",
  "allowLocalhost": true
}
```

`allowLocalhost` is only honoured for configuration the operator controls:
a file passed explicitly with `--mcp-config` (or a user config loaded by an
embedding caller). A project-local `mcp.json` cannot grant itself the opt-in —
a checked-in repository must not be able to point the agent at a service on
the machine. The metadata endpoint and every non-loopback private range stay
blocked regardless.

Project MCP servers are disabled until the operator reviews the config and
its resolved server settings. When skipped, Helion prints
`HELION_TRUST_PROJECT_MCP_SHA256=<fingerprint>`; set that value for the run to
approve them for its canonical workspace. The fingerprint covers the
canonical workspace, exact config bytes, and fully interpolated server
settings. Changing an environment value used by the project config requires
new review even when the file is unchanged. File edits, including formatting
or key-order changes, also require a new fingerprint. The older
`HELION_ALLOW_PROJECT_MCP=1` switch no
longer authorizes project servers.

## Environment interpolation

Any string value in `mcp.json` may contain `${env:VAR_NAME}` references. They are resolved at load time; if the variable is unset, Helion refuses to start and prints a clear error.

```json
{
  "command": "npx",
  "args": ["-y", "@scope/server", "--token", "${env:API_TOKEN}"],
  "env": { "DEBUG": "1" }
}
```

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
