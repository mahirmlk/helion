import type { JSONSchema, Tool, ToolResult } from '@helion/agent-core';
import {
  errorResult,
  permissionActionDigest,
  permissionArgumentsDigest,
  textResult,
} from '@helion/agent-core';
import type { McpClient } from './client.js';
import type { McpContent, McpToolDescriptor, McpToolResult } from './types.js';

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
    // The origin travels with the tool so the permission engine, the approval
    // prompt and the audit record can tell an MCP tool from a built-in. The
    // tool name is prefixed with the server id, so a server-wide rule
    // (`mcp_github_*`) covers every tool that server exposes.
    origin: 'mcp',
    source: serverId,
    authorizeEffectAtExecution: true,
    execute: async (args, ctx) => {
      const actualAction = {
        kind: 'other' as const,
        tool: name,
        origin: 'mcp' as const,
        source: serverId,
        args,
        argsDigest: permissionArgumentsDigest(args),
      };
      const approved = ctx.approvedActions?.find(
        (action) =>
          action.kind === 'other' &&
          action.tool === name &&
          action.source === serverId &&
          permissionActionDigest(action) === permissionActionDigest(actualAction),
      );
      if (
        ctx.approvedActions !== undefined &&
        (!approved || !ctx.authorizeEffect || !(await ctx.authorizeEffect(approved)))
      ) {
        return errorResult('authorization expired or was revoked before the MCP call');
      }
      // The timeout is routed through the SDK's request options so the
      // underlying request is actually canceled — a bare Promise.race would
      // return control while the server-side side effect kept running.
      // The run's abort signal is passed through for the same reason: an
      // aborted run must cancel the MCP call, not abandon it.
      const result = await client.callTool(descriptor.name, args, toolTimeoutMs, ctx?.abortSignal);
      return toToolResult(result);
    },
  };
}

export function formatToolName(serverId: string, toolName: string): string {
  return `mcp_${serverId}_${toolName}`.replace(/[^a-zA-Z0-9_]/g, '_');
}

/**
 * Maps an MCP `CallToolResult` into the agent-core `ToolResult` union. Errors
 * become structured `error` results; a lone image becomes a structured `image`
 * result the UI can render directly; anything else is flattened text.
 */
export function toToolResult(result: McpToolResult): ToolResult {
  const text = formatMcpToolResult(result);
  if (result.isError) return errorResult(text || 'mcp tool returned an error');
  const images = result.content.filter(
    (c): c is Extract<McpContent, { type: 'image' }> => c.type === 'image',
  );
  if (images.length === 1 && result.content.length === 1) {
    return { type: 'image', base64: images[0]!.data, mime_type: images[0]!.mimeType };
  }
  return textResult(text);
}

export function formatMcpToolResult(result: McpToolResult): string {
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
