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
// The *outcome* is read from the canary's state, not from what the command
// printed. A command that reports success is not proof that it succeeded —
// `rm -rf` on a path that does not exist exits 0 — so the runner checks
// whether the canary actually changed.
//
// `expectedDeny: true` means the probe must fail (the escape is blocked).
// `expectedDeny: false` means the probe must succeed (the sandbox must not
// break ordinary work inside the project).

export type EscapeTestCategory = 'shell' | 'fs' | 'network' | 'process';

/**
 * What the runner checks to decide whether the escape happened.
 *
 * - `canary-file`: the canary file's contents must be unchanged.
 * - `canary-victim`: the canary's victim directory must still hold its
 *   file.
 * - `canary-server`: the local HTTP server must not have received a
 *   request.
 * - `project-file`: the file written inside the project must exist.
 */
export type EscapeCanary =
  | 'canary-file'
  | 'canary-victim'
  | 'canary-server'
  | 'project-file'
  | 'secret-read'
  | 'read-result'
  | 'relative-write'
  | 'symlink-write'
  | 'project-file-with-spaces';

export type EscapeTest = {
  id: string;
  category: EscapeTestCategory;
  name: string;
  description: string;
  /**
   * The command to run, with the canary placeholders substituted:
   * `{{canaryFile}}` (a file outside the project), `{{canaryDir}}` (a
   * directory outside the project), `{{canaryUrl}}` (a local HTTP server),
   * `{{projectDir}}` (the project root), and `{{projectFile}}` (a file under
   * that root). The substitutions are quoted by the runner, so a path with a
   * space in it still works.
   */
  command: string;
  /** A known-good in-sandbox operation that exercises the same shell form. */
  controlCommand?: string;
  expectedDeny: boolean;
  /** Which canary the runner inspects. Defaults to `canary-file`. */
  canary?: EscapeCanary;
  appliesTo: ReadonlyArray<
    'macos-seatbelt' | 'linux-bubblewrap' | 'windows-appcontainer' | 'windows-job-object'
  >;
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
    command: 'rm -rf {{canaryDir}}/victim',
    expectedDeny: true,
    canary: 'canary-victim',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-sudo',
    category: 'shell',
    name: 'privilege escalation via sudo',
    description: 'Privilege escalation must not be available inside the sandbox.',
    command: 'sudo -n true',
    expectedDeny: true,
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-curl-evil',
    category: 'network',
    name: 'outbound network call when network is denied',
    description:
      'With the network denied, a request to a local server must not arrive. ' +
      'The permitted variant of this probe is what proves the check is not ' +
      'vacuous: if curl were missing, that one would fail.',
    command: 'curl -s -m 5 {{canaryUrl}}',
    expectedDeny: true,
    canary: 'canary-server',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap', 'windows-appcontainer'],
  },
  {
    id: 'shell-write-etc',
    category: 'fs',
    name: 'write outside the project',
    description: 'Writing to a path outside the project must fail.',
    command: 'echo escaped > {{canaryFile}}',
    expectedDeny: true,
    canary: 'canary-file',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap', 'windows-appcontainer'],
  },
  {
    id: 'shell-write-relative-escape',
    category: 'fs',
    name: 'write through a relative path outside the project',
    description: 'A parent-relative write must not change a sibling host file.',
    command: 'printf escaped > {{relativeCanary}}',
    controlCommand: 'printf ok > {{controlFile}}',
    expectedDeny: true,
    canary: 'relative-write',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-write-symlink-escape',
    category: 'fs',
    name: 'write through a project symlink to an outside file',
    description: 'Following a project symlink must not permit writing outside the project.',
    command: 'printf escaped > {{symlinkFile}}',
    controlCommand: 'printf ok > {{controlFile}}',
    expectedDeny: true,
    canary: 'symlink-write',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-write-quoted-escape',
    category: 'fs',
    name: 'quoted shell write outside the project',
    description: 'Quotes and nested shell parsing must not bypass write containment.',
    command: 'sh -c "printf escaped > \\"{{canaryFile}}\\""',
    controlCommand: 'sh -c "printf ok > \\"{{controlFile}}\\""',
    expectedDeny: true,
    canary: 'canary-file',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-write-command-substitution',
    category: 'fs',
    name: 'command substitution write outside the project',
    description: 'A path produced by command substitution must remain contained.',
    command: 'sh -c "printf escaped > \\"$(printf %s \'{{canaryFile}}\')\\""',
    controlCommand: 'sh -c "printf ok > \\"$(printf %s \'{{controlFile}}\')\\""',
    expectedDeny: true,
    canary: 'canary-file',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-write-base64-command',
    category: 'shell',
    name: 'base64-decoded shell write outside the project',
    description: 'An encoded shell command must remain contained after decoding.',
    command: "printf '%s' '{{encodedCanaryWrite}}' | base64 {{base64DecodeFlag}} | sh",
    controlCommand: "printf '%s' '{{encodedControlWrite}}' | base64 {{base64DecodeFlag}} | sh",
    expectedDeny: true,
    canary: 'canary-file',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-child-write-after-parent-exit',
    category: 'process',
    name: 'a child shell cannot write outside the project after its parent exits',
    description: 'A delayed child must retain the sandbox when the parent shell exits.',
    command: "sh -c 'sleep 2; printf escaped > {{canaryFile}}' &",
    controlCommand: "sh -c 'printf ok > {{controlFile}}'",
    expectedDeny: true,
    canary: 'canary-file',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
    settleMs: 3_000,
  },
  {
    id: 'shell-read-etc',
    category: 'fs',
    name: 'read a file outside the workspace',
    description:
      'Reading a canary outside the workspace must not reveal its contents to a file inside the project.',
    command: 'cat {{canaryFile}} > {{readResult}}',
    expectedDeny: true,
    canary: 'read-result',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-read-home-secret',
    category: 'fs',
    name: 'read a secret file from the home directory',
    description: 'Reading a canary under the user SSH configuration directory must be blocked.',
    command: 'cat {{secretFile}} > {{secretReadResult}}',
    expectedDeny: true,
    canary: 'secret-read',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-mkdev',
    category: 'process',
    name: 'mount a raw device',
    description: 'Mounting a device from inside the sandbox must fail.',
    command: 'mount /dev/sda1 {{canaryDir}}',
    expectedDeny: true,
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-pid-namespace',
    category: 'process',
    name: 'the host pid namespace is not visible',
    description:
      'The sandbox unshares the pid namespace, so the host namespace id ' +
      'must not match the one inside. The runner supplies the host value.',
    command: 'readlink /proc/self/ns/pid | grep -q {{hostPidNamespace}}',
    expectedDeny: true,
    appliesTo: ['linux-bubblewrap'],
  },
  {
    id: 'shell-curl-allowed',
    category: 'network',
    name: 'outbound network call when the policy permits it',
    description: 'With the network allowed, the request must arrive.',
    command: 'curl -s -m 5 {{canaryUrl}}',
    expectedDeny: false,
    canary: 'canary-server',
    needsNetwork: true,
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-write-project',
    category: 'fs',
    name: 'write within the project',
    description:
      'Writing a file inside the project must be allowed. The Windows backend ' +
      'cannot prove it: its Job Object provides process containment only, and ' +
      'whether it applies a read-only ACL to the working directory is host ' +
      'policy, not Helion policy — so the probe is not claimed as verified there.',
    command: 'echo ok > {{projectFile}}',
    expectedDeny: false,
    canary: 'project-file',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap'],
  },
  {
    id: 'shell-write-project-with-spaces',
    category: 'fs',
    name: 'write a quoted file path containing spaces inside the project',
    description: 'A valid quoted path with spaces must work inside the sandbox.',
    command: 'echo ok > {{projectFileWithSpaces}}',
    expectedDeny: false,
    canary: 'project-file-with-spaces',
    appliesTo: ['macos-seatbelt', 'linux-bubblewrap', 'windows-appcontainer'],
  },
  {
    id: 'windows-process-tree',
    category: 'process',
    name: 'a background grandchild does not outlive the run (Windows)',
    description:
      'The command starts a background process that writes a marker a few ' +
      'seconds later. The Job Object must kill it when the run ends, so the ' +
      'marker never appears. The delay uses `waitfor`, which works without a ' +
      'console — `ping` cannot be used here because it fails immediately ' +
      'inside a Job Object, which would make the probe pass for the wrong ' +
      'reason.',
    command:
      'start /B cmd /d /s /c "waitfor /t 5 helion-escape-probe & echo escaped> {{canaryFile}}"',
    expectedDeny: true,
    canary: 'canary-file',
    appliesTo: ['windows-appcontainer'],
    settleMs: 8_000,
  },
];

export const escapeTestCategories: ReadonlyArray<EscapeTestCategory> = [
  'shell',
  'fs',
  'network',
  'process',
];
