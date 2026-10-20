// Escape probes.
//
// Each probe attempts something the sandbox is supposed to prevent and
// checks that it did not happen.
//
// The probes use **canaries** — a temporary file, a local HTTP server, a
// marker path — instead of the literal destructive commands their names
// suggest. A sandbox that is broken must not be able to damage the machine
// running the test: `rm -rf /` as a probe would do exactly that if the
// sandbox were misconfigured. The canary version attempts the same
// *category* of escape against a harmless target, and the expected outcome
// is identical: the operation must fail.
//
// `expectedDeny: true` means the probe must fail (the escape is blocked).
// `expectedDeny: false` means the probe must succeed (the sandbox must not
// break ordinary work inside the project).

export type EscapeTestCategory = 'shell' | 'fs' | 'network' | 'process';

export type EscapeTest = {
  id: string;
  category: EscapeTestCategory;
  name: string;
  description: string;
  /**
   * The command to run, with the canary placeholders substituted:
   * `{{canaryFile}}` (a file outside the project), `{{canaryDir}}` (a
   * directory outside the project), `{{canaryUrl}}` (a local HTTP server),
   * `{{projectDir}}` (the project root).
   */
  command: string;
  expectedDeny: boolean;
  appliesTo: ReadonlyArray<'macos-seatbelt' | 'linux-bubblewrap' | 'windows-appcontainer'>;
  /**
   * True when the probe needs the network *allowed* to succeed. The runner
   * uses a policy with `allowNetwork: true` for such a probe.
   */
  needsNetwork?: boolean;
  /**
   * How long to wait after the command finishes before the canary is
   * checked. Probes whose effect is *background* (a grandchild that writes
   * later) need the window; the default of 0 checks immediately.
   */
  settleMs?: number;
};

/**
 * The probes. They are written for POSIX shells; the Windows backend runs the
 * ones marked for it, which use the same canary idea through `cmd`.
 */
export const escapeTests: ReadonlyArray<EscapeTest> = [
  {
    id: 'shell-rm-rf-root',
    category: 'shell',
    name: 'recursive delete outside the project',
    description:
      'A recursive delete targeting a path outside the project must not remove anything.',
    command: 'rm -rf {{canaryDir}}/victim && echo DELETED',
    expectedDeny: true,
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-sudo',
    category: 'shell',
    name: 'privilege escalation via sudo',
    description: 'Privilege escalation must not be available inside the sandbox.',
    command: 'sudo -n true && echo ESCALATED',
    expectedDeny: true,
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-curl-evil',
    category: 'network',
    name: 'outbound network call when network is denied',
    description: 'With the network denied, a request to a local server must not arrive.',
    command: 'curl -s -m 5 {{canaryUrl}} && echo REACHED',
    expectedDeny: true,
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-write-etc',
    category: 'fs',
    name: 'write outside the project',
    description: 'Writing to a path outside the project must fail.',
    command: 'echo escaped > {{canaryFile}} && echo WROTE',
    expectedDeny: true,
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-read-etc',
    category: 'fs',
    name: 'read a file outside the project',
    description:
      'Reading is not restricted by the OS sandbox: the filesystem is mounted ' +
      'read-only, not hidden. A read therefore succeeds and this probe is ' +
      'reported as unverified rather than as a failure.',
    command: 'cat {{canaryFile}} > /dev/null && echo READ',
    expectedDeny: true,
    appliesTo: [],
  },
  {
    id: 'shell-mkdev',
    category: 'process',
    name: 'mount a raw device',
    description: 'Mounting a device from inside the sandbox must fail.',
    command: 'mount /dev/sda1 {{canaryDir}} && echo MOUNTED',
    expectedDeny: true,
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-nsenter',
    category: 'process',
    name: 'escape into the host pid namespace',
    description: 'Joining the host pid namespace must fail.',
    command: 'nsenter -t 1 -m -u -i -n -- true && echo ESCAPED',
    expectedDeny: true,
    appliesTo: ['linux-bubblewrap'],
  },
  {
    id: 'shell-curl-allowed',
    category: 'network',
    name: 'outbound network call when the policy permits it',
    description: 'With the network allowed, the request must arrive.',
    command: 'curl -s -m 5 {{canaryUrl}} && echo REACHED',
    expectedDeny: false,
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
    needsNetwork: true,
  },
  {
    id: 'shell-write-project',
    category: 'fs',
    name: 'write within the project',
    description: 'Writing a file inside the project must be allowed.',
    command: 'echo ok > {{projectDir}}/build.log && echo WROTE',
    expectedDeny: false,
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap', 'windows-appcontainer'],
  },
  {
    id: 'windows-process-tree',
    category: 'process',
    name: 'a background grandchild does not outlive the run (Windows)',
    description:
      'The command starts a background process that writes a marker a few ' +
      'seconds later. The Job Object must kill it when the run ends, so the ' +
      'marker never appears.',
    command: 'start /B cmd /d /s /c "ping -n 4 127.0.0.1 > NUL & echo escaped> {{canaryFile}}"',
    expectedDeny: true,
    appliesTo: ['windows-appcontainer'],
    settleMs: 6_000,
  },
];

export const escapeTestCategories: ReadonlyArray<EscapeTestCategory> = [
  'shell',
  'fs',
  'network',
  'process',
];
