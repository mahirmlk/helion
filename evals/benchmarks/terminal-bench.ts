#!/usr/bin/env node
import process from 'node:process';

/**
 * Terminal-Bench is intentionally not runnable in Phase 4.
 *
 * The benchmark executes arbitrary, untrusted task containers/host commands.
 * Helion has a process sandbox for the bash tool, but the Windows backend is
 * process containment only and there is no verified cross-platform task
 * isolation policy for benchmark images. Running it now would violate the
 * Phase 4 cost/safety rule and produce a security result we cannot trust.
 */
export const TERMINAL_BENCH_STATUS = 'deferred' as const;
export const TERMINAL_BENCH_REASON =
  'Terminal-Bench requires verified isolation for untrusted benchmark tasks; Helion does not yet have that on every supported platform.';

function main(): never {
  console.error('[eval:terminal-bench] deferred');
  console.error(TERMINAL_BENCH_REASON);
  console.error(
    'Revisit after shell sandboxing is verified on Windows, macOS, and Linux and a benchmark image policy exists.',
  );
  process.exit(2);
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('terminal-bench.ts')) {
  main();
}
