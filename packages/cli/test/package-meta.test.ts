import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// IMP-070: package-consistency meta-tests. These fail when a package imports
// a workspace sibling it does not declare, when the workspace dependency
// graph grows a cycle, or when a stale junction for a deleted package is
// left behind in node_modules.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

type WorkspacePkg = {
  name: string;
  dir: string;
  deps: string[];
};

function workspacePackages(): WorkspacePkg[] {
  const out: WorkspacePkg[] = [];
  const groups = ['packages', 'apps'];
  for (const group of groups) {
    const groupDir = path.join(repoRoot, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifest = path.join(groupDir, entry.name, 'package.json');
      if (!existsSync(manifest)) continue;
      const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as {
        name: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      out.push({
        name: pkg.name,
        dir: path.join(groupDir, entry.name),
        deps: Object.keys(pkg.dependencies ?? {}),
      });
    }
  }
  return out;
}

const pkgs = workspacePackages();
const byName = new Map(pkgs.map((p) => [p.name, p]));

/** Every @helion/* package the package's sources import. */
function importedWorkspaceDeps(pkg: WorkspacePkg): Set<string> {
  const imports = new Set<string>();
  const srcDir = path.join(pkg.dir, 'src');
  if (!existsSync(srcDir)) return imports;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!/\.(ts|tsx|mts)$/.test(entry.name) || entry.name.endsWith('.d.ts')) continue;
      const text = readFileSync(abs, 'utf8');
      for (const m of text.matchAll(/from\s+'(@helion\/[a-z0-9-]+)'/g)) {
        imports.add(m[1]!);
      }
      for (const m of text.matchAll(/import\s+'(@helion\/[a-z0-9-]+)'/g)) {
        imports.add(m[1]!);
      }
    }
  };
  walk(srcDir);
  imports.delete(pkg.name);
  return imports;
}

describe('package meta-tests (IMP-070)', () => {
  it('every imported @helion/* package is declared as a dependency', () => {
    const offenders: string[] = [];
    for (const pkg of pkgs) {
      const imported = importedWorkspaceDeps(pkg);
      for (const dep of imported) {
        if (!byName.has(dep)) {
          offenders.push(`${pkg.name}: imports ${dep}, which is not a workspace package`);
          continue;
        }
        if (!pkg.deps.includes(dep)) {
          offenders.push(`${pkg.name}: imports ${dep} but does not declare it as a dependency`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the workspace dependency graph has no cycles', () => {
    // DFS with the standard tri-color marking.
    const WHITE = 0;
    const GRAY = 1;
    const BLACK = 2;
    const color = new Map<string, number>();
    const stack: string[] = [];
    let cycle: string[] | null = null;
    const visit = (name: string): void => {
      if (cycle !== null) return;
      const state = color.get(name) ?? WHITE;
      if (state === GRAY) {
        cycle = [...stack.slice(stack.indexOf(name)), name];
        return;
      }
      if (state === BLACK) return;
      color.set(name, GRAY);
      stack.push(name);
      const pkg = byName.get(name);
      for (const dep of pkg?.deps ?? []) {
        if (dep.startsWith('@helion/')) visit(dep);
      }
      stack.pop();
      color.set(name, BLACK);
    };
    for (const pkg of pkgs) visit(pkg.name);
    expect(cycle).toBeNull();
  });

  it('no stale junctions: every @helion link in node_modules maps to a real package', () => {
    const nmDir = path.join(repoRoot, 'node_modules', '@helion');
    if (!existsSync(nmDir)) return;
    const stale: string[] = [];
    for (const entry of readdirSync(nmDir, { withFileTypes: true })) {
      const name = `@helion/${entry.name}`;
      if (!byName.has(name)) {
        stale.push(name);
        continue;
      }
      // A junction may also point at a directory that no longer exists.
      if (!existsSync(path.join(nmDir, entry.name))) {
        stale.push(`${name} (dangling link)`);
      }
    }
    expect(stale).toEqual([]);
  });

  it('every workspace package has a test suite or an explicit exemption', () => {
    const exempt = new Set([
      // The sandbox helper is a Rust crate: its tests run under cargo, not vitest.
      '@helion/sandbox-helper',
      // Provider-shared is types + fixtures only, exercised by both providers' suites.
      '@helion/provider-shared',
    ]);
    const missing: string[] = [];
    for (const pkg of pkgs) {
      if (exempt.has(pkg.name)) continue;
      const testDir = path.join(pkg.dir, 'test');
      if (!existsSync(testDir) || readdirSync(testDir).length === 0) {
        missing.push(pkg.name);
      }
    }
    expect(missing).toEqual([]);
  });
});
