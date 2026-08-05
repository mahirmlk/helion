# Writing an MCP server for Helion

MCP is a small, well-typed protocol. The official TypeScript SDK (`@modelcontextprotocol/sdk`) does almost all of the work — you declare a name, register some tools with Zod schemas, and the SDK handles JSON-RPC framing, lifecycle, and content shape.

This walkthrough builds a 50-line "echo" server. The full source is in `packages/mcp-servers/filesystem/` if you want a more realistic example.

## 1. Install the SDK

```bash
bun add @modelcontextprotocol/sdk zod
```

## 2. Declare the server

```ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer(
  { name: 'helion-mcp-echo', version: '0.1.0' },
  { capabilities: { tools: {} } },
);
```

`name` and `version` show up in `/mcp` and in any logs Helion emits when the server starts.

## 3. Register tools

Each tool gets a name, a description (the model reads this!), a Zod schema for its arguments, and a handler that returns a `CallToolResult`.

```ts
server.tool(
  'echo',
  'Echo a value back to the agent.',
  {
    value: z.string().describe('The value to echo'),
  },
  async ({ value }) => ({
    content: [{ type: 'text', text: value }],
  }),
);
```

You can register as many tools as you want. Names are scoped to your server — Helion prefixes them with `mcp_<server-id>_` before exposing them to the model.

## 4. Pick a transport

### stdio (most common)

```ts
const transport = new StdioServerTransport();
await server.connect(transport);
```

This is what Helion uses when you say `"type": "stdio"` in `mcp.json`. The server reads JSON-RPC from stdin and writes to stdout.

### Streamable HTTP / SSE

```ts
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';

const transport = new SSEServerTransport('/messages', response);
await server.connect(transport);
```

See the SDK's [README](https://github.com/modelcontextprotocol/typescript-sdk) for the full HTTP setup. Helion can talk to either.

## 5. Tell Helion about it

Drop a `mcp.json` next to the project you want to use it in:

```json
{
  "servers": {
    "echo": {
      "type": "stdio",
      "command": "bun",
      "args": ["run", "/absolute/path/to/your/server/index.ts"]
    }
  }
}
```

Run `helion chat` and type `/mcp`. You should see `echo` listed with its tools. Ask the agent to "echo hello" and the model will call `mcp_echo_echo` like any other tool.

## Things to keep in mind

- **Validate inputs.** Helion validates tool args against the Zod schema before invoking your handler. If the model sends bad args, the SDK returns an error result and the model gets a chance to retry.
- **Throw or return `isError: true`.** Either is fine; Helion normalizes both to a string error in the agent's context.
- **Don't block forever.** If a tool might take a while, support the `AbortSignal` from the handler's second argument and call `setTimeout` in your supervisor (Helion has a 30s default for HTTP servers; stdio servers inherit the agent's overall budget).
- **Stay path-jailed.** If your server touches the filesystem, jail it to a known root and reject paths that escape (`path.resolve` + prefix check). Helion's own tools do the same.
- **Be a good neighbor.** Don't log to stdout in a stdio server (it'll corrupt the JSON-RPC stream). Use stderr.
