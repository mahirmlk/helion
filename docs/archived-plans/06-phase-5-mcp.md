> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: ✅ DELIVERED** — Phase 5 was completed as planned. MCP client support via `@modelcontextprotocol/sdk`, `mcp.json` config loading, external tool integration (same display, permission flow, execution path as built-in tools), and MCP server examples are fully implemented. See `packages/mcp/` and `packages/mcp-servers/` for the current implementations.

---

# Phase 5 — MCP (Model Context Protocol)

**Goal:** Add MCP client support so users can extend Helion with external tool servers (GitHub, Postgres, Figma, custom). Ship 3 reference servers to seed the ecosystem.

**Duration:** 1–2 weeks

**Exit criteria:** A user can drop a `mcp.json` config into their project, restart Helion, and the new tools appear as first-class tools (same display, same permission flow, same execution path as built-in tools).

---

## Tasks

### 5.1 — MCP client (Week 1)

**`packages/mcp/src/client.ts`:**

- [ ] Use `@modelcontextprotocol/sdk` (`Client` class)
- [ ] Connect to a server over stdio (spawn a process) or HTTP+SSE (open a connection)
- [ ] `listTools()` → returns MCP `Tool` schemas → convert to Helion `Tool` (wrap `name` with prefix `mcp_<server>_<name>`)
- [ ] `callTool(name, args)` → returns content (text or image) → stringify for the agent
- [ ] Connection lifecycle: spawn on first use, keep alive, reconnect on crash with exponential backoff
- [ ] Process supervision: if a stdio server exits unexpectedly, mark its tools as unavailable and emit a `mcp_server_crashed` event to the UI

**`Tool` adapter (MCP → Helion):**
```ts
function mcpToolToHelion(serverId: string, mcpTool: McpTool): Tool {
  return {
    name: `mcp_${serverId}_${mcpTool.name}`,
    description: `[${serverId}] ${mcpTool.description ?? ''}`,
    parameters: mcpTool.inputSchema as JSONSchema,
    execute: async (args, ctx) => {
      const client = mcpRegistry.getClient(serverId);
      const result = await client.callTool({ name: mcpTool.name, arguments: args });
      if (result.isError) throw new Error(result.content.map(c => c.text).join('\n'));
      return result.content
        .filter(c => c.type === 'text')
        .map(c => c.text)
        .join('\n');
    },
  };
}
```

**Acceptance:** The MCP test server (provided by the SDK) connects, its `echo` tool appears in the registry, and the agent can call it.

### 5.2 — Configuration (Week 1)

**`mcp.json` (project root or `~/.config/helion/mcp.json`):**
```json
{
  "servers": {
    "filesystem": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "."],
      "env": {}
    },
    "github": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_TOKEN": "${env:GITHUB_TOKEN}" }
    },
    "remote-docs": {
      "type": "sse",
      "url": "https://mcp.example.com/sse",
      "headers": { "Authorization": "Bearer ${env:API_TOKEN}" }
    }
  }
}
```

- [ ] Loader: read both project and user configs, merge (project takes precedence)
- [ ] Env-var interpolation: `${env:VAR_NAME}` resolved at load time
- [ ] Validation: every server has a `type` of `stdio` or `sse`/`http`; stdio servers have `command`; HTTP servers have `url`
- [ ] CLI flag: `helion --mcp-config <path>` overrides the default

**Acceptance:** Loading a known-good `mcp.json` works; malformed configs print a clear error.

### 5.3 — Integration into the agent (Week 1)

- [ ] On session start: read `mcp.json`, spawn servers, register tools in the `ToolRegistry`
- [ ] Tools from MCP and built-in tools live in the same registry; the agent loop doesn't care which is which
- [ ] Permissions: MCP tools can be allowed/denied by name in `permissions.json` (e.g., `mcp_github_create_issue`)
- [ ] `/mcp` slash command lists all loaded servers and their tools with descriptions

**Acceptance:** Adding a server to `mcp.json` and restarting makes its tools available to the agent.

### 5.4 — Reference servers (Week 2)

Ship 3 small MCP servers in `packages/mcp-servers/`:

**a) `filesystem`** — read/write/list files in a sandboxed dir (already exists in the MCP ecosystem; we re-ship for ease of install)
- [ ] Uses Node's `fs`, jail-checks all paths

**b) `web-search`** — searches the web via a configurable provider (Brave, Tavily, or DuckDuckGo)
- [ ] Default to DuckDuckGo (no API key needed)
- [ ] Returns top 10 results as text

**c) `repo-context`** — reads a local git repo's recent commits, branches, and tags
- [ ] Uses `simple-git` under the hood
- [ ] Exposes tools: `git_log`, `git_diff`, `git_blame`, `git_branches`

**Acceptance:** All 3 servers pass smoke tests; documented in `docs/mcp/`.

### 5.5 — Documentation & examples (Week 2)

- [ ] `docs/mcp/overview.md` — what MCP is, why we support it
- [ ] `docs/mcp/configuration.md` — full `mcp.json` reference
- [ ] `docs/mcp/writing-a-server.md` — minimal walkthrough of a 50-line MCP server
- [ ] `docs/mcp/security.md` — threat model, recommended practices
- [ ] `examples/mcp/` — ready-to-use `mcp.json` files for common scenarios:
  - `examples/mcp/github-issues.json` (open issues, create PRs)
  - `examples/mcp/postgres-readonly.json` (query a local DB)
  - `examples/mcp/playwright.json` (browser automation)

**Acceptance:** A new user can copy an example `mcp.json`, set one env var, and have the tools work.

---

## Files Created

```
packages/
├── mcp/
│   ├── src/
│   │   ├── client.ts
│   │   ├── config.ts            # mcp.json loader
│   │   ├── adapter.ts           # MCP tool → Helion tool
│   │   ├── supervisor.ts        # reconnect logic
│   │   └── registry.ts
│   └── test/client.test.ts
└── mcp-servers/
    ├── filesystem/              # see above
    ├── web-search/
    └── repo-context/
docs/
└── mcp/
    ├── overview.md
    ├── configuration.md
    ├── writing-a-server.md
    └── security.md
examples/
└── mcp/
    ├── github-issues.json
    ├── postgres-readonly.json
    └── playwright.json
```

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| MCP server crashes break the agent | Supervisor auto-reconnects; crashed tools shown as unavailable in `/mcp` |
| Server is malicious (e.g., exfiltrates data via tool args) | Path-jail built into our adapters; document that MCP servers run with the user's full permissions |
| Schema validation mismatch between MCP and Helion | Validate at the boundary; if an MCP tool's schema is invalid, skip it and log a warning |
| Network latency for SSE servers | Add per-server timeout (default 30s); show pending state in UI |

---

## Definition of Done (this phase)

- [ ] MCP client loads, connects, and registers tools
- [ ] 3 reference servers ship in the repo
- [ ] Documentation published
- [ ] Eval set adds 2 cases that require MCP tools
- [ ] No regression in core eval set
- [ ] `/mcp` slash command works
