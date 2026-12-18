export type CommandCategory =
  | 'session'
  | 'model'
  | 'info'
  | 'system'
  | 'edit'
  | 'mcp'
  | 'theme'
  | 'agent'
  | 'context'
  | 'git'
  | 'workspace'
  | 'workflow';

export type CommandSpec = {
  name: string;
  aliases?: string[];
  description: string;
  args?: string;
  category: CommandCategory;
  /** Dispatch must be previewed and explicitly confirmed before any effect. */
  confirmBeforeRun?: boolean;
};

/** True when the declared args are required (`<...>`), not optional (`[...]`). */
export function requiresArguments(spec: CommandSpec): boolean {
  return spec.args?.trim().startsWith('<') === true;
}

/** Commands whose execution mutates state irreversibly enough to require
 *  an explicit confirmation tied to a preview (HELION_TUI.md §2/§6 C31). */
const CONFIRM_COMMANDS: ReadonlySet<string> = new Set(['git-commit', 'clear', 'init']);

export function requiresConfirmation(spec: CommandSpec): boolean {
  return spec.confirmBeforeRun === true || CONFIRM_COMMANDS.has(spec.name);
}

export const COMMANDS: ReadonlyArray<CommandSpec> = [
  // Session
  { name: 'help', description: 'Show keyboard shortcuts and command help', category: 'system' },
  {
    name: 'compact',
    description: 'Show context usage (compaction is automatic)',
    category: 'session',
  },
  {
    name: 'clear',
    description: 'Clear the transcript and start a new session',
    category: 'session',
  },
  { name: 'resume', args: '<id>', description: 'Resume a different session', category: 'session' },
  { name: 'sessions', description: 'List past sessions', category: 'session' },
  { name: 'new', aliases: ['n'], description: 'Start a new session', category: 'session' },
  {
    name: 'rename',
    args: '<title>',
    description: 'Rename the current session',
    category: 'session',
  },
  { name: 'pin', description: 'Pin the current session', category: 'session' },
  { name: 'unpin', description: 'Unpin the current session', category: 'session' },
  { name: 'init', description: 'Generate a project .helion/AGENTS.md', category: 'session' },
  { name: 'share', description: 'Export session as portable tar.gz', category: 'session' },
  {
    name: 'export',
    description: 'Write the transcript to a markdown file',
    category: 'session',
  },

  // Model
  {
    name: 'model',
    aliases: ['m'],
    args: '<name>',
    description: 'Switch model (e.g. claude-3-5-sonnet, ollama:qwen2.5-coder:7b)',
    category: 'model',
  },
  { name: 'models', description: 'List available models', category: 'model' },

  // Agent
  { name: 'stop', description: 'Stop the current agent run', category: 'agent' },
  { name: 'status', description: 'Show current agent status', category: 'agent' },
  {
    name: 'bg',
    args: '<task>',
    description: 'Start a detached background task',
    category: 'agent',
  },
  {
    name: 'attach',
    aliases: ['bg-attach'],
    args: '<id>',
    description: 'Attach to a background session',
    category: 'agent',
  },
  {
    name: 'bg-list',
    aliases: ['bgl'],
    description: 'List background daemon sessions',
    category: 'agent',
  },
  {
    name: 'send',
    args: '<id> <message>',
    description: 'Send a follow-up to a background session',
    category: 'agent',
  },

  // Context
  {
    name: 'context-add',
    aliases: ['ca'],
    args: '<path>',
    description: 'Add a file to context',
    category: 'context',
  },
  {
    name: 'context-remove',
    aliases: ['cr'],
    args: '<path>',
    description: 'Remove file from context',
    category: 'context',
  },
  {
    name: 'context-clear',
    aliases: ['cc'],
    description: 'Clear all context files',
    category: 'context',
  },
  {
    name: 'context-inspect',
    aliases: ['ci'],
    description: 'Show current context size',
    category: 'context',
  },

  // Edit
  { name: 'undo', description: 'Undo the last file edit', category: 'edit' },
  { name: 'redo', description: 'Redo the last undone edit', category: 'edit' },
  { name: 'diff', args: '[path]', description: 'Show the diff of the last edit', category: 'edit' },

  // Git
  { name: 'git-status', description: 'Show git status', category: 'git' },
  { name: 'git-diff', args: '[path]', description: 'Show git diff', category: 'git' },
  { name: 'git-log', description: 'Show recent git log', category: 'git' },
  { name: 'git-commit', args: '<message>', description: 'Stage all and commit', category: 'git' },

  // MCP
  { name: 'mcp', description: 'List loaded MCP servers and their tools', category: 'mcp' },

  // Info
  { name: 'usage', description: 'Show token usage for this session', category: 'info' },
  { name: 'cost', description: 'Show $ spent in this session', category: 'info' },
  {
    name: 'copy',
    args: '[last|tool|user|all]',
    description: 'Copy the last response, tool output, prompt, or transcript',
    category: 'info',
  },

  // Workspace
  {
    name: 'workspace-save',
    aliases: ['ws-save'],
    args: '[name]',
    description: 'Save the current panel layout as a named workspace',
    category: 'workspace',
  },
  {
    name: 'workspace-list',
    aliases: ['ws-list'],
    description: 'List saved workspaces',
    category: 'workspace',
  },
  {
    name: 'workspace-load',
    aliases: ['ws-load'],
    args: '<name>',
    description: 'Load a saved workspace layout',
    category: 'workspace',
  },

  // Workflow
  {
    name: 'workflow',
    args: '<run|list|create>',
    description: 'Run or manage workflows',
    category: 'workflow',
  },
  { name: 'plan', args: '[target]', description: 'Plan a task (plan mode)', category: 'workflow' },
  { name: 'review', args: '[target]', description: 'Review code', category: 'workflow' },
  { name: 'refactor', args: '[target]', description: 'Refactor code', category: 'workflow' },
  { name: 'test', args: '[target]', description: 'Write tests', category: 'workflow' },
  { name: 'fix', args: '[target]', description: 'Fix a bug', category: 'workflow' },
  { name: 'explain', args: '[target]', description: 'Explain code', category: 'workflow' },

  // Theme
  {
    name: 'theme',
    args: '[name]',
    description: 'Switch theme (helion-dark, blackbox-dark, dracula, nord, tokyo-night)',
    category: 'theme',
  },

  // System
  { name: 'doctor', description: 'Run diagnostics', category: 'system' },
  {
    name: 'perf',
    description: 'Show render engine metrics (fps, frames, backend)',
    category: 'system',
  },
  { name: 'exit', aliases: ['quit', 'q'], description: 'Quit (saves session)', category: 'system' },
];

export type ParsedCommand = {
  name: string;
  args: string;
};

export function parseCommand(line: string): ParsedCommand | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('/')) return null;
  const body = trimmed.slice(1);
  const space = body.search(/\s/);
  const name = space === -1 ? body : body.slice(0, space);
  const args = space === -1 ? '' : body.slice(space + 1).trim();
  if (!name) return null;
  return { name: name.toLowerCase(), args };
}

export function findCommand(name: string): CommandSpec | undefined {
  const lower = name.toLowerCase();
  return COMMANDS.find((c) => c.name === lower || c.aliases?.some((a) => a === lower));
}

/**
 * Full ranked match list for a slash prefix, alias-aware, in deterministic
 * order: exact name/alias first, then name-prefix matches in registry
 * order, then alias-prefix matches in registry order (canonical commands
 * already included are not repeated). The list is never truncated here —
 * painting slices it; selection identity is by canonical name.
 */
export function matchCommands(prefix: string): CommandSpec[] {
  const lower = prefix.toLowerCase();
  if (lower.length === 0) return [...COMMANDS];
  const exact = COMMANDS.filter((c) => c.name === lower || c.aliases?.some((a) => a === lower));
  const exactSet = new Set(exact.map((c) => c.name));
  // Ranked deterministically: exact identity first, then alphabetical
  // name-prefix matches, then alphabetical alias-prefix matches. The full
  // list is returned; painting slices it and selection stays by ID.
  const byName = COMMANDS.filter((c) => !exactSet.has(c.name) && c.name.startsWith(lower)).sort(
    (a, b) => a.name.localeCompare(b.name),
  );
  const byNameSet = new Set(byName.map((c) => c.name));
  const byAlias = COMMANDS.filter(
    (c) =>
      !exactSet.has(c.name) &&
      !byNameSet.has(c.name) &&
      c.aliases?.some((a) => a.startsWith(lower)),
  ).sort((a, b) => a.name.localeCompare(b.name));
  return [...exact, ...byName, ...byAlias];
}

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[n]!;
}

/** Closest known command name for an unknown token, for "Try /x" hints. */
export function suggestCommand(token: string): string {
  const lower = token.toLowerCase();
  let best: string | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const c of COMMANDS) {
    for (const candidate of [c.name, ...(c.aliases ?? [])]) {
      const score = editDistance(lower, candidate);
      if (score < bestScore) {
        bestScore = score;
        best = c.name;
      }
    }
  }
  return bestScore <= 3 && best !== undefined ? best : 'help';
}

export function autocomplete(line: string): string | null {
  if (!line.startsWith('/')) return null;
  const body = line.slice(1);
  const space = body.search(/\s/);
  if (space !== -1) return null;
  const prefix = body.toLowerCase();
  const candidates = COMMANDS.filter(
    (c) => c.name.startsWith(prefix) || c.aliases?.some((a) => a.startsWith(prefix)),
  );
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return `/${candidates[0]!.name} `;
  return null;
}

export function helpText(): string {
  const lines: string[] = ['/help — available commands', ''];
  const grouped: Record<string, CommandSpec[]> = {};
  for (const c of COMMANDS) {
    if (!grouped[c.category]) grouped[c.category] = [];
    grouped[c.category]!.push(c);
  }
  const order: CommandCategory[] = [
    'session',
    'model',
    'agent',
    'context',
    'edit',
    'git',
    'mcp',
    'info',
    'workspace',
    'workflow',
    'theme',
    'system',
  ];
  const labels: Record<CommandCategory, string> = {
    session: 'Sessions',
    model: 'Models',
    agent: 'Agents',
    context: 'Context',
    edit: 'Editing',
    git: 'Git',
    mcp: 'MCP',
    info: 'Info',
    workspace: 'Workspace',
    workflow: 'AI Workflow',
    theme: 'Theme',
    system: 'System',
  };
  for (const cat of order) {
    const cmds = grouped[cat];
    if (!cmds) continue;
    lines.push(`[${labels[cat] ?? cat}]`);
    for (const c of cmds) {
      const inv = `/${c.name}${c.args ? ` ${c.args}` : ''}`;
      const pad = inv.padEnd(24);
      lines.push(`  ${pad} ${c.description}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
