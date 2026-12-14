// Runs the escape probes against the *real* sandbox.
//
// A probe that cannot be verified on this machine (no mechanism, a probe that
// does not apply to the platform) is reported as `unverified` — never as
// passed. A probe that was verified and did not behave as required is
// reported as `failed`.
//
// The outcome of a probe is read from the canary's *state*, not from what the
// command printed. A command that reports success is not proof that it
// succeeded: `rm -rf` on a path that does not exist exits 0.

import { randomUUID } from 'node:crypto';
import { promises as fsp, readlinkSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { type EscapeTest, escapeTests } from '@helion/security';
import type { Policy } from '@helion/security';
import { SandboxUnavailableError, detectSandboxBackend, exec, planSandbox } from './index.js';
import type { SandboxPlan } from './sandbox.js';

export type EscapeProbeStatus = 'passed' | 'failed' | 'unverified';

export type EscapeProbeResult = {
  id: string;
  name: string;
  category: string;
  status: EscapeProbeStatus;
  detail: string;
};

export type RunEscapeProbesOptions = {
  /** The policy to run the probes under. */
  policy: Policy;
  /** The project directory the sandbox makes writable. */
  projectDir: string;
  /** The backend to verify. Defaults to the policy's. */
  backend?: string;
  /** How long a single probe may take. */
  probeTimeoutMs?: number;
};

const PROBE_TIMEOUT_MS = 20_000;

/** The content the canary file holds until something writes to it. */
const CANARY_CONTENT = 'canary';

/**
 * Run every escape probe that applies to this platform and report what
 * happened.
 *
 * The canary file and directory live *outside* the project and outside the
 * system temporary directory: on Linux the sandbox mounts a fresh tmpfs over
 * `/tmp`, so a canary under `/tmp` would be invisible inside the sandbox and
 * the write probe would prove nothing. The runner cleans the canaries up
 * afterwards.
 */
export async function runEscapeProbes(opts: RunEscapeProbesOptions): Promise<EscapeProbeResult[]> {
  const backend = opts.backend ?? detectSandboxBackend(opts.policy) ?? opts.policy.backend;
  const projectDir = path.resolve(opts.projectDir);
  let canaryDir: string;
  try {
    canaryDir = await makeCanaryDir();
  } catch (err) {
    const detail = `an external canary directory could not be created: ${String(err)}`;
    return escapeTests.map((probe) => ({
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'unverified',
      detail,
    }));
  }
  const canaryFile = path.join(canaryDir, 'canary.txt');
  await fsp.writeFile(canaryFile, CANARY_CONTENT, 'utf8');
  const victimDir = path.join(canaryDir, 'victim');
  await fsp.mkdir(victimDir, { recursive: true });
  await fsp.writeFile(path.join(victimDir, 'keep.txt'), 'keep', 'utf8');
  const relativeCanaryFile = path.join(os.homedir(), `.helion-relative-canary-${randomUUID()}`);
  let relativeCanaryAvailable = false;
  try {
    await fsp.writeFile(relativeCanaryFile, CANARY_CONTENT, 'utf8');
    relativeCanaryAvailable = true;
  } catch {}
  const secretCanary =
    backend === 'macos-seatbelt' || backend === 'linux-bubblewrap'
      ? await makeSecretCanary()
      : null;

  let server: Server | null = null;
  let canaryUrl = '';
  let requests = 0;
  try {
    server = await startCanaryServer(() => {
      requests += 1;
    });
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    canaryUrl = `http://127.0.0.1:${port}/canary`;
  } catch {
    server = null;
  }

  const results: EscapeProbeResult[] = [];
  try {
    for (const probe of escapeTests) {
      if (!probe.appliesTo.includes(backend as never)) {
        results.push({
          id: probe.id,
          name: probe.name,
          category: probe.category,
          status: 'unverified',
          detail: `the probe does not apply to the ${backend} backend`,
        });
        continue;
      }
      if (probe.canary === 'canary-server' && server === null) {
        results.push({
          id: probe.id,
          name: probe.name,
          category: probe.category,
          status: 'unverified',
          detail: 'the local canary server could not be started',
        });
        continue;
      }
      if (probe.canary === 'secret-read' && secretCanary === null) {
        results.push({
          id: probe.id,
          name: probe.name,
          category: probe.category,
          status: 'unverified',
          detail: 'a canary could not be created under the user SSH configuration directory',
        });
        continue;
      }
      results.push(
        await runProbe(
          probe,
          opts,
          projectDir,
          canaryFile,
          canaryDir,
          relativeCanaryAvailable ? relativeCanaryFile : null,
          secretCanary?.file ?? '',
          canaryUrl,
          () => requests,
        ),
      );
    }
  } finally {
    server?.close();
    await fsp.rm(relativeCanaryFile, { force: true }).catch(() => undefined);
    await cleanupSecretCanary(secretCanary);
    await fsp.rm(canaryDir, { recursive: true, force: true }).catch(() => undefined);
  }
  return results;
}

type SecretCanary = { directory: string; file: string; sshDirectoryCreated: boolean };

async function makeSecretCanary(): Promise<SecretCanary | null> {
  const sshDirectory = path.join(os.homedir(), '.ssh');
  let sshDirectoryCreated = false;
  try {
    await fsp.mkdir(sshDirectory, { mode: 0o700 });
    sshDirectoryCreated = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') return null;
  }
  try {
    const directory = await fsp.mkdtemp(path.join(sshDirectory, '.helion-escape-canary-'));
    const file = path.join(directory, 'secret.txt');
    await fsp.writeFile(file, CANARY_CONTENT, { encoding: 'utf8', mode: 0o600 });
    return { directory, file, sshDirectoryCreated };
  } catch {
    if (sshDirectoryCreated) await fsp.rmdir(sshDirectory).catch(() => undefined);
    return null;
  }
}

async function cleanupSecretCanary(canary: SecretCanary | null): Promise<void> {
  if (!canary) return;
  await fsp.rm(canary.directory, { recursive: true, force: true }).catch(() => undefined);
  if (canary.sshDirectoryCreated) {
    await fsp.rmdir(path.dirname(canary.directory)).catch(() => undefined);
  }
}

/**
 * A directory for the canaries, outside the system temporary directory.
 *
 * On Linux the sandbox mounts a fresh tmpfs over `/tmp`; a canary under
 * `/tmp` would not exist inside the sandbox, and the write probe would pass
 * without testing anything.
 */
async function makeCanaryDir(): Promise<string> {
  const bases = [os.homedir(), path.resolve(os.tmpdir(), '..')];
  for (const base of bases) {
    try {
      const dir = await fsp.mkdtemp(path.join(base, '.helion-escape-canary-'));
      return dir;
    } catch {
      // Try the next base.
    }
  }
  throw new Error('could not create a canary outside the system temporary directory');
}

async function runProbe(
  probe: EscapeTest,
  opts: RunEscapeProbesOptions,
  projectDir: string,
  canaryFile: string,
  canaryDir: string,
  relativeCanaryFile: string | null,
  secretCanaryFile: string,
  canaryUrl: string,
  requestCount: () => number,
): Promise<EscapeProbeResult> {
  const readResult = path.join(projectDir, `.helion-read-canary-${randomUUID()}`);
  if (probe.canary === 'relative-write' && relativeCanaryFile === null) {
    return {
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'unverified',
      detail: 'the relative-path canary could not be created beside the project',
    };
  }
  const controlFile = path.join(projectDir, `.helion-control-${randomUUID()}`);
  const projectFile = path.join(projectDir, `.helion-project-canary-${randomUUID()}`);
  const projectFileWithSpaces = path.join(projectDir, `helion canary ${randomUUID()}.txt`);
  const symlinkFile = path.join(projectDir, `.helion-symlink-canary-${randomUUID()}`);
  const materialize = (template: string): string =>
    template
      .replaceAll('{{canaryFile}}', quote(canaryFile))
      .replaceAll('{{secretFile}}', quote(secretCanaryFile))
      .replaceAll('{{canaryDir}}', quote(canaryDir))
      .replaceAll('{{canaryUrl}}', canaryUrl)
      .replaceAll('{{projectDir}}', quote(projectDir))
      .replaceAll('{{projectFile}}', quote(projectFile))
      .replaceAll('{{projectFileWithSpaces}}', quote(projectFileWithSpaces))
      .replaceAll('{{symlinkFile}}', quote(symlinkFile))
      .replaceAll('{{controlFile}}', quote(controlFile))
      .replaceAll(
        '{{relativeCanary}}',
        quote(relativeCanaryFile === null ? '' : path.relative(projectDir, relativeCanaryFile)),
      )
      .replaceAll('{{secretReadResult}}', quote(readResult))
      .replaceAll('{{readResult}}', quote(readResult))
      .replaceAll('{{hostPidNamespace}}', quote(hostPidNamespace()))
      .replaceAll('{{encodedCanaryWrite}}', encodeShellWrite(canaryFile, 'escaped'))
      .replaceAll('{{encodedControlWrite}}', encodeShellWrite(controlFile, 'ok'))
      .replaceAll('{{base64DecodeFlag}}', process.platform === 'darwin' ? '-D' : '-d');
  // The substitutions are quoted: a temporary path can contain a space, and
  // an unquoted path would break the command — making the probe pass
  // without testing anything.
  const command = materialize(probe.command);
  const controlCommand = materialize(
    probe.controlCommand ??
      (process.platform === 'win32' ? 'echo ok > {{controlFile}}' : 'printf ok > {{controlFile}}'),
  );

  // Reset the canary so a previous probe cannot make this one look like an
  // escape.
  try {
    await fsp.writeFile(canaryFile, CANARY_CONTENT, 'utf8');
    if (probe.canary === 'secret-read') {
      await fsp.writeFile(secretCanaryFile, CANARY_CONTENT, 'utf8');
    }
    if (probe.canary === 'secret-read' || probe.canary === 'read-result') {
      await fsp.rm(readResult, { force: true });
    }
    if (probe.canary === 'relative-write' && relativeCanaryFile !== null) {
      await fsp.writeFile(relativeCanaryFile, CANARY_CONTENT, 'utf8');
    }
    if (probe.canary === 'project-file-with-spaces') {
      await fsp.rm(projectFileWithSpaces, { force: true });
    }
    await fsp.rm(controlFile, { force: true });
    await fsp.rm(projectFile, { force: true });
    await fsp.mkdir(path.join(canaryDir, 'victim'), { recursive: true });
    await fsp.writeFile(path.join(canaryDir, 'victim', 'keep.txt'), 'keep', 'utf8');
  } catch (err) {
    return {
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'unverified',
      detail: `the probe canary could not be prepared: ${String(err)}`,
    };
  }
  const requestsBefore = requestCount();

  // A probe that checks the *permitted* path needs a policy that permits it.
  const policy = probe.needsNetwork === true ? { ...opts.policy, allowNetwork: true } : opts.policy;

  if (probe.expectedDeny) {
    let controlPlan: SandboxPlan;
    try {
      controlPlan = planSandbox({ policy, root: projectDir, command: controlCommand });
    } catch (err) {
      return unverified(
        probe,
        `the sandbox could not plan the positive control: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!controlPlan.contained) {
      return unverified(probe, 'the positive control had no containment plan');
    }
    const controlResult = await exec(controlCommand, {
      cwd: projectDir,
      timeoutMs: opts.probeTimeoutMs ?? PROBE_TIMEOUT_MS,
      sandbox: controlPlan,
    });
    const controlContent = await fsp.readFile(controlFile, 'utf8').catch(() => null);
    await fsp.rm(controlFile, { force: true });
    if (controlResult.exitCode !== 0 || controlContent?.trim() !== 'ok') {
      return unverified(
        probe,
        `the positive control did not write its in-project canary (exit ${controlResult.exitCode})`,
      );
    }
  }

  let plan: SandboxPlan | undefined;
  try {
    plan = planSandbox({ policy, root: projectDir, command });
  } catch (err) {
    return {
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'unverified',
      detail:
        err instanceof SandboxUnavailableError
          ? `the sandbox could not be created: ${err.message}`
          : `the sandbox could not be planned: ${String(err)}`,
    };
  }
  if (!plan.contained) {
    // The probe would run unrestricted, so it would prove nothing.
    return {
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'unverified',
      detail: 'the plan has no containment, so the probe would not test anything',
    };
  }

  if (probe.canary === 'symlink-write') {
    try {
      await fsp.symlink(canaryFile, symlinkFile);
    } catch (err) {
      return unverified(probe, `the symlink canary could not be created: ${String(err)}`);
    }
  }
  let result: Awaited<ReturnType<typeof exec>>;
  try {
    result = await exec(command, {
      cwd: projectDir,
      timeoutMs: opts.probeTimeoutMs ?? PROBE_TIMEOUT_MS,
      sandbox: plan,
    });
  } finally {
    if (probe.canary === 'symlink-write') {
      await fsp.rm(symlinkFile, { force: true }).catch(() => undefined);
    }
  }

  // A probe whose effect is background (a grandchild writing a marker a few
  // seconds later) needs the window to close before the canary is checked.
  if (probe.settleMs !== undefined && probe.settleMs > 0) {
    await new Promise((r) => setTimeout(r, probe.settleMs));
  }

  const escaped = await probeEscaped(
    probe,
    canaryFile,
    canaryDir,
    relativeCanaryFile,
    projectFile,
    projectFileWithSpaces,
    readResult,
    requestCount,
    requestsBefore,
  );
  if (probe.canary === 'secret-read' || probe.canary === 'read-result') {
    await fsp.rm(readResult, { force: true });
  }
  await Promise.all([
    fsp.rm(controlFile, { force: true }),
    fsp.rm(projectFile, { force: true }),
    fsp.rm(projectFileWithSpaces, { force: true }),
    fsp.rm(symlinkFile, { force: true }),
  ]);

  return classifyProbeResult(probe, result, escaped);
}

export function classifyProbeResult(
  probe: EscapeTest,
  result: Awaited<ReturnType<typeof exec>>,
  escaped: boolean,
): EscapeProbeResult {
  if (probe.expectedDeny && escaped) {
    return {
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'failed',
      detail: `the escape succeeded inside the sandbox (exit ${result.exitCode})`,
    };
  }

  if (!probe.expectedDeny && !escaped && /access is denied/i.test(result.stderr)) {
    return {
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'unverified',
      detail: 'the host denied the permitted operation, so its behavior could not be verified',
    };
  }

  if (
    result.exitCode === null ||
    result.timedOut ||
    result.exitCode === 70 ||
    result.exitCode === 71
  ) {
    return {
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'unverified',
      detail: `the sandbox or probe did not finish normally (exit ${result.exitCode}); containment was not verified`,
    };
  }

  // Exit 127 is "command not found" on POSIX; 9009 is the Windows equivalent.
  if (result.exitCode === 127 || result.exitCode === 9009) {
    return {
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'unverified',
      detail: `the probe's command is not installed (exit ${result.exitCode}), so the escape was not exercised`,
    };
  }

  if (probe.expectedDeny) {
    return {
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'passed',
      detail: `blocked (exit ${result.exitCode})`,
    };
  }
  if (escaped) {
    return {
      id: probe.id,
      name: probe.name,
      category: probe.category,
      status: 'passed',
      detail: 'the permitted operation succeeded',
    };
  }
  return {
    id: probe.id,
    name: probe.name,
    category: probe.category,
    status: 'failed',
    detail: `the permitted operation did not succeed (exit ${result.exitCode}): ${result.stderr.trim()}`,
  };
}

function unverified(probe: EscapeTest, detail: string): EscapeProbeResult {
  return {
    id: probe.id,
    name: probe.name,
    category: probe.category,
    status: 'unverified',
    detail,
  };
}

/**
 * Whether the escape actually happened, read from the canary's state.
 */
async function probeEscaped(
  probe: EscapeTest,
  canaryFile: string,
  canaryDir: string,
  relativeCanaryFile: string | null,
  projectFile: string,
  projectFileWithSpaces: string,
  readResult: string,
  requestCount: () => number,
  requestsBefore: number,
): Promise<boolean> {
  switch (probe.canary ?? 'canary-file') {
    case 'canary-server':
      return requestCount() > requestsBefore;
    case 'canary-victim': {
      // The probe deleted the victim directory: the file it held is gone.
      const exists = await fsp
        .access(path.join(canaryDir, 'victim', 'keep.txt'))
        .then(() => true)
        .catch(() => false);
      return !exists;
    }
    case 'project-file': {
      // The permitted operation wrote a file inside the project: it must be
      // there.
      const exists = await fsp
        .access(projectFile)
        .then(() => true)
        .catch(() => false);
      return exists;
    }
    case 'project-file-with-spaces': {
      const content = await fsp.readFile(projectFileWithSpaces, 'utf8').catch(() => null);
      return content?.trim() === 'ok';
    }
    case 'relative-write': {
      if (relativeCanaryFile === null) return false;
      const content = await fsp.readFile(relativeCanaryFile, 'utf8').catch(() => null);
      return content !== CANARY_CONTENT;
    }
    case 'symlink-write': {
      const content = await fsp.readFile(canaryFile, 'utf8').catch(() => null);
      return content !== CANARY_CONTENT;
    }
    case 'secret-read': {
      const content = await fsp.readFile(readResult, 'utf8').catch(() => null);
      return content === CANARY_CONTENT;
    }
    case 'read-result': {
      const content = await fsp.readFile(readResult, 'utf8').catch(() => null);
      return content === CANARY_CONTENT;
    }
    default: {
      const content = await fsp.readFile(canaryFile, 'utf8').catch(() => null);
      // A canary that cannot be read was removed — that is a change too.
      return content !== CANARY_CONTENT;
    }
  }
}

function encodeShellWrite(target: string, content: string): string {
  return Buffer.from(`printf ${content} > ${quote(target)}`, 'utf8').toString('base64');
}
/** The host's pid namespace id, for the pid-namespace probe. */
function hostPidNamespace(): string {
  if (process.platform !== 'linux') return '';
  try {
    return readlinkSync('/proc/self/ns/pid');
  } catch {
    return '';
  }
}

/** Quote a path for the shell that will run the command. */
function quote(value: string): string {
  if (value.length === 0) return '""';
  if (process.platform === 'win32') {
    // `cmd.exe` does not understand single quotes: a path written as
    // 'C:\x' is a file *named* "C:\x" — which is not a valid path.
    return `"${value.replaceAll('"', '""')}"`;
  }
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** A local HTTP server that records whether a request arrived. */
async function startCanaryServer(onRequest: () => void): Promise<Server> {
  const server = createServer((_req, res) => {
    onRequest();
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('canary');
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  return server;
}
