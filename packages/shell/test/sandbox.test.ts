import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultPolicy } from '@helion/security';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SandboxUnavailableError,
  buildBubblewrapArgs,
  buildSeatbeltProfile,
  detectSandboxBackend,
  exec,
  planSandbox,
  sandboxAvailable,
} from '../src/index.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sandbox-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

describe('detectSandboxBackend', () => {
  it('auto-detects the platform mechanism', () => {
    expect(detectSandboxBackend({ ...defaultPolicy(), backend: 'auto' }, 'darwin')).toBe(
      'macos-seatbelt',
    );
    expect(detectSandboxBackend({ ...defaultPolicy(), backend: 'auto' }, 'linux')).toBe(
      'linux-bubblewrap',
    );
    expect(detectSandboxBackend({ ...defaultPolicy(), backend: 'auto' }, 'win32')).toBe(
      'windows-appcontainer',
    );
  });

  it('honours an explicit backend', () => {
    expect(
      detectSandboxBackend({ ...defaultPolicy(), backend: 'linux-bubblewrap' }, 'darwin'),
    ).toBe('linux-bubblewrap');
  });

  it('keeps an explicit opt-out', () => {
    expect(detectSandboxBackend({ ...defaultPolicy(), backend: 'none' }, 'linux')).toBe('none');
  });
});

describe('planSandbox — fail closed', () => {
  it('refuses to plan on a platform with no mechanism', () => {
    expect(() =>
      planSandbox({
        policy: { ...defaultPolicy(), backend: 'auto' },
        root: tmp,
        command: 'echo hi',
        platform: 'freebsd' as NodeJS.Platform,
      }),
    ).toThrow(SandboxUnavailableError);
  });

  it('refuses when the Windows helper is missing', () => {
    const previous = process.cwd();
    const previousEnv = process.env.HELION_SANDBOX_HELPER;
    // Run from a directory where neither the repository path nor the
    // executable's directory contains the helper.
    process.chdir(tmp);
    process.env.HELION_SANDBOX_HELPER = '';
    try {
      expect(() =>
        planSandbox({
          policy: { ...defaultPolicy(), backend: 'windows-appcontainer' },
          root: tmp,
          command: 'echo hi',
          platform: 'win32',
        }),
      ).toThrow(/sandbox helper/);
    } finally {
      process.chdir(previous);
      if (previousEnv !== undefined) process.env.HELION_SANDBOX_HELPER = previousEnv;
    }
  });

  it('an explicit opt-out is the only way to run without containment', () => {
    const plan = planSandbox({
      policy: { ...defaultPolicy(), backend: 'none' },
      root: tmp,
      command: 'echo hi',
      platform: 'linux',
    });
    expect(plan.contained).toBe(false);
    expect(plan.backend).toBe('none');
  });
});

describe('seatbelt profile', () => {
  it('denies by default and limits writes to the project root', () => {
    const profile = buildSeatbeltProfile({ root: '/tmp/proj', allowNetwork: false });
    expect(profile).toContain('(deny default)');
    expect(profile).toContain('(deny file-write*)');
    expect(profile).toContain('(allow file-write* (subpath "/tmp/proj"))');
    expect(profile).toContain('(deny network*)');
  });

  it('allows the network when the policy says so', () => {
    const profile = buildSeatbeltProfile({ root: '/tmp/proj', allowNetwork: true });
    expect(profile).toContain('(allow network*)');
  });

  it('allows reads but limits writes to the project root', () => {
    const profile = buildSeatbeltProfile({ root: '/tmp/proj', allowNetwork: false });
    // Reads are unrestricted: a narrower read allowlist does not let a shell
    // start. The write restriction is the boundary that matters.
    expect(profile).toContain('(allow file-read*)');
    expect(profile).toContain('(deny file-write*)');
  });
});

describe('bubblewrap arguments', () => {
  it('unshares the network and the pid namespace', () => {
    const args = buildBubblewrapArgs({ root: '/tmp/proj', allowNetwork: false });
    expect(args).toContain('--unshare-net');
    expect(args).toContain('--unshare-pid');
    expect(args).toContain('--die-with-parent');
    expect(args).toContain('/tmp/proj');
  });

  it('keeps the network when the policy allows it', () => {
    const args = buildBubblewrapArgs({ root: '/tmp/proj', allowNetwork: true });
    expect(args).toContain('--share-net');
    expect(args).not.toContain('--unshare-net');
  });
});

describe('the sandbox on this machine', () => {
  it('runs a command inside the real sandbox', async () => {
    const policy = { ...defaultPolicy(), backend: 'auto' as const };
    const availability = sandboxAvailable(policy);
    if (!availability.available) {
      // The mechanism is not available here: unverified, not passed.
      expect(availability.reason.length).toBeGreaterThan(0);
      return;
    }
    const plan = planSandbox({ policy, root: tmp, command: 'echo sandboxed' });
    const result = await exec('echo sandboxed', { cwd: tmp, sandbox: plan });
    expect(result.stdout).toContain('sandboxed');
  });

  it('leaves no process running after the abort (IMP-012, sandboxed)', async () => {
    const policy = { ...defaultPolicy(), backend: 'auto' as const };
    if (!sandboxAvailable(policy).available) {
      // The mechanism is not available here: unverified, not passed.
      return;
    }
    // The command schedules a marker file two seconds out. If the process
    // tree is really torn down — the sandbox included — the marker never
    // appears.
    const marker = path.join(tmp, 'survivor.txt');
    const script = `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(
      marker,
    )}, 'alive'), 2000)`;
    const command = `node -e ${JSON.stringify(script)}`;
    const plan = planSandbox({ policy, root: tmp, command });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 150);
    await exec(command, { cwd: tmp, signal: controller.signal, sandbox: plan });

    // Wait past the marker's deadline.
    await new Promise((r) => setTimeout(r, 3_000));
    const exists = await fsp
      .access(marker)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(false);
  }, 30_000);
});
