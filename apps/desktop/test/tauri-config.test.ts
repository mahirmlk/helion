import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const desktopDir = join(repoRoot, 'apps', 'desktop');

type PackageJson = { scripts?: Record<string, string> };

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Tauri runs `beforeDevCommand` and `beforeBuildCommand` in the *frontend
 * directory* — the directory it resolved the app from, which is the one
 * holding `package.json`. For this app that is `apps/desktop`.
 *
 * So every script the hooks name has to exist in `apps/desktop/package.json`.
 * The previous hooks named `bun run --cwd apps/desktop …`, which resolves to
 * `apps/desktop/apps/desktop` when Tauri runs them, and the build hook did
 * not build the sidecar at all — so `tauri build` produced a bundle whose
 * `externalBin` was missing, and the dev hook never started Vite.
 */
describe('the Tauri build configuration', () => {
  const config = readJson(join(desktopDir, 'src-tauri', 'tauri.conf.json')) as {
    build?: {
      beforeDevCommand?: string;
      beforeBuildCommand?: string | { script?: string; cwd?: string };
    };
    bundle?: { externalBin?: string[] };
  };
  const desktopPkg = readJson(join(desktopDir, 'package.json')) as PackageJson;
  const scripts = desktopPkg.scripts ?? {};

  function scriptNames(command: string | undefined): string[] {
    if (!command) return [];
    return [...command.matchAll(/\bbun\s+run\s+([\w:-]+)/g)].map((m) => m[1] ?? '');
  }

  it('names scripts that exist in the desktop package', () => {
    const buildHook = config.build?.beforeBuildCommand;
    const named = [
      ...scriptNames(config.build?.beforeDevCommand),
      ...scriptNames(typeof buildHook === 'string' ? buildHook : (buildHook?.script ?? '')),
    ];
    expect(named.length).toBeGreaterThan(0);
    for (const name of named) {
      expect(Object.keys(scripts), `apps/desktop/package.json has no "${name}" script`).toContain(
        name,
      );
    }
  });

  it('builds the sidecar before the bundle', () => {
    // The bundle ships the sidecar as an external binary. Without the
    // sidecar build in the hook, `tauri build` has nothing to ship. The
    // hook may either name the desktop `build:sidecar` script directly or
    // delegate to scripts/build-desktop.mjs, which runs it first.
    expect(config.bundle?.externalBin).toContain('bin/helion');
    const hook = config.build?.beforeBuildCommand;
    const hookText = typeof hook === 'string' ? hook : (hook?.script ?? '');
    if (hookText.includes('build-desktop.mjs')) {
      const prep = readFileSync(join(repoRoot, 'scripts', 'build-desktop.mjs'), 'utf8');
      expect(prep).toContain('build:sidecar');
    } else {
      expect(hookText).toContain('build:sidecar');
    }
  });

  it('runs the desktop build from the desktop package, not from a nested path', () => {
    // `--cwd apps/desktop` only resolves when the command runs at the
    // repository root; Tauri runs the hooks in `apps/desktop`.
    const buildHook = config.build?.beforeBuildCommand;
    const buildText = typeof buildHook === 'string' ? buildHook : (buildHook?.script ?? '');
    const hook = `${config.build?.beforeDevCommand ?? ''} ${buildText}`;
    expect(hook).not.toContain('--cwd');
  });
});
