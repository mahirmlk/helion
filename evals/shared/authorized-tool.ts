import path from 'node:path';
import {
  ActionAuthorizationLedger,
  type PermissionAction,
  type Tool,
  type ToolContext,
  permissionArgumentsDigest,
} from '@helion/agent-core';
import { isSensitivePath } from '@helion/security';

export async function executeAuthorizedTool(
  tool: Tool,
  args: unknown,
  context: ToolContext,
  runId: string,
) {
  const actions = tool.planPermissionActions
    ? await tool.planPermissionActions(args, context)
    : [toolCallToAction(tool, args, context.cwd)];
  for (const action of actions) {
    const decision = await context.permissions.check(action);
    if (decision !== 'allow') {
      throw new Error(`permission ${decision} for ${tool.name}`);
    }
  }

  const ledger = new ActionAuthorizationLedger(
    path.resolve(context.cwd),
    runId,
    () => context.permissions.policyVersion?.() ?? 'eval-run',
  );
  for (const action of actions) ledger.issue(action, 'once');
  const authorizedContext: ToolContext = {
    ...context,
    approvedActions: actions,
    authorizeEffect: async (action) => ledger.consumeNext(action),
  };
  try {
    return await tool.execute(args, authorizedContext);
  } finally {
    ledger.revokeAll();
  }
}

function toolCallToAction(tool: Tool, args: unknown, cwd: string): PermissionAction {
  const record = typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {};
  const stringArg = (key: string): string | undefined =>
    typeof record[key] === 'string' ? (record[key] as string) : undefined;
  const name = tool.name.toLowerCase();
  const toolName = tool.name;
  const origin = tool.origin;
  const source = tool.source;
  const argsDigest = permissionArgumentsDigest(args);
  if (['read', 'glob', 'grep'].includes(name)) {
    const target = stringArg('path') ?? tool.name;
    return {
      kind: 'file_read',
      path: target,
      tool: toolName,
      ...(origin ? { origin } : {}),
      ...(isSensitivePath(relativeTo(cwd, target)) ? { sensitive: true } : {}),
      argsDigest,
    };
  }
  if (['write', 'edit', 'update_project_rules'].includes(name)) {
    const target =
      stringArg('path') ?? (name === 'update_project_rules' ? '.helion/rules.md' : tool.name);
    return {
      kind: 'file_write',
      path: target,
      tool: toolName,
      ...(origin ? { origin } : {}),
      ...(isSensitivePath(relativeTo(cwd, target)) ? { sensitive: true } : {}),
      argsDigest,
    };
  }
  if (name === 'bash' || name === 'verify') {
    return {
      kind: 'shell',
      command: stringArg('command') ?? tool.name,
      cwd,
      tool: toolName,
      ...(origin ? { origin } : {}),
      argsDigest,
    };
  }
  if (['web_fetch', 'web_search', 'network'].includes(name)) {
    return {
      kind: 'network',
      url: stringArg('url') ?? tool.name,
      tool: toolName,
      ...(origin ? { origin } : {}),
      argsDigest,
    };
  }
  if (name === 'subagent') {
    return {
      kind: 'subagent',
      task: stringArg('task') ?? stringArg('target') ?? '',
      tool: toolName,
      ...(origin ? { origin } : {}),
      argsDigest,
    };
  }
  return {
    kind: 'other',
    tool: toolName,
    ...(origin ? { origin } : {}),
    ...(source ? { source } : {}),
    args,
    argsDigest,
  };
}

function relativeTo(cwd: string, target: string): string {
  if (!target.includes('/') && !target.includes('\\')) return target;
  const relative = path.relative(cwd, path.resolve(cwd, target));
  return relative || '.';
}
