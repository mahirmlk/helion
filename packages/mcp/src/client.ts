import { assertAllowedUrl, guardedFetch, pinnedFetch } from '@helion/security';
import { Client as McpSdkClient } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { McpServer } from './config.js';
import type {
  McpContent,
  McpServerInfo,
  McpServerStatus,
  McpToolDescriptor,
  McpToolResult,
} from './types.js';

export type McpClientOptions = {
  serverId: string;
  server: McpServer;
  clientName?: string;
  clientVersion?: string;
  onStatusChange?: (status: McpServerStatus) => void;
  defaultTimeoutMs?: number;
};

// MCP JSON-RPC ErrorCode.RequestTimeout.
const REQUEST_TIMEOUT_CODE = -32001;

export class McpClient {
  readonly serverId: string;
  readonly server: McpServer;
  private readonly clientName: string;
  private readonly clientVersion: string;
  private readonly onStatusChange: (s: McpServerStatus) => void;
  private readonly defaultTimeoutMs: number;
  private sdk: McpSdkClient | null = null;
  private transport: Transport | null = null;
  private status: McpServerStatus = 'idle';
  private serverInfo: McpServerInfo | null = null;
  private tools: McpToolDescriptor[] = [];

  constructor(options: McpClientOptions) {
    this.serverId = options.serverId;
    this.server = options.server;
    this.clientName = options.clientName ?? 'helion';
    this.clientVersion = options.clientVersion ?? '0.1.0';
    this.onStatusChange = options.onStatusChange ?? (() => undefined);
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 30_000;
  }

  getStatus(): McpServerStatus {
    return this.status;
  }

  getServerInfo(): McpServerInfo | null {
    return this.serverInfo;
  }

  getTools(): McpToolDescriptor[] {
    return this.tools.slice();
  }

  async start(): Promise<void> {
    if (this.status === 'connected' || this.status === 'connecting') return;
    this.setStatus('connecting');
    this.transport = this.createTransport();
    this.sdk = new McpSdkClient(
      { name: this.clientName, version: this.clientVersion },
      { capabilities: {} },
    );
    this.transport.onclose = () => this.handleClose();
    this.transport.onerror = (err) => this.handleError(err);
    try {
      await this.sdk.connect(this.transport, { timeout: this.defaultTimeoutMs });
      this.serverInfo = (this.sdk.getServerVersion() as McpServerInfo | undefined) ?? null;
      this.tools = await this.fetchTools();
      this.setStatus('connected');
    } catch (err) {
      this.setStatus('error');
      throw err;
    }
  }

  async stop(): Promise<void> {
    if (this.status === 'idle') return;
    this.setStatus('closing');
    try {
      if (this.transport) await this.transport.close();
    } catch {
    } finally {
      this.transport = null;
      this.sdk = null;
      this.tools = [];
      this.setStatus('idle');
    }
  }

  async refreshTools(): Promise<McpToolDescriptor[]> {
    if (!this.sdk) throw new Error(`mcp client "${this.serverId}" not started`);
    this.tools = await this.fetchTools();
    return this.tools.slice();
  }

  async callTool(
    name: string,
    args: unknown,
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<McpToolResult> {
    if (!this.sdk) throw new Error(`mcp client "${this.serverId}" not started`);
    const timeout = timeoutMs ?? this.defaultTimeoutMs;
    const options: { timeout?: number; signal?: AbortSignal } = {
      ...(timeout > 0 ? { timeout } : {}),
      ...(signal ? { signal } : {}),
    };
    try {
      const response = await this.sdk.callTool(
        { name, arguments: args as Record<string, unknown> },
        undefined,
        options,
      );
      return normalizeToolResult(response);
    } catch (err) {
      if (isRequestTimeout(err)) {
        throw Object.assign(new Error(`mcp tool "${name}" timed out after ${timeout}ms`), {
          code: 'E_TOOL_TIMEOUT',
        });
      }
      throw err;
    }
  }

  private async fetchTools(): Promise<McpToolDescriptor[]> {
    if (!this.sdk) return [];
    const res = await this.sdk.listTools(undefined, {
      timeout: this.defaultTimeoutMs,
    });
    return res.tools.map((t) => ({
      name: t.name,
      description: t.description ?? '',
      inputSchema: (t.inputSchema ?? {
        type: 'object',
        properties: {},
      }) as McpToolDescriptor['inputSchema'],
    }));
  }

  private createTransport(): Transport {
    if (this.server.type === 'stdio') {
      const params = {
        command: this.server.command,
        ...(this.server.args ? { args: this.server.args } : {}),
        ...(this.server.env ? { env: this.server.env } : {}),
      };
      return new StdioClientTransport(params);
    }
    const url = new URL(this.server.url);
    // An MCP server URL comes from configuration, which a project can
    // influence. Refuse to talk to an internal address: an MCP server
    // pointed at `http://169.254.169.254/` or `http://localhost:…` would
    // turn every tool call into an SSRF probe.
    //
    // Loopback is allowed only when the operator opted in for this server
    // (a local MCP server is a legitimate setup) — and that opt-in is only
    // honoured for trusted configuration sources.
    const guard = this.server.allowLocalhost === true ? { allowLoopback: true } : {};
    assertAllowedUrl(url, `mcp server "${this.serverId}" URL`, guard);
    const headers = this.server.headers ?? {};
    // The guarded fetch also re-validates every redirect destination.
    const fetchImpl = guardedFetch({ guard, fetchImpl: pinnedFetch({ guard }) });
    if (this.server.type === 'sse') {
      return new SSEClientTransport(url, {
        requestInit: { headers },
        fetch: fetchImpl,
      });
    }
    return new StreamableHTTPClientTransport(url, {
      requestInit: { headers },
      fetch: fetchImpl,
    }) as unknown as Transport;
  }

  private setStatus(next: McpServerStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChange(next);
  }

  private handleClose(): void {
    if (this.status === 'closing' || this.status === 'idle') return;
    this.tools = [];
    this.setStatus('error');
  }

  private handleError(_err: Error): void {
    if (this.status === 'closing' || this.status === 'idle') return;
    this.tools = [];
    this.setStatus('error');
  }
}

function isRequestTimeout(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  return (err as { code?: unknown }).code === REQUEST_TIMEOUT_CODE;
}

function normalizeToolResult(raw: unknown): McpToolResult {
  if (typeof raw !== 'object' || raw === null) {
    return { content: [{ type: 'text', text: '' }], isError: false };
  }
  const r = raw as { content?: unknown; isError?: unknown; structuredContent?: unknown };
  const content: McpContent[] = [];
  if (Array.isArray(r.content)) {
    for (const c of r.content) {
      if (typeof c !== 'object' || c === null) continue;
      const item = c as { type?: unknown; text?: unknown; data?: unknown; mimeType?: unknown };
      const type = typeof item.type === 'string' ? item.type : 'text';
      if (type === 'text' && typeof item.text === 'string') {
        content.push({ type: 'text', text: item.text });
      } else if (type === 'image' && typeof item.data === 'string') {
        content.push({
          type: 'image',
          data: item.data,
          mimeType: typeof item.mimeType === 'string' ? item.mimeType : 'image/png',
        });
      } else if (type === 'audio' && typeof item.data === 'string') {
        content.push({
          type: 'audio',
          data: item.data,
          mimeType: typeof item.mimeType === 'string' ? item.mimeType : 'audio/mpeg',
        });
      }
    }
  }
  if (content.length === 0) {
    content.push({ type: 'text', text: '' });
  }
  const out: McpToolResult = {
    content,
    isError: typeof r.isError === 'boolean' ? r.isError : false,
  };
  if (r.structuredContent && typeof r.structuredContent === 'object') {
    out.structuredContent = r.structuredContent as Record<string, unknown>;
  }
  return out;
}
