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
    } catch (err) {
      // Don't leave a stuck error-state supervisor registered — a later
      // startAll would throw "already registered" forever.
      this.supervisors.delete(serverId);
      throw err;
    }
    this.indexTools(serverId, supervisor.getClient());
  }

  async stopAll(): Promise<void> {
    await Promise.all(Array.from(this.supervisors.values()).map((s) => s.stop()));
    this.supervisors.clear();
    this.toolMap.clear();
  }

  list(): RegisteredMcpServer[] {
    return Array.from(this.supervisors.values()).map((sup) => ({
      serverId: sup.serverId,
      status: sup.getClient().getStatus(),
      info: sup.getClient().getServerInfo(),
      tools: sup.getClient().getTools(),
      client: sup.getClient(),
      supervisor: sup,
    }));
  }

  get(serverId: string): RegisteredMcpServer | undefined {
    const sup = this.supervisors.get(serverId);
    if (!sup) return undefined;
    return {
      serverId,
      status: sup.getClient().getStatus(),
      info: sup.getClient().getServerInfo(),
      tools: sup.getClient().getTools(),
      client: sup.getClient(),
      supervisor: sup,
    };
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
    for (const [name, entry] of this.toolMap.entries()) {
      if (entry.serverId === serverId) this.toolMap.delete(name);
    }
    for (const descriptor of client.getTools()) {
      const tool = mcpToolToHelion({ client, descriptor, serverId });
      this.toolMap.set(tool.name, { serverId, tool, descriptor });
    }
  }

  private handleEvent(event: McpEvent): void {
    this.options.onEvent?.(event);
    if (event.type === 'status' && event.status === 'connected') {
      const sup = this.supervisors.get(event.serverId);
      if (sup) this.indexTools(event.serverId, sup.getClient());
    }
  }
}
