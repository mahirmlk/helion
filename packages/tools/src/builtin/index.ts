import type { Tool } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import type { GroundingTracker } from '../grounding.js';
import { type BashToolOptions, createBashTool } from './bash.js';
import { type EditDiagnosticsProvider, type EditToolOptions, createEditTool } from './edit.js';
import { createGlobTool } from './glob.js';
import { createGrepTool } from './grep.js';
import { createReadTool } from './read.js';
import { createWriteTool } from './write.js';

export type BuiltinToolDeps = {
  fs: FileStore;
  bash?: BashToolOptions;
  /**
   * When set, file mutations are gated by the read-before-write tracker: edits
   * and overwrites are refused (with a reason) until the file was read this
   * session, and stale mtimes force a re-read.
   */
  grounding?: GroundingTracker;
  /**
   * When set, a successful `edit` invokes this provider to surface fresh
   * diagnostics for the newly written content (e.g. from an LSP manager).
   */
  editDiagnostics?: EditDiagnosticsProvider;
};

export function createBuiltinTools(deps: BuiltinToolDeps): Tool[] {
  const { grounding, editDiagnostics } = deps;
  const readOpts = grounding !== undefined ? { grounding } : {};
  const writeOpts = grounding !== undefined ? { grounding } : {};
  const editOpts: EditToolOptions = {
    ...(grounding !== undefined ? { grounding } : {}),
    ...(editDiagnostics !== undefined ? { diagnostics: editDiagnostics } : {}),
  };
  return [
    createReadTool(deps.fs, readOpts),
    createWriteTool(deps.fs, writeOpts),
    createEditTool(deps.fs, editOpts),
    createGlobTool(deps.fs),
    createGrepTool(deps.fs),
    createBashTool(deps.bash ?? {}),
  ];
}

export { createBashTool, BashToolParameters, type BashToolOptions } from './bash.js';
export {
  extractDiagnostics,
  formatDiagnosticsBlock,
  stripAnsi,
} from './bash-diagnostics.js';
export type { ParsedDiagnostic } from './bash-diagnostics.js';
export { createEditTool, EditToolParameters, formatEditResult } from './edit.js';
export type {
  EditDiagnosticsProvider,
  EditToolOptions,
} from './edit.js';
export { createGlobTool, GlobToolParameters } from './glob.js';
export { createGrepTool, GrepToolParameters } from './grep.js';
export { createReadTool, ReadToolParameters } from './read.js';
export {
  createUpdateRulesTool,
  UpdateRulesToolParameters,
  DEFAULT_RULES_PATH,
  type UpdateRulesToolOptions,
} from './rules.js';
export { createWriteTool, WriteToolParameters } from './write.js';
