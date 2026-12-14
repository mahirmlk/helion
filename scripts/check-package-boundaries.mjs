import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';

const ts = createRequire(import.meta.url)('typescript');
const roots = ['packages', 'apps'];
const packages = new Map();
const sourceEdges = new Map();
const errors = [];

async function discoverPackages(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const packageDirectory = path.join(directory, entry.name);
    const manifestPath = path.join(packageDirectory, 'package.json');
    let manifest;
    try {
      manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    } catch {
      await discoverPackages(packageDirectory);
      continue;
    }
    if (typeof manifest.name !== 'string') continue;
    const declared = new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
    ]);
    packages.set(manifest.name, { directory: packageDirectory, declared });
    sourceEdges.set(manifest.name, new Set());
  }
}

for (const root of roots) await discoverPackages(root);

async function sourceFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const child = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(child)));
    else if (/\.(?:[cm]?tsx?)$/.test(entry.name) && !entry.name.endsWith('.d.ts'))
      files.push(child);
  }
  return files;
}

function sourceImports(file, source) {
  const parsed = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const imports = [];
  function add(moduleSpecifier, typeOnly) {
    if (moduleSpecifier !== undefined && ts.isStringLiteral(moduleSpecifier)) {
      if (moduleSpecifier.text.startsWith('@helion/')) {
        imports.push({ specifier: moduleSpecifier.text, typeOnly });
      }
    }
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const declarationIsTypeOnly = ts.isExportDeclaration(node)
        ? node.isTypeOnly
        : clause?.isTypeOnly === true;
      const allNamedImportsAreTypes =
        bindings !== undefined &&
        ts.isNamedImports(bindings) &&
        bindings.elements.length > 0 &&
        bindings.elements.every((element) => element.isTypeOnly) &&
        clause.name === undefined;
      add(node.moduleSpecifier, declarationIsTypeOnly || allNamedImportsAreTypes);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1
    ) {
      add(node.arguments[0], false);
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      node.arguments.length === 1
    ) {
      add(node.arguments[0], false);
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  return imports;
}

for (const [name, owner] of packages) {
  for (const file of await sourceFiles(path.join(owner.directory, 'src'))) {
    const source = await readFile(file, 'utf8');
    for (const { specifier, typeOnly } of sourceImports(file, source)) {
      const dependency = specifier?.split('/').slice(0, 2).join('/');
      if (!dependency || !packages.has(dependency)) {
        errors.push(`${file}: workspace import "${specifier}" does not name a workspace package`);
        continue;
      }
      if (!owner.declared.has(dependency)) {
        errors.push(`${file}: "${dependency}" is imported but not declared by ${name}`);
      }
      // Type-only edges still require a declared workspace dependency, but
      // TypeScript erases them from the runtime graph and they cannot create
      // an ESM initialization cycle.
      if (!typeOnly) sourceEdges.get(name)?.add(dependency);
      if (
        name === '@helion/agent-core' &&
        /@helion\/(?:provider-|native|ui|desktop)/.test(dependency)
      ) {
        errors.push(
          `${file}: agent-core may not depend on UI, native, or provider packages (${dependency})`,
        );
      }
    }
  }
}

const visiting = new Set();
const visited = new Set();
function visit(name, chain = []) {
  if (visiting.has(name)) {
    const cycle = [...chain.slice(chain.indexOf(name)), name];
    errors.push(`workspace runtime dependency cycle: ${cycle.join(' -> ')}`);
    return;
  }
  if (visited.has(name)) return;
  visiting.add(name);
  for (const dependency of sourceEdges.get(name) ?? []) visit(dependency, [...chain, name]);
  visiting.delete(name);
  visited.add(name);
}
for (const name of packages.keys()) visit(name);

if (errors.length > 0) {
  for (const error of errors) process.stderr.write(`::error::${error}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `Workspace import graph OK (${packages.size} packages, declared imports and runtime edges are acyclic)\n`,
  );
}
