import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { Tool, ToolContext } from '@helion/agent-core';
import { createReviewTool, createSubagentTool } from '@helion/agent-core';
import { FileStore, GroundingTracker, IgnoreMatcher, defaultIgnoreRules } from '@helion/fs';
import {
  DefaultServerRegistry,
  type Diagnostic,
  LspManager,
  createLspTools,
  formatDiagnostic,
} from '@helion/lsp';
import {
  type EditDiagnosticsProvider,
  createBuiltinTools,
  createUpdateRulesTool,
} from '@helion/tools';

export type ToolSource =
  | 'file_read'
  | 'file_write'
  | 'shell'
  | 'search'
  | 'edit'
  | 'subagent'
  | 'lsp';

export type BuiltInToolSpec = {
  name: string;
  description: string;
  source: ToolSource;
  enabled: boolean;
};

const TOOL_SPECS: ReadonlyArray<{
  name: string;
  description: string;
  source: ToolSource;
}> = [
  { name: 'read', description: 'Read a file from the project', source: 'file_read' },
  { name: 'write', description: 'Write content to a file', source: 'file_write' },
  {
    name: 'edit',
    description: 'Apply a search/replace edit to a file',
    source: 'edit',
  },
  {
    name: 'bash',
    description: 'Run a shell command (permission-gated, runs unsandboxed as your user)',
    source: 'shell',
  },
  { name: 'glob', description: 'List files matching a glob', source: 'search' },
  { name: 'grep', description: 'Search file contents', source: 'search' },
  {
    name: 'subagent',
    description: 'Spawn an isolated subagent with a fresh context for a focused task',
    source: 'subagent',
  },
  {
    name: 'review',
    description: 'Spawn a reviewer subagent in a fresh context to verify a change',
    source: 'subagent',
  },
  {
    name: 'lsp_diagnostics',
    description: 'Return compiler/language-server diagnostics for a file',
    source: 'lsp',
  },
  {
    name: 'update_project_rules',
    description: 'Persist a project convention to .helion/rules.md so future sessions obey it',
    source: 'file_write',
  },
  {
    name: 'lsp_definition',
    description: 'Find the definition of a symbol at a location in a file',
    source: 'lsp',
  },
  {
    name: 'lsp_references',
    description: 'Find all references to a symbol at a location in a file',
    source: 'lsp',
  },
];

export type ListBuiltInToolsOptions = {
  cwd: string;
  env: Readonly<Record<string, string>>;
};

const LSP_DISABLED_ENV = 'HELION_LSP_DISABLED';

export async function listBuiltInTools(opts: ListBuiltInToolsOptions): Promise<Tool[]> {
  const cwdRoot = path.resolve(opts.cwd);
  const fs = await buildFileStore(cwdRoot);
  const grounding = new GroundingTracker(cwdRoot);
  const lspEnabled = opts.env[LSP_DISABLED_ENV] === undefined;
  const lspManager = new LspManager({
    cwd: path.resolve(opts.cwd),
    env: opts.env,
    registry: new DefaultServerRegistry(),
    enabled: lspEnabled,
  });
  const editDiagnostics: EditDiagnosticsProvider = async (file, newContent): Promise<string> => {
    if (!lspEnabled) return '';
    const abs = path.resolve(cwdRoot, file);
    try {
      await lspManager.updateDocument(abs, newContent);
      const diags: Diagnostic[] = await lspManager.diagnostics(abs);
      if (diags.length === 0) return '';
      return diags.map((d) => `${file}: ${formatDiagnostic(d)}`).join('\n');
    } catch (err) {
      return `error running language server: ${err instanceof Error ? err.message : String(err)}`;
    }
  };
  const tools = createBuiltinTools({ fs, grounding, editDiagnostics });
  const byName = new Map(tools.map((t) => [t.name, t] as const));
  const subagentTools = ['read', 'glob', 'grep', 'bash']
    .map((n) => byName.get(n))
    .filter((t): t is Tool => t !== undefined);
  const reviewTools = ['read', 'glob', 'grep']
    .map((n) => byName.get(n))
    .filter((t): t is Tool => t !== undefined);
  return [
    ...tools,
    createUpdateRulesTool(fs),
    createSubagentTool({ tools: subagentTools }),
    createReviewTool({ tools: reviewTools }),
    ...(lspEnabled ? createLspTools({ manager: lspManager }) : []),
  ];
}

/**
 * Episodic project memory: `.helion/rules.md` first, then the repo's
 * `AGENTS.md` (first found wins). Returned text is placed at the top of the
 * system prompt so persistent conventions lead every session.
 */
export async function loadProjectRules(cwd: string): Promise<string | undefined> {
  const root = path.resolve(cwd);
  const candidates = ['.helion/rules.md', 'AGENTS.md'];
  for (const rel of candidates) {
    const abs = path.join(root, rel);
    try {
      const content = await fsp.readFile(abs, 'utf8');
      const trimmed = content.trim();
      if (trimmed.length > 0) return trimmed;
    } catch {
      // not present — try the next candidate
    }
  }
  return undefined;
}

export function listBuiltInToolSpecs(): BuiltInToolSpec[] {
  return TOOL_SPECS.map((s) => ({ ...s, enabled: true }));
}

async function buildFileStore(cwd: string): Promise<FileStore> {
  const root = path.resolve(cwd);
  const matcher = await IgnoreMatcher.fromProject(root);
  matcher.add(defaultIgnoreRules());
  await fsp.access(root).catch(() => {
    // cwd missing is non-fatal; tools will report errors when invoked.
  });
  return new FileStore(root, matcher);
}

export type { ToolContext };
