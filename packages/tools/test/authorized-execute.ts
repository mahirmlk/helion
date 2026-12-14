import {
  type PermissionAction,
  type Tool,
  type ToolContext,
  type ToolResult,
  permissionArgumentsDigest,
} from '@helion/agent-core';

export async function executeAuthorized(
  tool: Tool | undefined,
  args: unknown,
  ctx: ToolContext = {
    cwd: process.cwd(),
    env: process.env as Record<string, string>,
    abortSignal: new AbortController().signal,
    permissions: { check: async () => 'allow' },
  },
): Promise<ToolResult | undefined> {
  if (!tool) return undefined;
  const argsDigest = permissionArgumentsDigest(args);
  let action: PermissionAction;
  if (tool.name === 'bash') {
    const command = (args as { command?: unknown }).command;
    action = {
      kind: 'shell',
      command: typeof command === 'string' ? command : tool.name,
      cwd: ctx.cwd,
      tool: tool.name,
      argsDigest,
    };
  } else {
    const path = (args as { path?: unknown }).path;
    const isWrite = ['write', 'edit', 'update_project_rules'].includes(tool.name);
    const target =
      typeof path === 'string'
        ? path
        : tool.name === 'update_project_rules'
          ? '.helion/rules.md'
          : tool.name;
    action = isWrite
      ? { kind: 'file_write', path: target, tool: tool.name, argsDigest }
      : { kind: 'file_read', path: target, tool: tool.name, argsDigest };
  }
  return tool.execute(args, {
    ...ctx,
    approvedActions: [action],
    authorizeEffect: async () => true,
  });
}
