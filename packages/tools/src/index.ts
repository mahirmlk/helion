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
  createWriteTool,
  BashToolParameters,
  EditToolParameters,
  GlobToolParameters,
  GrepToolParameters,
  ReadToolParameters,
  WriteToolParameters,
  type BashToolOptions,
  type BuiltinToolDeps,
} from './builtin/index.js';
