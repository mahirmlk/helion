import type { ModelProvider, Tool } from '@helion/agent-core';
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
  record?: boolean;
  providerFactory: (modelHint?: string) => Promise<ModelProvider>;
  tools: Tool[];
  systemPrompt: string;
};

export async function runRun(flags: RunFlags): Promise<void> {
  const provider = await flags.providerFactory(flags.model);
  const env = process.env as Record<string, string>;

  if (flags.headless) {
    const code = await runHeadless({
      provider,
      tools: flags.tools,
      systemPrompt: flags.systemPrompt,
      cwd: flags.cwd,
      env,
      initialPrompt: flags.prompt,
      ...(flags.sessionId ? { sessionId: flags.sessionId } : {}),
    });
    process.exitCode = code;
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
