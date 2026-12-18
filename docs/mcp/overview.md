# MCP in Helion

The [Model Context Protocol](https://modelcontextprotocol.io) (MCP) is a JSON-RPC standard for connecting AI agents to external tool servers. Helion ships a first-class MCP client: drop a `mcp.json` into your project, restart the CLI, and the new tools appear in your session with the same display, permission flow, and execution path as the built-in tools.

## What you get

- **Any tool, any source.** GitHub, Postgres, Playwright, Figma, your team's internal APIs. If it speaks MCP, it works in Helion.
- **Zero glue code.** The client spawns stdio servers, opens HTTP/SSE connections, and registers the resulting tools under the prefix `mcp_<server>_<tool>`.
- **Permissions and display for free.** MCP tools show up in `/mcp`, get color-coded in the tool-call view, and go through the same permission engine as built-in tools (`mcp_github_create_issue` is a valid rule in `permissions.json`).
- **Crashes are visible.** A server that exits moves to `error` in `/mcp` and its tools stop being advertised. The supervisor retries failed connections up to three times with exponential backoff; after retries are exhausted, restart the session or re-run with the same config. An `mcp_server_crashed` agent event is planned, not shipped — disconnects currently surface through MCP status.

## Quick start

1. Create `mcp.json` at your project root:

   ```json
   {
     "servers": {
       "github": {
         "type": "stdio",
         "command": "npx",
         "args": ["-y", "@modelcontextprotocol/server-github"],
         "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "${env:GITHUB_TOKEN}" }
       }
     }
   }
   ```

2. Set the env var in your shell: `export GITHUB_TOKEN=ghp_…`

3. Run `helion chat` in the project. Type `/mcp` to see the loaded servers and their tools. Ask the agent to "list my open GitHub issues" — it will call `mcp_github_list_issues` like any other tool.

## Configuration

See [`configuration.md`](./configuration.md) for the full `mcp.json` reference and [`security.md`](./security.md) for the threat model.

## Writing a server

See [`writing-a-server.md`](./writing-a-server.md) for a 50-line walkthrough using the official TypeScript SDK.

## Bundled reference servers

Three small MCP servers ship in this repo under `packages/mcp-servers/`:

| Server | Purpose | Needs an API key? |
| --- | --- | --- |
| `@helion/mcp-server-filesystem` | Read/write/list/search/delete files in a sandboxed directory | no |
| `@helion/mcp-server-web-search` | Web search via DuckDuckGo (HTML endpoint, no key required) | no |
| `@helion/mcp-server-repo-context` | `git_log`, `git_diff`, `git_blame`, `git_branches`, `git_tags` for a local repo | no |

To use the bundle, point your `mcp.json` at the in-repo entry points. A working example lives at `examples/mcp/helion-bundle.json`.
