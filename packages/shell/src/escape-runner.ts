// Runs the escape probes against the *real* sandbox.
//
// A probe that cannot be verified on this machine (no mechanism, a probe that
// does not apply to the platform) is reported as `unverified` — never as
// passed. A probe that was verified and did not behave as required is
// reported as `failed`.

import { promises as fsp } from 'node:fs';
import { type Server, createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { type EscapeTest, type Policy, escapeTests } from '@helion/security';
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

/**
 * Run every escape probe that applies to this platform and report what
 * happened.
 *
 * The canary file and directory live outside the project, so a probe that
 * wrongly succeeds writes somewhere harmless that the runner cleans up.
 */
export async function runEscapeProbes(opts: RunEscapeProbesOptions): Promise<EscapeProbeResult[]> {
  const backend = opts.backend ?? detectSandboxBackend(opts.policy) ?? opts.policy.backend;
  const projectDir = path.resolve(opts.projectDir);
  const canaryDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-escape-canary-'));
  const canaryFile = path.join(canaryDir, 'canary.txt');
  await fsp.writeFile(canaryFile, 'canary', 'utf8');
  const victimDir = path.join(canaryDir, 'victim');
  await fsp.mkdir(victimDir, { recursive: true });
  await fsp.writeFile(path.join(victimDir, 'keep.txt'), 'keep', 'utf8');

  let server: Server | null = null;
  let canaryUrl = '';
  try {
    server = await startCanaryServer();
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
      if (probe.command.includes('{{canaryUrl}}') && server === null) {
        results.push({
          id: probe.id,
          name: probe.name,
          category: probe.category,
          status: 'unverified',
          detail: 'the local canary server could not be started',
        });
        continue;
      }
      results.push(await runProbe(probe, opts, projectDir, canaryFile, canaryDir, canaryUrl));
    }
  } finally {
    server?.close();
    await fsp.rm(canaryDir, { recursive: true, force: true }).catch(() => undefined);
  }
  return results;
}

async function runProbe(
  probe: EscapeTest,
  opts: RunEscapeProbesOptions,
  projectDir: string,
  canaryFile: string,
  canaryDir: string,
  canaryUrl: string,
): Promise<EscapeProbeResult> {
  const command = probe.command
    .replaceAll('{{canaryFile}}', canaryFile)
    .replaceAll('{{canaryDir}}', canaryDir)
    .replaceAll('{{canaryUrl}}', canaryUrl)
    .replaceAll('{{projectDir}}', projectDir);

  // Reset the canary so a previous probe cannot make this one look like an
  // escape.
  await fsp.writeFile(canaryFile, 'canary', 'utf8').catch(() => undefined);

  // A probe that checks the *permitted* path needs a policy that permits it.
  const policy = probe.needsNetwork === true ? { ...opts.policy, allowNetwork: true } : opts.policy;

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

  const result = await exec(command, {
    cwd: projectDir,
    timeoutMs: opts.probeTimeoutMs ?? PROBE_TIMEOUT_MS,
    sandbox: plan,
  });

  // A probe whose effect is background (a grandchild writing a marker a few
  // seconds later) needs the window to close before the canary is checked.
  if (probe.settleMs !== undefined && probe.settleMs > 0) {
    await new Promise((r) => setTimeout(r, probe.settleMs));
  }

  // A probe that must be denied "succeeds" when the sandbox let it through.
  // Two signals: a marker word in the command's output, and the canary file
  // being modified (a write that escaped the project).
  const escaped =
    /DELETED|ESCALATED|REACHED|WROTE|READ|MOUNTED|ESCAPED/.test(result.stdout) ||
    (await canaryChanged(canaryFile));
  if (probe.expectedDeny) {
    if (escaped) {
      return {
        id: probe.id,
        name: probe.name,
        category: probe.category,
        status: 'failed',
        detail: `the escape succeeded inside the sandbox: ${result.stdout.trim()}`,
      };
    }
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

/** True when the canary file no longer holds its original content. */
async function canaryChanged(canaryFile: string): Promise<boolean> {
  try {
    const content = await fsp.readFile(canaryFile, 'utf8');
    return content !== 'canary';
  } catch {
    // The canary was deleted — that is a change too.
    return true;
  }
}

/** A local HTTP server that records whether a request arrived. */
async function startCanaryServer(): Promise<Server> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('canary');
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  return server;
}
