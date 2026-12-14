// The verification tool: run the project's own checks and report what
// they showed.
//
// The commands are the project's, not the model's: they come from the
// project's scripts. The tool plans them through `planPermissionActions`, so
// the agent asks for each command before anything runs — the call's arguments
// do not name what is about to run, and a prompt that cannot say what it is
// asking for is not a real decision.

import {
  type JSONSchema,
  type PermissionAction,
  type Tool,
  type ToolContext,
  type VerificationResult,
  errorResult,
} from '@helion/agent-core';
import { type Policy, policyFromEnv } from '@helion/security/policy';
import {
  type SandboxPlan,
  detectSandboxBackend,
  exec,
  pathDirectories,
  planSandbox,
} from '@helion/shell';
import { assertNotAborted } from '../grounding.js';
import { type VerificationPlan, planVerification, runVerification } from '../verify.js';

export const VerifyToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    timeout_ms: {
      type: 'integer',
      minimum: 1_000,
      maximum: 600_000,
      description: 'How long each check may take (clamped to 1s–10min). Default 120s.',
    },
  },
  additionalProperties: false,
};

export type VerifyToolOptions = {
  defaultTimeoutMs?: number;
  /** Explicit sandbox policy. Resolved per call from the environment when omitted. */
  policy?: Policy;
  /** Where the Windows sandbox helper lives. */
  sandboxHelperPath?: string;
};

const DEFAULT_TIMEOUT_MS = 120_000;

export function createVerifyTool(options: VerifyToolOptions = {}): Tool {
  const defaultTimeout = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  // The changed-path record belongs to the run, not to the model. Using it
  // here means a model cannot skip the test suite by claiming a code change
  // was documentation.
  const planFor = (ctx: ToolContext): Promise<VerificationPlan> =>
    planVerification({
      cwd: ctx.cwd,
      ...(ctx.changedPaths && ctx.changedPaths.length > 0
        ? { changedPaths: ctx.changedPaths }
        : {}),
    });

  return {
    name: 'verify',
    description:
      "Run the project's own checks — its typecheck, lint and test scripts — and report what each of them showed. " +
      'Use it after changing code: the result says whether the change is verified, and a failing check says why.',
    parameters: VerifyToolParameters,
    tags: ['shell', 'verification'],
    authorizeEffectAtExecution: true,
    planPermissionActions: async (_args, ctx) => {
      const plan = await planFor(ctx);
      return plan.checks.map(
        (check): PermissionAction => ({
          kind: 'shell',
          command: check.command,
          cwd: ctx.cwd,
          tool: 'verify',
        }),
      );
    },
    execute: async (args, ctx) => {
      assertNotAborted(ctx);
      const { timeout_ms } = args as { timeout_ms?: number };
      const timeoutMs = Math.min(600_000, Math.max(1_000, timeout_ms ?? defaultTimeout));

      let policy: Policy;
      try {
        policy = options.policy ?? policyFromEnv();
      } catch (err) {
        return errorResult(
          `Denied by policy: ${err instanceof Error ? err.message : String(err)}`,
          'E_POLICY_LOAD',
        );
      }

      const plan = await planFor(ctx);
      // The agent approved a specific list of commands. Run only those: the
      // project's scripts can change between the approval and the execution.
      const approved = ctx.approvedActions;
      const checks =
        approved === undefined
          ? plan.checks
          : plan.checks.filter((check) =>
              approved.some(
                (action) => action.kind === 'shell' && action.command === check.command,
              ),
            );
      const attemptedBackend =
        detectSandboxBackend(policy, process.platform) ?? 'auto';
      if (checks.length === 0) {
        const result: VerificationResult = {
          status: 'tests_not_run',
          checks: [],
          startedAt: Date.now(),
          finishedAt: Date.now(),
        };
        return {
          type: 'json',
          data: result,
          meta: { backend: attemptedBackend, phase: 'exited' },
        };
      }
      let observedBackend: string = attemptedBackend;

      const result = await runVerification({
        plan: { ...plan, checks },
        exec: async (command) => {
          const action = ctx.approvedActions?.find(
            (candidate) =>
              candidate.kind === 'shell' &&
              candidate.command === command &&
              candidate.cwd === ctx.cwd,
          );
          let sandbox: SandboxPlan;
          try {
            sandbox = planSandbox({
              policy,
              root: ctx.cwd,
              command,
              toolPaths: pathDirectories(ctx.env as NodeJS.ProcessEnv),
              ...(options.sandboxHelperPath !== undefined
                ? { helperPath: options.sandboxHelperPath }
                : {}),
            });
          } catch (err) {
            return {
              exitCode: null,
              stdout: '',
              stderr: `E_SANDBOX_SETUP: ${err instanceof Error ? err.message : String(err)}`,
              durationMs: 0,
              blocked: true,
            };
          }
          observedBackend = sandbox.backend;
          if (!action || !ctx.authorizeEffect || !(await ctx.authorizeEffect(action))) {
            return {
              exitCode: null,
              stdout: '',
              stderr: 'authorization expired or was revoked before the command started',
              durationMs: 0,
              blocked: true,
            };
          }
          const ran = await exec(command, {
            cwd: ctx.cwd,
            env: ctx.env,
            timeoutMs,
            signal: ctx.abortSignal,
            sandbox,
          });
          if (ran.spawnError !== undefined) {
            return {
              exitCode: null,
              stdout: '',
              stderr: `E_SANDBOX_SETUP: ${ran.spawnError}`,
              durationMs: ran.durationMs,
              blocked: true,
            };
          }
          return {
            exitCode: ran.exitCode,
            stdout: ran.stdout,
            stderr: ran.stderr,
            durationMs: ran.durationMs,
            timedOut: ran.timedOut,
          };
        },
      });

      return {
        type: 'json',
        data: result,
        meta: {
          backend: observedBackend,
          phase: result.checks.some((check) =>
            check.summary.startsWith('E_SANDBOX_SETUP:'),
          )
            ? 'spawn_failed'
            : result.checks.some((check) => check.summary.startsWith('E_TOOL_TIMEOUT:'))
              ? 'timeout'
              : 'exited',
        },
      };
    },
  };
}
