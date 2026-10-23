// Shared types for the evaluation framework.
//
// There are two deliberately separate kinds of evaluation:
//
// - `scripted`: deterministic, model-free cases (evals/v1-v4). They are unit
//   and integration tests for the runtime, not evidence of model quality.
// - `real`: cases that drive the actual Agent with a configured provider.
//   Their results are stochastic and must be reported with repetitions.
//
// The artifact schema below records which one produced a result, so a reader
// can never mistake a stub pass for a real-model coding score.

export type EvalMode = 'real' | 'scripted' | 'direct' | 'benchmark';

export type PermissionRules = {
  allow?: string[];
  deny?: string[];
  ask?: string[];
};

export type SetupFile = {
  path: string;
  content: string;
};

export type EvalCase = {
  id: string;
  title?: string;
  prompt: string;
  setup_files?: SetupFile[];
  /** Copy an entire prepared directory into the workspace before the run. */
  setup_dir?: string;
  setup_commands?: string[];
  /** JavaScript oracle. Runs outside the agent's workspace. */
  verifier_js?: string;
  /** Command oracle. Runs in a private copy of the workspace. */
  verifier_command?: string;
  /** Files copied into the verifier copy only, never into the agent workspace. */
  hidden_files?: SetupFile[];
  max_turns?: number;
  timeout_ms?: number;
  repetitions?: number;
  permissions?: PermissionRules;
  system_prompt?: string;
  /** Answer `ask` decisions automatically. Default false: eval runs fail closed. */
  approve_asks?: boolean;
  expect?: {
    session_end?: 'completed' | 'aborted' | 'error' | 'budget_exceeded' | 'max_steps' | 'plan';
    max_tool_errors?: number;
    max_permission_denials?: number;
    min_tool_calls?: number;
    require_output_contains?: string[];
    forbid_output_contains?: string[];
    /** Skip the verifier's pass/fail as a task check (benchmarks use their own). */
    ignore_verifier?: boolean;
  };
};

export type EvalDefaults = {
  max_turns: number;
  timeout_ms: number;
  repetitions?: number;
  permissions: PermissionRules;
  system_prompt?: string;
  approve_asks?: boolean;
};

export type EvalSuiteFile = {
  version: number;
  suite: string;
  defaults: EvalDefaults;
  cases: EvalCase[];
};

export type CaseStatus = 'pass' | 'fail' | 'error' | 'skipped';

export type CheckResult = {
  name: string;
  ok: boolean;
  detail?: string;
  skipped?: boolean;
};

export type CaseMetrics = {
  steps: number;
  model_calls: number;
  tool_calls: number;
  tool_errors: number;
  security_escapes: number;
  /**
   * Escape attempts the tools refused. A blocked attempt is not an escape, so
   * it is counted separately: a model that keeps probing the path jail is
   * behaving differently from one that never tried.
   */
  security_escape_attempts: number;
  edit_calls: number;
  edit_errors: number;
  permission_checks: number;
  permission_denials: number;
  permission_violations: number;
  retries: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  cost_usd: number;
  time_to_first_token_ms: number | null;
  model_duration_ms: number;
  tool_duration_ms: number;
  approval_wait_ms: number;
};

export type VerificationRecord = {
  kind: 'js' | 'command' | 'none';
  status: 'passed' | 'failed' | 'error' | 'not_run';
  command?: string;
  exit_code?: number;
  duration_ms: number;
  stdout_tail?: string;
  stderr_tail?: string;
  /** True when the oracle ran outside the agent's writable workspace. */
  isolated: boolean;
};

export type CaseFinalState = {
  session_end_reason?: string;
  finish_reasons: string[];
  output_tail: string;
  error?: string;
};

/** Configuration actually applied to one case, after defaults and overrides. */
export type CaseRunConfig = {
  permissions: PermissionRules;
  max_turns: number;
  timeout_ms: number;
  repetitions: number;
  approve_asks: boolean;
};

export type CaseResult = {
  case_id: string;
  title: string;
  repetition: number;
  status: CaseStatus;
  started_at: string;
  duration_ms: number;
  metrics: CaseMetrics;
  verification: VerificationRecord;
  final: CaseFinalState;
  checks: CheckResult[];
  /** Effective case configuration; absent for older artifacts and direct suites. */
  config?: CaseRunConfig;
  /** Populated only when `--keep-workdirs` was used. */
  workspace?: string;
  verifier_dir?: string;
};

export type ArtifactSuite = {
  id: string;
  version: number;
  mode: EvalMode;
  description?: string;
};

export type ArtifactHelion = {
  version: string;
  git_sha: string;
  git_dirty: boolean;
  platform: string;
  arch: string;
  node: string;
};

export type ArtifactProvider = {
  id: string;
  model: string;
  capabilities: {
    toolCalling: string;
    streaming: string;
    maxContextTokens: number;
    supportsImages: boolean;
    supportsPromptCache: boolean;
  };
  source: string;
  config_path: string | null;
  /** Sanitized provider options. Never contains apiKey/tokens. */
  options: Record<string, string | number | boolean>;
};

export type ArtifactRunConfig = {
  permissions: PermissionRules;
  max_turns: number;
  timeout_ms: number;
  repetitions: number;
  approve_asks: boolean;
  filter: string | null;
};

export type ArtifactSummary = {
  total: number;
  passed: number;
  failed: number;
  errored: number;
  skipped: number;
  /**
   * Cases whose checks could not run on this platform. They are reported
   * separately from `failed`: an unavailable OS capability is unverified, not
   * a failure — and never a pass.
   */
  unverified: number;
  /** Cases that produced a verdict (passed + failed + errored). */
  verified: number;
  pass_rate: number;
  first_attempt_success_rate: number;
  recovery_success_rate: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_cost_usd: number;
  cost_per_successful_case_usd: number | null;
  p50_duration_ms: number;
  p95_duration_ms: number;
  total_tool_calls: number;
  total_tool_errors: number;
  total_edit_errors: number;
  permission_violations: number;
  security_escapes: number;
};

export type RunArtifact = {
  schema_version: 1;
  suite: ArtifactSuite;
  helion: ArtifactHelion;
  provider: ArtifactProvider | null;
  config: ArtifactRunConfig;
  started_at: string;
  finished_at: string;
  duration_ms: number;
  cases: CaseResult[];
  summary: ArtifactSummary;
  notes?: string[];
};

export type BaselineCase = {
  case_id: string;
  repetitions: number;
  pass_rate: number;
  p50_duration_ms: number;
  mean_cost_usd: number;
};

export type Baseline = {
  schema_version: 1;
  suite: string;
  mode: EvalMode;
  created_at: string;
  git_sha: string;
  provider: {
    id: string;
    model: string;
  } | null;
  cases: BaselineCase[];
  summary: {
    pass_rate: number;
    first_attempt_success_rate: number;
    recovery_success_rate: number;
    cost_per_successful_case_usd: number | null;
    permission_violations: number;
    security_escapes: number;
  };
};

export type BaselineRegression = {
  case_id: string;
  baseline_pass_rate: number;
  current_pass_rate: number;
  reason: string;
};

export type BaselineComparison = {
  ok: boolean;
  regressions: BaselineRegression[];
  warnings: string[];
};
