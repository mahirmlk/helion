export const version = '0.1.0';

export {
  applyTheme,
  loadTheme,
  saveTheme,
  theme,
  themeConfigPath,
  themeRegistry,
  type CliTheme,
} from './theme.js';
export {
  useCliStore,
  type CliState,
  type DisplayMessage,
  type AgentStats,
  type PendingPermission,
} from './state/store.js';
export {
  formatTokens,
  formatCost,
  formatDuration,
  formatRelativeTime,
  truncate,
  indent,
} from './lib/format.js';
export {
  defaultDataDir,
  defaultConfigDir,
  sessionsDir,
  projectHash,
  projectSessionsDir,
  modelsConfigPath,
  permissionsPath,
  permissionsLocalPath,
  pathExists,
} from './lib/paths.js';
export {
  loadModelsConfig,
  defaultModelsConfig,
  resolveEnvInterpolation,
  type ModelsConfigSource,
} from './lib/models-config.js';
export {
  createProvider,
  builtinFactories,
  probeEnvProvider,
  probeOllamaReachable,
  type ProviderFactory,
  type ProviderOptions,
  type ProviderResolution,
} from './lib/provider-factory.js';
export {
  listBuiltInTools,
  listBuiltInToolSpecs,
  loadProjectRules,
  type BuiltInToolSpec,
} from './lib/built-in-tools.js';
export { defaultSystemPrompt, DEFAULT_SYSTEM_PROMPT } from './lib/system-prompt.js';
export { printCompletion } from './lib/completion.js';
export { buildProgram, type ProgramOptions } from './program.js';
export {
  COMMANDS,
  parseCommand,
  findCommand,
  autocomplete,
  helpText,
  type CommandSpec,
  type ParsedCommand,
} from './commands/slash.js';
export {
  runDoctor,
  formatReport,
  type DoctorOptions,
  type DoctorReport,
  type CheckResult,
} from './commands/doctor.js';
export {
  listSessions,
  showSession,
  deleteSession,
  formatSessionsList,
  formatSessionsJson,
} from './commands/sessions.js';
export { runOnce, type RunOptions, type RunResult } from './commands/run.js';
export { Markdown } from './components/markdown.jsx';
export { MessageStream } from './components/message-stream.jsx';
export { ToolCallView } from './components/tool-call.jsx';
export { PermissionPrompt } from './components/permission-prompt.jsx';
export { InputBox, readInputValue, clearInputValue } from './components/input-box.jsx';
export { ChatApp } from './commands/chat.jsx';
export { useAgent, type AgentController, type RunAgentOptions } from './hooks/use-agent.js';
export { resolvePermissionViaUI, type PermissionDecision } from './components/permission-bridge.js';
