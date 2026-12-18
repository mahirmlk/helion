import type { Tool } from '@helion/agent-core';
import { mcpToolToHelion } from './adapter.js';
import type { McpClient } from './client.js';
import type { McpConfig, McpServer } from './config.js';
import { McpSupervisor } from './supervisor.js';
import type { McpEvent, McpServerInfo, McpServerStatus, McpToolDescriptor } from './types.js';

export type McpRegistryOptions = {
  clientName?: string;
  clientVersion?: string;
  maxRetries?: number;
  onEvent?: (event: McpEvent) => void;
  clientFactory?: (serverId: string, server: McpServer) => McpClient;
};

export type RegisteredMcpServer = {
  serverId: string;
  status: McpServerStatus;
  info: McpServerInfo | null;
  tools: McpToolDescriptor[];
  client: McpClient;
  supervisor: McpSupervisor;
};

export class McpRegistry {
  private readonly supervisors = new Map<string, McpSupervisor>();
  private readonly toolMap = new Map<
    string,
    { serverId: string; tool: Tool; descriptor: McpToolDescriptor }
  >();
  private readonly options: McpRegistryOptions;

  constructor(options: McpRegistryOptions = {}) {
    this.options = options;
  }

  async startAll(config: McpConfig): Promise<void> {
    await Promise.all(
      Object.entries(config.servers).map(([serverId, server]) =>
        this.startServer(serverId, server),
      ),
    );
  }

  async startServer(serverId: string, server: McpServer): Promise<void> {
    if (this.supervisors.has(serverId)) {
      throw new Error(`mcp server "${serverId}" is already registered`);
    }
    const supervisor = new McpSupervisor({
      serverId,
      server,
      ...(this.options.clientName ? { clientName: this.options.clientName } : {}),
      ...(this.options.clientVersion ? { clientVersion: this.options.clientVersion } : {}),
      ...(this.options.maxRetries !== undefined ? { maxRetries: this.options.maxRetries } : {}),
      onEvent: (event) => this.handleEvent(event),
      ...(this.options.clientFactory ? { clientFactory: this.options.clientFactory } : {}),
    });
    this.supervisors.set(serverId, supervisor);
    try {
      await supervisor.start();
      this.indexTools(serverId, supervisor.getClient());
    } catch (err) {
      await supervisor.stop().catch(() => undefined);
      this.removeTools(serverId);
      this.supervisors.delete(serverId);
      throw err;
    }
  }

  async stopAll(): Promise<void> {
    await Promise.all(Array.from(this.supervisors.values()).map((s) => s.stop()));
    this.supervisors.clear();
    this.toolMap.clear();
  }

  list(): RegisteredMcpServer[] {
    return Array.from(this.supervisors.values()).map((sup) => this.toRegisteredServer(sup));
  }

  get(serverId: string): RegisteredMcpServer | undefined {
    const sup = this.supervisors.get(serverId);
    if (!sup) return undefined;
    return this.toRegisteredServer(sup);
  }

  getClient(serverId: string): McpClient | undefined {
    return this.supervisors.get(serverId)?.getClient();
  }

  tools(): Tool[] {
    return Array.from(this.toolMap.values()).map((t) => t.tool);
  }

  getHelionTool(helionName: string): Tool | undefined {
    return this.toolMap.get(helionName)?.tool;
  }

  resolveRawName(helionName: string): { serverId: string; toolName: string } | undefined {
    const entry = this.toolMap.get(helionName);
    if (!entry) return undefined;
    return { serverId: entry.serverId, toolName: entry.descriptor.name };
  }

  async refreshTools(serverId: string): Promise<McpToolDescriptor[]> {
    const sup = this.supervisors.get(serverId);
    if (!sup) throw new Error(`unknown mcp server: ${serverId}`);
    const tools = await sup.getClient().refreshTools();
    this.indexTools(serverId, sup.getClient());
    this.options.onEvent?.({ type: 'tools_changed', serverId, tools });
    return tools;
  }

  private indexTools(serverId: string, client: McpClient): void {
    const candidates = client.getTools().map((descriptor) => ({
      descriptor,
      tool: mcpToolToHelion({ client, descriptor, serverId }),
    }));
    const candidateNames = new Set<string>();
    for (const { tool } of candidates) {
      if (candidateNames.has(tool.name)) {
        throw new Error(`mcp tool name collision: "${tool.name}" within server "${serverId}"`);
      }
      candidateNames.add(tool.name);
      const existing = this.toolMap.get(tool.name);
      if (existing && existing.serverId !== serverId) {
        throw new Error(
          `mcp tool name collision: "${tool.name}" from server "${serverId}" conflicts with server "${existing.serverId}"`,
        );
      }
    }

    this.removeTools(serverId);
    for (const { descriptor, tool } of candidates) {
      this.toolMap.set(tool.name, { serverId, tool, descriptor });
    }
  }

  private removeTools(serverId: string): void {
    for (const [name, entry] of this.toolMap.entries()) {
      if (entry.serverId === serverId) this.toolMap.delete(name);
    }
  }

  private toRegisteredServer(supervisor: McpSupervisor): RegisteredMcpServer {
    const client = supervisor.getClient();
    const status = client.getStatus();
    return {
      serverId: supervisor.serverId,
      status,
      info: client.getServerInfo(),
      tools: status === 'connected' ? client.getTools() : [],
      client,
      supervisor,
    };
  }

  private handleEvent(event: McpEvent): void {
    if (event.type === 'status' && event.status === 'connected') {
      const sup = this.supervisors.get(event.serverId);
      if (sup) {
        try {
          this.indexTools(event.serverId, sup.getClient());
        } catch (err) {
          this.removeTools(event.serverId);
          this.options.onEvent?.({
            type: 'crash',
            serverId: event.serverId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } else if (event.type === 'status') {
      this.removeTools(event.serverId);
    }
    this.options.onEvent?.(event);
  }
}
