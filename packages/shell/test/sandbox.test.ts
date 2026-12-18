import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultPolicy } from '@helion/security/policy';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RLIMIT_WRAPPER_SCRIPT,
  SandboxUnavailableError,
  buildBubblewrapArgs,
  buildSeatbeltProfile,
  buildWindowsAppContainerPlan,
  detectSandboxBackend,
  exec,
  findWindowsSandboxHelper,
  getSandboxCapabilityReport,
  planSandbox,
  sandboxAvailable,
  wrapWithResourceLimits,
} from '../src/index.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sandbox-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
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

  it('does not select a Windows helper from the project working directory', async () => {
    const previous = process.cwd();
    const previousEnv = process.env.HELION_SANDBOX_HELPER;
    const fakeHelper = path.join(tmp, 'packages', 'sandbox-helper', 'bin', 'helion-sandbox.exe');
    await fsp.mkdir(path.dirname(fakeHelper), { recursive: true });
    await fsp.mkdir(path.join(tmp, 'packages', 'sandbox-helper', 'native'), { recursive: true });
    await fsp.writeFile(fakeHelper, 'project-controlled helper');
    await fsp.writeFile(path.join(tmp, 'packages', 'sandbox-helper', 'native', 'Cargo.toml'), '');
    process.chdir(tmp);
    process.env.HELION_SANDBOX_HELPER = '';
    try {
      let selectedHelper: string | null = null;
      try {
        selectedHelper = planSandbox({
          policy: {
            ...defaultPolicy(),
            backend: 'windows-job-object',
            allowUnisolatedWindowsShell: true,
          },
          root: tmp,
          command: 'echo hi',
          platform: 'win32',
        }).command;
      } catch (error) {
        expect(error).toBeInstanceOf(SandboxUnavailableError);
      }
      expect(selectedHelper).not.toBe(fakeHelper);
    } finally {
      process.chdir(previous);
      if (previousEnv !== undefined) process.env.HELION_SANDBOX_HELPER = previousEnv;
    }
  });

  it('does not fall back when the operator-selected Windows helper is missing', () => {
    const previousEnv = process.env.HELION_SANDBOX_HELPER;
    process.env.HELION_SANDBOX_HELPER = path.join(tmp, 'missing-helion-sandbox.exe');
    try {
      expect(findWindowsSandboxHelper(undefined, 'win32')).toBeNull();
    } finally {
      if (previousEnv === undefined) process.env.HELION_SANDBOX_HELPER = undefined;
      else process.env.HELION_SANDBOX_HELPER = previousEnv;
    }
  });

  it('passes an explicit network allowance to the Windows helper', async () => {
    const helper = path.join(tmp, 'helion-sandbox.exe');
    await fsp.writeFile(helper, 'helper');
    const plan = buildWindowsAppContainerPlan(
      {
        policy: {
          ...defaultPolicy(),
          backend: 'windows-job-object',
          allowUnisolatedWindowsShell: true,
          allowNetwork: true,
        },
        root: tmp,
        command: 'echo hi',
        platform: 'win32',
      },
      { command: 'cmd.exe', args: ['/d', '/c'] },
      helper,
    );
    expect(plan.args).toContain('--allow-network');
    expect(plan.args).toContain('--appcontainer');
    expect(plan.args).not.toContain('--no-network');
  });

  it('keeps Windows helper network policy deny-by-default and explicit', async () => {
    const helper = path.join(tmp, 'helion-sandbox.exe');
    await fsp.writeFile(helper, 'helper');
    const plan = buildWindowsAppContainerPlan(
      {
        policy: {
          ...defaultPolicy(),
          backend: 'windows-job-object',
          allowUnisolatedWindowsShell: true,
          allowNetwork: false,
        },
        root: tmp,
        command: 'echo hi',
        platform: 'win32',
      },
      { command: 'cmd.exe', args: ['/d', '/c'] },
      helper,
    );
    expect(plan.args).toContain('--no-network');
    expect(plan.args).toContain('--appcontainer');
    expect(plan.args).not.toContain('--allow-network');
  });

  it('passes policy resource ceilings to the Windows helper', async () => {
    const helper = path.join(tmp, 'helion-sandbox.exe');
    await fsp.writeFile(helper, 'helper');
    const plan = buildWindowsAppContainerPlan(
      {
        policy: {
          ...defaultPolicy(),
          backend: 'windows-job-object',
          allowUnisolatedWindowsShell: true,
          maxCpuSeconds: 42,
          maxProcesses: 7,
          maxProcessMemoryMb: 256,
          maxJobMemoryMb: 512,
        },
        root: tmp,
        command: 'echo hi',
        platform: 'win32',
      },
      { command: 'cmd.exe', args: ['/d', '/c'] },
      helper,
    );
    const argAfter = (flag: string): string | undefined => plan.args[plan.args.indexOf(flag) + 1];
    expect(argAfter('--max-cpu-seconds')).toBe('42');
    expect(argAfter('--max-processes')).toBe('7');
    expect(argAfter('--max-process-memory-mb')).toBe('256');
    expect(argAfter('--max-job-memory-mb')).toBe('512');
    expect(plan.description).toContain('42s CPU-time limit');
  });

  it('wraps POSIX payloads with CPU and per-file-size rlimits', () => {
    const wrapped = wrapWithResourceLimits(
      { command: '/bin/sh', args: ['-c'] },
      {
        ...defaultPolicy(),
        maxCpuSeconds: 90,
        maxFileSizeMb: 10,
      },
    );
    expect(wrapped.command).toBe('/bin/sh');
    expect(wrapped.args).toEqual([
      '-c',
      RLIMIT_WRAPPER_SCRIPT,
      'helion-rlimit',
      '90',
      String(10 * 2048),
      '/bin/sh',
      '-c',
    ]);
    expect(RLIMIT_WRAPPER_SCRIPT).toContain('ulimit -t');
    expect(RLIMIT_WRAPPER_SCRIPT).toContain('ulimit -f');
    expect(RLIMIT_WRAPPER_SCRIPT).toContain('|| exit 70');
    expect(RLIMIT_WRAPPER_SCRIPT).toContain('exec "$@"');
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

describe('sandbox capability report', () => {
  it('keeps Windows unavailable when the live AppContainer profile probe fails', async () => {
    const helper = path.join(tmp, 'helion-sandbox.exe');
    await fsp.writeFile(helper, 'helper');
    const report = getSandboxCapabilityReport(
      { ...defaultPolicy(), backend: 'windows-appcontainer' },
      'win32',
      helper,
    );
    expect(report).toMatchObject({
      backend: 'windows-appcontainer',
      available: false,
      shellAllowed: false,
      reason: expect.stringContaining('AppContainer profile probe failed'),
    });
  });

  it('does not claim Windows isolation when the helper cannot create an AppContainer profile', async () => {
    const helper = path.join(tmp, 'helion-sandbox.exe');
    await fsp.writeFile(helper, 'helper');
    const policy = { ...defaultPolicy(), backend: 'windows-appcontainer' as const };
    expect(sandboxAvailable(policy, 'win32', helper)).toMatchObject({
      available: false,
      reason: expect.stringContaining('AppContainer profile probe failed'),
    });
    expect(() =>
      planSandbox({ policy, root: tmp, command: 'echo hi', platform: 'win32', helperPath: helper }),
    ).toThrow(/AppContainer profile probe failed/);
    expect(getSandboxCapabilityReport(policy, 'win32', helper)).toMatchObject({
      backend: 'windows-appcontainer',
      available: false,
      shellAllowed: false,
      filesystemReadOutside: 'unavailable',
      filesystemWriteOutside: 'unavailable',
      network: 'unavailable',
    });
  });

  it.skipIf(process.platform !== 'linux' && process.platform !== 'darwin')(
    'reports POSIX CPU enforcement but not memory/process/disk quotas',
    () => {
      const report = getSandboxCapabilityReport({ ...defaultPolicy(), backend: 'auto' });
      if (!report.available) return; // mechanism unusable on this host; availability is covered elsewhere
      expect(report.cpu).toBe('enforced');
      expect(report.memory).toBe('not enforced');
      expect(report.processCount).toBe('not enforced');
      expect(report.disk).toBe('not enforced');
      expect(report.reason).toContain('RLIMIT_CPU');
    },
  );

  it.skipIf(process.platform !== 'win32')(
    'reports Windows isolation after the helper profile probe succeeds',
    () => {
      const helper = path.resolve('packages/sandbox-helper/bin/helion-sandbox.exe');
      const policy = { ...defaultPolicy(), backend: 'windows-appcontainer' as const };
      const availability = sandboxAvailable(policy, 'win32', helper);
      if (!availability.available) return;
      expect(getSandboxCapabilityReport(policy, 'win32', helper)).toMatchObject({
        backend: 'windows-appcontainer',
        available: true,
        shellAllowed: true,
        filesystemReadOutside: 'enforced',
        filesystemWriteOutside: 'enforced',
        network: 'enforced',
        processTree: 'enforced',
        processCount: 'enforced',
        memory: 'enforced',
        cpu: 'enforced',
        disk: 'not enforced',
      });
    },
  );

  it.skipIf(process.platform !== 'darwin')('reports Seatbelt enforcement on macOS', () => {
    const policy = { ...defaultPolicy(), backend: 'macos-seatbelt' as const };
    const report = getSandboxCapabilityReport(policy, 'darwin');
    expect(report.backend).toBe('macos-seatbelt');
    expect(report.shellAllowed, report.reason).toBe(true);
    expect(report.filesystemReadOutside).toBe('enforced');
    expect(report.filesystemWriteOutside).toBe('enforced');
    expect(report.network).toBe('enforced');
  });

  it.skipIf(process.platform !== 'linux')(
    'advertises the masked Bubblewrap filesystem only after the real sandbox self-test',
    () => {
      const policy = { ...defaultPolicy(), backend: 'linux-bubblewrap' as const };
      const report = getSandboxCapabilityReport(policy, 'linux');
      expect(report).toMatchObject({
        backend: 'linux-bubblewrap',
        available: true,
        shellAllowed: true,
        filesystemReadOutside: 'enforced',
        filesystemWriteOutside: 'enforced',
        network: 'enforced',
      });
      const args = buildBubblewrapArgs({ root: tmp, allowNetwork: false });
      expect(
        args.some(
          (arg, index) => arg === '--ro-bind' && args[index + 1] === '/' && args[index + 2] === '/',
        ),
      ).toBe(false);
      expect(args).toContain('/etc');
      expect(args).toContain('/home');
      expect(args).not.toContain('--ro-bind / /');
    },
  );

  it('reports a disabled sandbox as not enforced', () => {
    expect(
      getSandboxCapabilityReport({ ...defaultPolicy(), backend: 'none' }, 'win32'),
    ).toMatchObject({
      backend: 'none',
      available: false,
      shellAllowed: true,
      filesystemWriteOutside: 'not enforced',
      network: 'not enforced',
    });
  });

  it('reports an unsupported platform as unavailable', () => {
    expect(
      getSandboxCapabilityReport(
        { ...defaultPolicy(), backend: 'auto' },
        'freebsd' as NodeJS.Platform,
      ),
    ).toMatchObject({
      backend: null,
      available: false,
      filesystemWriteOutside: 'unavailable',
      network: 'unavailable',
    });
  });
});

describe('seatbelt profile', () => {
  it('denies by default and limits writes to the project root', () => {
    const profile = buildSeatbeltProfile({ root: '/tmp/proj', allowNetwork: false });
    expect(profile).toContain('(deny default)');
    expect(profile).toContain('(allow process-exec)');
    expect(profile).toContain('(allow file-read* file-test-existence (literal "/"))');
    expect(profile).toContain('(allow file-map-executable (subpath "/System/Library"))');
    expect(profile).toContain(
      '(allow file-read* (subpath "/System/Volumes/Preboot/Cryptexes/OS"))',
    );
    expect(profile).toContain(
      '(allow file-read* (subpath "/System/Volumes/Preboot/Cryptexes/App/System"))',
    );
    expect(profile).toContain('(deny file-write*)');
    expect(profile).toContain('(allow file-write* (subpath "/tmp/proj"))');
    expect(profile).toContain('(deny network*)');
  });

  it('allows the network when the policy says so', () => {
    const profile = buildSeatbeltProfile({ root: '/tmp/proj', allowNetwork: true });
    expect(profile).toContain('(allow network*)');
  });

  it('allows only approved reads and limits writes to the project root', () => {
    const profile = buildSeatbeltProfile({ root: '/tmp/proj', allowNetwork: false });
    expect(profile).toContain('(allow file-read* (subpath "/System/Library"))');
    expect(profile).toContain('(allow file-read* (subpath "/tmp/proj"))');
    expect(profile).toContain('(allow file-read* (literal "/etc/hosts"))');
    expect(profile).toContain('(allow file-read* (literal "/private/etc/ssl/openssl.cnf"))');
    expect(profile).not.toContain('(allow file-read*)\n');
    expect(profile).toContain('(deny file-write*)');
    expect(profile).toContain('(allow file-write* (subpath "/tmp"))');
  });

  it('denies sensitive home paths after broad toolchain reads', () => {
    const profile = buildSeatbeltProfile({
      root: '/Users/alice/work',
      allowNetwork: false,
      extraReadPaths: ['/Users/alice/.bun/bin'],
      extraDenyReadPaths: ['/Users/alice/.ssh'],
    });
    expect(profile).toContain('(allow file-read* (subpath "/Users/alice/.bun/bin"))');
    expect(profile).toContain('(deny file-read* (subpath "/Users/alice/.ssh"))');
  });
});

describe('bubblewrap arguments', () => {
  it('unshares the network and the pid namespace', () => {
    const args = buildBubblewrapArgs({ root: tmp, allowNetwork: false });
    expect(args).toContain('--unshare-net');
    expect(args).toContain('--unshare-pid');
    expect(args).toContain('--die-with-parent');
    expect(args).toContain(tmp);
  });

  it('keeps the network when the policy allows it', () => {
    const args = buildBubblewrapArgs({ root: tmp, allowNetwork: true });
    expect(args).toContain('--share-net');
    expect(args).not.toContain('--unshare-net');
  });

  it('shadows sensitive home directories and files after workspace mounts', async () => {
    const privateDir = path.join(tmp, 'private');
    const credentialFile = path.join(tmp, 'credentials');
    await fsp.mkdir(privateDir);
    await fsp.writeFile(credentialFile, 'secret');
    const args = buildBubblewrapArgs({
      root: tmp,
      allowNetwork: false,
      hideReadPaths: [privateDir, credentialFile],
    });
    const projectMount = args.indexOf(tmp);
    const hiddenDirectoryMount = args.lastIndexOf(privateDir);
    const hiddenFileMount = args.lastIndexOf(credentialFile);
    expect(args.slice(hiddenDirectoryMount - 1, hiddenDirectoryMount + 1)).toEqual([
      '--tmpfs',
      privateDir,
    ]);
    expect(args.slice(hiddenFileMount - 2, hiddenFileMount + 1)).toEqual([
      '--ro-bind',
      '/dev/null',
      credentialFile,
    ]);
    expect(hiddenDirectoryMount).toBeGreaterThan(projectMount);
    expect(hiddenFileMount).toBeGreaterThan(projectMount);
  });
});

describe('the sandbox on this machine', () => {
  const policy = {
    ...defaultPolicy(),
    backend: 'auto' as const,
    allowUnisolatedWindowsShell: true,
    // These fixed commands exercise process containment, not network denial.
    allowNetwork: process.platform === 'win32',
  };
  const availability = sandboxAvailable(policy);

  it.skipIf(!availability.available)('runs a command inside the real sandbox', async () => {
    const plan = planSandbox({ policy, root: tmp, command: 'echo sandboxed' });
    const result = await exec('echo sandboxed', { cwd: tmp, sandbox: plan });
    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toContain('sandboxed');
  });

  it.skipIf(!availability.available)(
    'leaves no process running after the abort (IMP-012, sandboxed)',
    async () => {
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
    },
    30_000,
  );
});
