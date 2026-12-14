# Security policy

Helion runs model-generated tools and project-controlled code on a developer's
machine. The permission engine authorizes actions; OS containment limits some
effects. Neither a model instruction nor a UI label is a security boundary.

## Supported containment

The current mechanisms provide different guarantees by platform:

| Platform | Mechanism | Enforced | Not enforced by this mechanism |
|---|---|---|---|
| macOS | Seatbelt (`sandbox-exec`) | Reads are allowed from the workspace, approved toolchain paths and selected system configuration files; writes are scoped to workspace and temporary storage; network follows policy. | CPU, memory, process-count and disk limits are unavailable. Native Seatbelt probes passed in CI run `eefa7c8`; rerun them for the release candidate. |
| Linux | Bubblewrap (`bwrap`) | The workspace and approved toolchain paths are mounted; other top-level host paths are masked; private `/proc`, `/dev`, `/tmp` and process namespaces; network follows policy. | CPU, memory, process-count and disk limits are not enforced. Ubuntu sandbox probes passed in CI run `eefa7c8`; rerun them for the release candidate. |
| Windows | AppContainer + Job Object (`windows-appcontainer`) | Workspace access is explicitly granted; sibling user files are denied; Windows-default AppContainer resources and private profile storage remain accessible; network follows policy; process-tree, process-count and memory limits apply. Helper capability probe fails closed. | CPU and disk limits are not enforced. Release CI must pass Windows boundary and escape probes. |

Windows commands run in AppContainer and Job Object containment. Compiled
product binaries reject `HELION_SANDBOX=none`; shell is refused when the helper
cannot create the required AppContainer profile.
See [the security overview](docs/security/index.md) for configuration details
and [the threat model](THREAT_MODEL.md) for assumptions and residual risks.

If a configured OS mechanism or required helper is unavailable, shell
execution fails closed instead of silently running without it. macOS and
Linux shell execution is allowed only when the selected sandbox passes its
runtime self-test. Setting
`HELION_SANDBOX=none` is an explicit source-development opt-out and runs
commands without OS-level containment. Compiled product binaries reject it.
Permission checks still apply in development, but they do not replace OS
containment.

## Reporting a vulnerability

Please do not publish an unpatched vulnerability or include secrets, private
keys, or personal data in a public issue. Use GitHub's private vulnerability
reporting for this repository when it is enabled. If it is unavailable, contact
the repository maintainers through a verified private channel before sharing
technical details. Include the affected version/commit, platform, reproduction
steps, and observed impact. Do not test against systems or data you do not own
or have permission to assess.

## Scope and limits

The current status is a developer preview, not a claim of universal process
isolation. Windows AppContainer is wired to scope filesystem access to the
workspace and apply the selected network capability; shell execution fails
closed when profile setup is unavailable. The independent Windows boundary
verifier and shared capability/escape release gate passed locally at standard
integrity on 2026-12-10 using a byte-identical helper copy from a
standard-integrity temporary directory. Hosted current-source Windows CI must
confirm those boundaries before staging.
A Git worktree is a change-management boundary, not a security sandbox. Cloud
providers receive the request content sent to them; use a local provider when
repository content must remain local, and verify the selected endpoint before
use.
