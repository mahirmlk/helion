import { describe, expect, it } from 'vitest';
import { McpClient } from '../src/client.js';

describe('McpClient — SSRF guard (IMP-016)', () => {
  it('refuses to connect to a loopback MCP server', async () => {
    const client = new McpClient({
      serverId: 'internal',
      server: { type: 'http', url: 'http://127.0.0.1:8080/mcp' },
    });
    await expect(client.start()).rejects.toThrow(/not allowed/);
  });

  it('refuses to connect to a link-local metadata endpoint', async () => {
    const client = new McpClient({
      serverId: 'metadata',
      server: { type: 'http', url: 'http://169.254.169.254/latest/meta-data/' },
    });
    await expect(client.start()).rejects.toThrow(/not allowed/);
  });

  it('refuses an SSE server on a private address', async () => {
    const client = new McpClient({
      serverId: 'internal-sse',
      server: { type: 'sse', url: 'http://192.168.1.10/sse' },
    });
    await expect(client.start()).rejects.toThrow(/not allowed/);
  });

  it('refuses a non-http scheme', async () => {
    const client = new McpClient({
      serverId: 'file',
      server: { type: 'http', url: 'file:///etc/passwd' },
    });
    await expect(client.start()).rejects.toThrow(/not allowed/);
  });

  it('does not apply the guard to stdio servers', async () => {
    // A stdio server is a local process, not a network destination; the
    // client must still try to start it (and fail for its own reasons).
    const client = new McpClient({
      serverId: 'local',
      server: { type: 'stdio', command: 'definitely-not-a-real-binary-xyz' },
    });
    await expect(client.start()).rejects.not.toThrow(/not allowed/);
  });

  it('allows a loopback server when the operator opted in', async () => {
    const client = new McpClient({
      serverId: 'local',
      server: { type: 'http', url: 'http://127.0.0.1:9/mcp', allowLocalhost: true },
    });
    // The guard lets it through, so the failure is a connection failure
    // rather than a policy rejection.
    await expect(client.start()).rejects.not.toThrow(/not allowed/);
  });

  it('still blocks the metadata endpoint even with the loopback opt-in', async () => {
    const client = new McpClient({
      serverId: 'metadata',
      server: {
        type: 'http',
        url: 'http://169.254.169.254/latest/meta-data/',
        allowLocalhost: true,
      },
    });
    await expect(client.start()).rejects.toThrow(/not allowed/);
  });
});
