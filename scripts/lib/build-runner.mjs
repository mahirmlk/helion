// Executes the Bun build.
//
// This runs as a subprocess, from a working directory that is not the
// repository root — see `scripts/lib/build.mjs` for why that matters.
//
// Usage: bun build-runner.mjs '<json args>'

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = JSON.parse(process.argv[2] ?? '{}');

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const STUB_PATH = join(REPO_ROOT, 'scripts', 'stubs', 'react-devtools-core.ts');

const result = await Bun.build({
  root: REPO_ROOT,
  entrypoints: [args.entry],
  compile: {
    target: args.target,
    outfile: args.outfile,
  },
  minify: args.minify === true,
  sourcemap: args.sourcemap === true ? 'linked' : 'none',
  define: args.define ?? {},
  plugins: [
    {
      name: 'helion-build-stubs',
      setup(build) {
        build.onResolve({ filter: /^react-devtools-core$/ }, () => ({
          path: STUB_PATH,
          namespace: 'file',
        }));
      },
    },
  ],
});

if (!result.success) {
  for (const log of result.logs) {
    console.error(String(log));
  }
  process.exit(1);
}
if (!existsSync(args.outfile)) {
  console.error(`binary missing after build: ${args.outfile}`);
  process.exit(1);
}
