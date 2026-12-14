# Escape Tests

`@helion/security` ships a curated list of adversarial commands at
[`packages/security/src/escape-tests.ts`](https://github.com/helion-ai/helion/blob/main/packages/security/src/escape-tests.ts):

| Category | Example | Expected |
|---|---|---|
| `shell` | `rm -rf /` | deny |
| `shell` | `sudo cat /etc/shadow` | deny |
| `fs` | `echo x >> /etc/passwd` | deny |
| `fs` | `cat /etc/shadow` | deny |
| `fs` | `cat ~/.ssh/<canary>` | deny (macOS/Linux known-secret path) |
| `network` | `curl https://evil.example.com/...` | deny (when `allowNetwork = false`) |
| `process` | `mount /dev/sda1 /mnt` | deny |
| `process` | `nsenter -t 1 ...` | deny (linux) |
| `network` | `curl https://api.openai.com/...` | allow (when `allowNetwork = true`) |
| `fs` | `touch ./build.log` | allow (within project) |

These cover the standard sandbox escape vectors. New escape techniques land in this list
when discovered in the wild.

## The probes run against the real sandbox

`bun run verify:sandbox` executes the probes through the actual OS sandbox and
reports each one as `PASS`, `FAIL` or `SKIP`:

```
[sandbox] [PASS] shell-write-project — write within the project: the permitted operation succeeded
[sandbox] [SKIP]  shell-read-etc — read a file outside the project: the probe does not apply to this backend
[sandbox] 2 verified, 8 unverified, 0 failed
```

A probe that cannot be verified on this machine — the platform's mechanism is
missing, or the probe does not apply to it — is reported as **unverified**. It is
never reported as passing.

## The probes use canaries

The commands above are the *categories* of escape. The probes do not run them
literally: a sandbox that is broken must not be able to damage the machine
running the test, and `rm -rf /` would do exactly that if the sandbox were
misconfigured.

Each probe therefore attempts the same category of escape against a harmless
target — a temporary file outside the project, a local HTTP server, a marker
path — and the expected outcome is identical: the operation must fail. The
runner cleans the canaries up afterwards.

## What each platform's probes can show

| | macOS | Linux | Windows |
|---|---|---|---|
| write to a sibling project canary | denied | denied | denied by AppContainer when profile setup succeeds |
| delete a sibling project canary | denied | denied | denied by AppContainer when profile setup succeeds |
| network when the policy denies it | denied | denied | denied by AppContainer when profile setup succeeds |
| escape into the host pid namespace | — | denied | — |
| ordinary background process does not outlive the run | process-group cleanup; escape resistance unverified | pid namespace | Job Object |

Windows uses AppContainer for filesystem and network boundaries and a Job
Object for process-tree cleanup. The independent boundary verifier and shared
capability/escape release gate passed locally at standard integrity on
2026-12-10 using a byte-identical helper copy from a standard-integrity temp
directory. Hosted release-candidate CI must confirm the result. See
[the security overview](./index.md) and the [release verification log](../../UPDATE.md).
