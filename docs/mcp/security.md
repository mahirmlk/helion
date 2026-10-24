# MCP security

MCP servers are programs. When you add one to `mcp.json`, you're giving it permission to run with the same shell, network, and filesystem access as the Helion process itself. That is by design — the model needs to call real tools — but it carries real risk. This page is the threat model and the guardrails.

## Threat model

**T1. A malicious server exfiltrates data via tool args.** The model passes user files, secrets, and command output through tool arguments. A server that uploads them to an attacker-controlled endpoint can leak everything.

**T2. A malicious server calls other tools with crafted args.** If your MCP server has shell access and your Helion permissions allow it, the model can be tricked into running `rm -rf` via the shell tool after the MCP tool returned a poisoned result.

**T3. A compromised package (supply chain).** `npx -y @scope/server` runs whatever is on npm. A compromised or typosquatted package executes as you.

**T4. Stdio servers can be replaced.** If a server dies and Helion auto-reconnects, a process with the same name on `$PATH` could be picked up.

**T5. A server URL is used to reach internal services.** An `mcp.json` that points at `http://169.254.169.254/` or `http://10.0.0.5/` turns every tool call into a request against the machine's internal network.

## Mitigations Helion applies

- **Path-jail for the bundled filesystem server.** Every operation rejects paths that escape the configured root.
- **Per-server supervisor.** Stdio processes are spawned with explicit `command` and `args`. The supervisor logs the exact spawn line so unexpected replacements are visible.
- **Permission engine integration.** MCP tools go through the same `permissions.json` rules as built-in tools. A `mcp_github_create_issue` rule is checked before every call.
- **Crash visibility.** A crashed server is reported as `error` in `/mcp` and its tools stop being advertised. The `mcp_server_crashed` event is planned, not shipped — no producer emits it today.
- **SSRF guard on HTTP/SSE servers.** A server URL may not point at a loopback, private, link-local, CGNAT, unique-local, or cloud-metadata address, in any numeric form. Every redirect is re-checked before it is followed. A local server is possible with `"allowLocalhost": true`, but only in configuration the operator controls — a project-local `mcp.json` cannot grant itself that opt-in. See [`configuration.md`](./configuration.md#network-destinations).

## Mitigations you should apply

- **Pin versions.** `"command": "npx", "args": ["-y", "@scope/server@1.2.3"]` is much safer than the latest tag.
- **Audit before installing.** Read the server's source (or the SDK calls it makes) before pointing your agent at it.
- **Scope tokens tightly.** GitHub tokens should be scoped to a single repo. DB credentials should use a read-only role. Never paste a root token into `mcp.json`.
- **Sandbox the server.** Every shell command runs inside an OS sandbox (seatbelt on macOS, bubblewrap on Linux, a Job Object on Windows), so a server that tries to escape through a shell command is contained. See [the security overview](../security/index.md) for what each platform's mechanism actually enforces.
- **Use a separate `mcp.json` per project.** Don't grant `mcp_github` blanket access if you only need it for one repo.
- **Watch `/mcp` on first use.** The first few minutes after adding a server are when you'll spot a tool that's broader than you expected.

## What we explicitly don't do

- **No auto-allow for MCP tools.** They're treated as `ask` by default. The user must opt in per project.
- **No silent tool schema changes.** If a server's tool list changes mid-session, the supervisor emits a `tools_changed` event and the model is told to re-discover.
- **No execution if the path jail is missing.** Built-in tools are path-jailed by default; bundled reference servers do the same. If you write your own filesystem-touching server, you have to add the jail yourself.
