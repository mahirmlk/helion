import type { Tool } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import type { Policy } from '@helion/security/policy';
import type { GroundingTracker } from '../grounding.js';
import { type BashToolOptions, createBashTool } from './bash.js';
import { type EditDiagnosticsProvider, type EditToolOptions, createEditTool } from './edit.js';
import { createGlobTool } from './glob.js';
import { createGrepTool } from './grep.js';
import { createReadTool } from './read.js';
import { createVerifyTool } from './verify.js';
import { type FileWriteHook, createWriteTool } from './write.js';

export type BuiltinToolDeps = {
  fs: FileStore;
  bash?: BashToolOptions;
  /**
   * Explicit sandbox policy for the bash tool. When omitted, the policy is
   * resolved per call from the environment via `policyFromEnv()`.
   */
  sandboxPolicy?: Policy;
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
  /**
   * When set, invoked (best-effort) after every successful `write`/`edit`
   * with the path, previous content, and new content — e.g. to journal file
   * snapshots for undo/audit. Never fails the tool call.
   */
  onWrite?: FileWriteHook;
};

export function createBuiltinTools(deps: BuiltinToolDeps): Tool[] {
  const { grounding, editDiagnostics, onWrite, sandboxPolicy } = deps;
  const readOpts = grounding !== undefined ? { grounding } : {};
  const writeOpts = {
    ...(grounding !== undefined ? { grounding } : {}),
    ...(onWrite !== undefined ? { onWrite } : {}),
  };
  const editOpts: EditToolOptions = {
    ...(grounding !== undefined ? { grounding } : {}),
    ...(editDiagnostics !== undefined ? { diagnostics: editDiagnostics } : {}),
    ...(onWrite !== undefined ? { onWrite } : {}),
  };
  return [
    createReadTool(deps.fs, readOpts),
    createWriteTool(deps.fs, writeOpts),
    createEditTool(deps.fs, editOpts),
    createGlobTool(deps.fs),
    createGrepTool(deps.fs),
    createBashTool({ ...(deps.bash ?? {}), ...(sandboxPolicy ? { policy: sandboxPolicy } : {}) }),
    createVerifyTool({ ...(deps.bash ?? {}), ...(sandboxPolicy ? { policy: sandboxPolicy } : {}) }),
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
export { createVerifyTool, VerifyToolParameters, type VerifyToolOptions } from './verify.js';
export {
  isDocumentationPath,
  looksEnvironmentBlocked,
  planVerification,
  runVerification,
  type VerificationExec,
  type VerificationExecResult,
  type VerificationPlan,
  type VerificationPlanEntry,
} from '../verify.js';
