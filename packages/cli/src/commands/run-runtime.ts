import type { ModelProvider, Tool } from '@helion/agent-core';
import { StreamPainter } from '../render/stream-painter.js';
import { runHeadless } from './headless.js';
import { runOnce } from './run.js';

export type RunFlags = {
  prompt: string;
  model?: string;
  cwd: string;
  system?: string;
  sessionId?: string;
  persist?: boolean;
  plan?: boolean;
  headless?: boolean;
  /**
   * When set with `headless`, serve AgentEvents over a Unix domain socket /
   * Named Pipe at this path instead of stdio JSON-lines.
   */
  ipc?: string;
  record?: boolean;
  /** Stream output directly to the terminal buffer, bypassing React/Ink. */
  stream?: boolean;
  providerFactory: (modelHint?: string) => Promise<ModelProvider | null>;
  tools: Tool[];
  systemPrompt: string;
};

export async function runRun(flags: RunFlags): Promise<void> {
  const provider = await flags.providerFactory(flags.model);
  const env = process.env as Record<string, string>;

  if (!provider) {
    process.stderr.write(
      'No provider configured. Run `helion connect` or set ANTHROPIC_API_KEY environment variable.\n',
    );
    process.exitCode = 1;
    return;
  }

  if (flags.headless) {
    const code = await runHeadless({
      provider,
      providerFactory: flags.providerFactory,
      tools: flags.tools,
      systemPrompt: flags.systemPrompt,
      cwd: flags.cwd,
      env,
      initialPrompt: flags.prompt,
      ...(flags.sessionId ? { sessionId: flags.sessionId } : {}),
      ...(flags.ipc ? { ipc: flags.ipc } : {}),
    });
    process.exitCode = code;
    return;
  }

  if (flags.stream) {
    const painter = new StreamPainter();
    painter.start();
    const result = await runOnce({
      prompt: flags.prompt,
      provider,
      tools: flags.tools,
      systemPrompt: flags.systemPrompt,
      cwd: flags.cwd,
      env,
      ...(flags.sessionId ? { sessionId: flags.sessionId } : {}),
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
    prompt: flags.prompt,
    provider,
    tools: flags.tools,
    systemPrompt: flags.systemPrompt,
    cwd: flags.cwd,
    env,
    ...(flags.sessionId ? { sessionId: flags.sessionId } : {}),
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
