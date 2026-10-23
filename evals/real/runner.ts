#!/usr/bin/env node
import path from 'node:path';
import process from 'node:process';
import { parseArgs, stringArg } from '../framework/args.js';
import { repoRoot } from '../framework/git.js';
import { buildEvalProvider } from '../framework/provider.js';
import { runModelSuite } from '../framework/suite.js';

const DEFAULT_SYSTEM_PROMPT = [
  'You are Helion, a coding agent being evaluated on a real repository task.',
  'Work only inside the workspace. Use read/glob/grep to inspect, write/edit to change files,',
  'and bash or verify to run checks. Never claim a check passed without tool output showing it.',
  'When the task is complete, finish with a short factual summary.',
].join('\n');

async function main(): Promise<void> {
  const args = parseArgs();
  const code = await runModelSuite(
    {
      suiteId: 'real',
      suiteFile: path.join(repoRoot, 'evals', 'real', 'cases.yaml'),
      description: 'real-model coding evaluation suite',
      defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
      buildProvider: (parsed) =>
        buildEvalProvider({
          ...(stringArg(parsed, 'model') !== undefined
            ? { model: stringArg(parsed, 'model') as string }
            : {}),
          ...(stringArg(parsed, 'provider') !== undefined
            ? { provider: stringArg(parsed, 'provider') as string }
            : {}),
          ...(stringArg(parsed, 'config') !== undefined
            ? { config: stringArg(parsed, 'config') as string }
            : {}),
        }),
    },
    args,
  );
  process.exit(code);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[eval:real] ${message}`);
  console.error(
    'Configure a provider in .helion/models.yaml (or pass --model/--provider/--config). ' +
      'Real-model runs may incur provider costs and are never started automatically.',
  );
  process.exit(2);
});
