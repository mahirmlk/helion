import type { JSONSchema, Tool } from '@helion/agent-core';
import type { McpClient } from './client.js';
import type { McpToolDescriptor, McpToolResult } from './types.js';

export type McpToolAdapterOptions = {
  client: McpClient;
  descriptor: McpToolDescriptor;
  serverId: string;
  toolTimeoutMs?: number;
};

export function mcpToolToHelion(opts: McpToolAdapterOptions): Tool {
  const { client, descriptor, serverId, toolTimeoutMs } = opts;
  const name = formatToolName(serverId, descriptor.name);
  return {
    name,
    description: `[${serverId}] ${descriptor.description || descriptor.name}`,
    parameters: descriptor.inputSchema as JSONSchema,
    tags: ['mcp', `mcp:${serverId}`],
    execute: async (args, _ctx) => {
      const callPromise = client.callTool(descriptor.name, args);
      const result = toolTimeoutMs
        ? await withTimeout(callPromise, toolTimeoutMs, name)
        : await callPromise;
      return stringifyToolResult(result);
    },
  };
}

export function formatToolName(serverId: string, toolName: string): string {
  return `mcp_${serverId}_${toolName}`.replace(/[^a-zA-Z0-9_]/g, '_');
}

export function stringifyToolResult(result: McpToolResult): string {
  if (result.isError) {
    const text = result.content
      .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
      .map((c) => c.text)
      .join('\n');
    throw new Error(text || 'mcp tool returned an error');
  }
  const textParts = result.content
    .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
    .map((c) => c.text);
  const images = result.content.filter((c) => c.type === 'image').length;
  const audios = result.content.filter((c) => c.type === 'audio').length;
  const parts: string[] = [];
  if (textParts.length > 0) parts.push(textParts.join('\n'));
  if (images > 0) parts.push(`[${images} image${images === 1 ? '' : 's'} attached]`);
  if (audios > 0) parts.push(`[${audios} audio${audios === 1 ? '' : 's'} attached]`);
  if (parts.length === 0) return '';
  return parts.join('\n\n');
}

async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`mcp tool "${label}" timed out after ${ms}ms`)),
          ms,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
