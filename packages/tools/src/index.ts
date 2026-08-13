export {
  ToolRegistry,
  ToolNotFoundError,
  ToolValidationError,
  type RegisteredTool,
  type JSONSchema,
  type Tool,
  type ToolContext,
} from './registry.js';

export { EchoTool, NoArgsTool } from './echo.js';

export { renderToolResult } from './render-result.js';

export { StreamingEditParser, scanObject, type StreamedEditArgs } from './stream-edit.js';

export {
  StreamingEditCoordinator,
  type GhostPreview,
  type StreamEditDelta,
} from './stream-coordinator.js';

export {
  createBuiltinTools,
  createBashTool,
  createEditTool,
  createGlobTool,
  createGrepTool,
  createReadTool,
  createUpdateRulesTool,
  createWriteTool,
  formatEditResult,
  BashToolParameters,
  EditToolParameters,
  GlobToolParameters,
  GrepToolParameters,
  ReadToolParameters,
  UpdateRulesToolParameters,
  WriteToolParameters,
  DEFAULT_RULES_PATH,
  type BashToolOptions,
  type BuiltinToolDeps,
  type EditDiagnosticsProvider,
  type EditToolOptions,
  type UpdateRulesToolOptions,
  extractDiagnostics,
  formatDiagnosticsBlock,
  stripAnsi,
} from './builtin/index.js';
export type { ParsedDiagnostic } from './builtin/index.js';

export {
  GroundingTracker,
  requiresRead,
  recordRead,
  recordWrite,
} from './grounding.js';
export type { TrackedFile, GroundingDiff } from './grounding.js';
