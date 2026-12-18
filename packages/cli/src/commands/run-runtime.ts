import type { ModelProvider, PermissionEngine, Tool } from '@helion/agent-core';
import { PermissionLocalStore, PersistentPermissionEngine } from '@helion/permissions';
import { SessionStore } from '@helion/sessions';
import { defaultConfigDir, ensureProjectSessionsDir } from '../lib/paths.js';
import { loadRuntimePermissions } from '../lib/permissions.js';
import { StreamPainter } from '../render/stream-painter.js';
import { runHeadless } from './headless.js';
import { runOnce } from './run.js';

export type RunFlags = {
  /**
   * The initial prompt. Optional in `--headless` mode, where the prompt
   * arrives over stdio/IPC instead. Required for every other mode.
   */
  prompt?: string;
  model?: string;
  cwd: string;
  system?: string;
  sessionId?: string;
  persist?: boolean;
  plan?: boolean;
  headless?: boolean;
  /** The data directory the session store lives in. */
  dataDir?: string;
  /**
   * When set with `headless`, serve AgentEvents over a Unix domain socket /
   * Named Pipe at this path instead of stdio JSON-lines.
   */
  ipc?: string;
  record?: boolean;
  /** Stream output directly to the terminal buffer, bypassing React/Ink. */
  stream?: boolean;
  /** An explicit permissions config file (`--permissions <path>`). */
  permissionsPath?: string;
  providerFactory: (modelHint?: string) => Promise<ModelProvider | null>;
  tools: Tool[];
  systemPrompt: string;
};

export const MISSING_PROMPT_ERROR = "error: required option '-p, --prompt <text>' not specified";

/**
 * `--prompt` is required for every mode except `--headless`, where the prompt
 * is delivered over the transport (stdio JSON-lines or the IPC socket).
 * Commander can no longer enforce this with `requiredOption`, so the check
 * lives here and reproduces the same error text and exit code.
 *
 * Returns the prompt to use, or `null` when the invocation is invalid (the
 * error has already been reported and `process.exitCode` set).
 */
export function resolveRunPrompt(flags: Pick<RunFlags, 'prompt' | 'headless'>): string | null {
  const prompt = flags.prompt ?? '';
  if (!flags.headless && prompt.length === 0) {
    process.stderr.write(`${MISSING_PROMPT_ERROR}\n`);
    process.exitCode = 1;
    return null;
  }
  return prompt;
}

export async function runRun(flags: RunFlags): Promise<void> {
  const prompt = resolveRunPrompt(flags);
  if (prompt === null) return;

  // The permission rules that apply to this run. A malformed config is a
  // hard error: the operator would otherwise believe their rules are in
  // force when they are not.
  let permissions: PermissionEngine;
  try {
    const loaded = await loadRuntimePermissions({
      cwd: flags.cwd,
      ...(flags.permissionsPath !== undefined ? { explicitPath: flags.permissionsPath } : {}),
    });
    permissions = new PersistentPermissionEngine(
      loaded.rules,
      PermissionLocalStore.forProject(flags.cwd, defaultConfigDir()),
      loaded.hasConfiguredDefault ? loaded.defaultDecision : undefined,
    );
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
    return;
  }

  const provider = await flags.providerFactory(flags.model);
  const env = process.env as Record<string, string>;

  if (!provider) {
    process.stderr.write(
      'No provider configured. Run `helion connect` or set ANTHROPIC_API_KEY environment variable.\n',
    );
    process.exitCode = 1;
    return;
  }

  // The headless surface (the Desktop's sidecar) gets the same project rules
  // and repository map the interactive CLI does, so the model's context does
  // not depend on which surface the user typed into.
  const { loadProjectRules } = await import('../lib/built-in-tools.js');
  const { repoMapFor } = await import('../lib/retrieval.js');
  const rules = await loadProjectRules(flags.cwd).catch(() => undefined);
  const repoMap = (await repoMapFor(flags.cwd).catch(() => null)) ?? undefined;

  // Every run gets a session id for its durable mutation journal and audit
  // records. Only `--persist` stores the conversation transcript.
  let sessionId = flags.sessionId;
  if (!sessionId) {
    sessionId = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    process.stderr.write(`helion: session ${sessionId}\n`);
  }

  if (flags.headless) {
    // The sidecar keeps the conversation between turns in the session store,
    // so the model sees the previous assistant and tool messages — and the
    // transcript survives a restart.
    const sessionId = flags.sessionId ?? `sess_${Date.now().toString(36)}`;
    // The session store is optional for a headless run. When its directory
    // cannot be created the run still has to work: the conversation
    // continues, it is just not persisted. Refusing to start would take the
    // whole Desktop app down over a directory.
    let store: SessionStore | undefined;
    try {
      const candidate = new SessionStore(ensureProjectSessionsDir(flags.cwd, flags.dataDir));
      await candidate.init();
      store = candidate;
      if (store.usedFallbackDir) {
        // The sessions are not where the user expects them to be. Say so:
        // a session that lives somewhere else is a session that will not be
        // there next time.
        process.stderr.write(
          `helion: the session directory is not writable, so sessions are kept in ${store.dir}\n`,
        );
      }
      const existing = await store.load(sessionId);
      if (!existing) {
        await store.create({ id: sessionId, cwd: flags.cwd, model: provider.model });
      }
    } catch (err) {
      process.stderr.write(
        `helion: sessions cannot be persisted (${err instanceof Error ? err.message : String(err)})\n`,
      );
      store = undefined;
    }
    try {
      const code = await runHeadless({
        provider,
        providerFactory: flags.providerFactory,
        tools: flags.tools,
        systemPrompt: flags.systemPrompt,
        ...(rules ? { rules } : {}),
        ...(repoMap ? { repoMap } : {}),
        cwd: flags.cwd,
        env,
        initialPrompt: prompt,
        permissions,
        ...(store ? { sessionStore: store } : {}),
        sessionId,
        ...(flags.plan !== undefined ? { plan: flags.plan } : {}),
        ...(flags.ipc ? { ipc: flags.ipc } : {}),
      });
      process.exitCode = code;
      return;
    } finally {
      await store?.close();
    }
  }

  if (flags.stream) {
    const painter = new StreamPainter();
    painter.start();
    const result = await runOnce({
      prompt,
      provider,
      tools: flags.tools,
      systemPrompt: flags.systemPrompt,
      cwd: flags.cwd,
      env,
      permissions,
      ...(sessionId ? { sessionId } : {}),
      persist: !!flags.persist,
      ...(flags.plan !== undefined ? { plan: flags.plan } : {}),
      ...(flags.record ? { record: true } : {}),
      onEvent: (ev) => painter.onEvent(ev),
    });
    painter.stop();
    if (result.planSteps.length > 0) {
      process.stdout.write('\nPlan:\n');
      for (const step of result.planSteps) {
        process.stdout.write(
          `  - ${step.tool}(${JSON.stringify(step.args)})${step.rationale ? ` — ${step.rationale}` : ''}\n`,
        );
      }
    }
    if (result.reason === 'error') {
      process.exitCode = 1;
    }
    return;
  }

  const result = await runOnce({
    prompt,
    provider,
    tools: flags.tools,
    systemPrompt: flags.systemPrompt,
    cwd: flags.cwd,
    env,
    permissions,
    ...(sessionId ? { sessionId } : {}),
    persist: !!flags.persist,
    ...(flags.plan !== undefined ? { plan: flags.plan } : {}),
    ...(flags.record ? { record: true } : {}),
  });
  if (result.planSteps.length > 0) {
    process.stdout.write('Plan:\n');
    for (const step of result.planSteps) {
      process.stdout.write(
        `  - ${step.tool}(${JSON.stringify(step.args)})${step.rationale ? ` — ${step.rationale}` : ''}\n`,
      );
    }
  } else {
    process.stdout.write(`${result.finalText}\n`);
  }
  if (result.reason === 'error') {
    process.exitCode = 1;
  }
}
