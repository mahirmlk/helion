import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { AgentRules, Tool, ToolContext } from '@helion/agent-core';
import { createReviewTool, createSubagentTool } from '@helion/agent-core';
import { FileStore, GroundingTracker, IgnoreMatcher, defaultIgnoreRules } from '@helion/fs';
import { HookRunner } from '@helion/hooks';
import {
  DefaultServerRegistry,
  type Diagnostic,
  LspManager,
  createLspTools,
  formatDiagnostic,
} from '@helion/lsp';
import { createReachTools } from '@helion/reach';
import { loadSubagents } from '@helion/subagents';
import {
  type EditDiagnosticsProvider,
  createBuiltinTools,
  createUpdateRulesTool,
} from '@helion/tools';
import { loadExtensionContext } from './extensions.js';
import { withHooks } from './hooks.js';
import { loadProjectRules as loadProjectRuleSourceRules } from './project-rules.js';

export type ToolSource =
  | 'file_read'
  | 'file_write'
  | 'shell'
  | 'search'
  | 'edit'
  | 'network'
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
    description: 'Run a shell command (permission-gated, sandbox-policy-checked)',
    source: 'shell',
  },
  {
    name: 'verify',
    description: "Run the project's own typecheck, lint and test scripts and report the outcome",
    source: 'shell',
  },
  { name: 'glob', description: 'List files matching a glob', source: 'search' },
  { name: 'grep', description: 'Search file contents', source: 'search' },
  { name: 'web_read', description: 'Read a public web page', source: 'network' },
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
  // Named subagent definitions (.helion/agents/*.json + plugin agents) are
  // enforced by the subagent tool: tool allow/denylists, prompt additions,
  // and model pins apply when the model spawns by that name.
  const extensions = await loadExtensionContext({ cwd: cwdRoot });
  const subagentRegistry = await loadSubagents(cwdRoot, extensions.pluginSubagentDirs);
  const definitions = new Map(
    subagentRegistry
      .names()
      .map((name) => subagentRegistry.get(name))
      .filter((def): def is NonNullable<typeof def> => def !== undefined)
      .map((def) => [def.name, def] as const),
  );
  const assembled: Tool[] = [
    ...tools,
    ...createReachTools(),
    createUpdateRulesTool(fs, { grounding }),
    createSubagentTool({ tools: subagentTools, definitions }),
    createReviewTool({ tools: reviewTools }),
    ...(lspEnabled ? createLspTools({ manager: lspManager }) : []),
  ];
  return withHooks(assembled, new HookRunner(extensions.hookConfig), cwdRoot);
}

/**
 * Episodic project memory: `.helion/rules.md` first, then the repo's
 * `AGENTS.md` (first found wins).
 *
 * The origin and trust level are preserved — see `lib/project-rules.ts` for
 * why `AGENTS.md` is untrusted — and the rules are placed after the
 * operator's instructions, not before them.
 */
export async function loadProjectRules(cwd: string): Promise<AgentRules | undefined> {
  return loadProjectRuleSourceRules(cwd);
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
  const store = new FileStore(root, matcher, { requireMutationJournal: true });
  activeFileStore = store;
  return store;
}

/**
 * The FileStore the built-in tools were built around, if they were. Surfaces
 * attach the session's mutation journal to it (`setMutationJournal`) once the
 * session exists. Mutations fail closed until that journal is attached.
 */
let activeFileStore: FileStore | undefined;

export function builtInFileStore(): FileStore | undefined {
  return activeFileStore;
}

export type { ToolContext };
