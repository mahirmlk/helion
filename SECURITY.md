# Security policy

Helion runs model-generated tools and project-controlled code on a developer's
machine. The permission engine authorizes actions; OS containment limits some
effects. Neither a model instruction nor a UI label is a security boundary.

## Supported containment

The current mechanisms provide different guarantees by platform:

| Platform | Mechanism | Enforced | Not enforced by this mechanism |
|---|---|---|---|
| macOS | Seatbelt (`sandbox-exec`) | Reads are allowed from the workspace, approved toolchain paths and selected system configuration files; writes are scoped to workspace and temporary storage; network follows policy. | CPU, memory, process-count and disk limits are unavailable; native macOS verification is pending. |
| Linux | Bubblewrap (`bwrap`) | The workspace and approved toolchain paths are mounted; other top-level host paths are masked; private `/proc`, `/dev`, `/tmp` and process namespaces; network follows policy. | CPU, memory, process-count and disk limits are not enforced. WSL2 probes pass; native Ubuntu CI evidence is pending. |
| Windows | Job Object (`windows-job-object`) | Process descendants are contained and terminated with the run; process-count and memory limits apply. | Filesystem access and network access are not isolated; shell execution is refused by default. |

`windows-appcontainer` is a deprecated configuration alias for
`windows-job-object`. Helion does not currently create a Windows AppContainer.
Setting `HELION_UNSAFE_WINDOWS_SHELL=1` explicitly enables shell commands under
process-only containment; those commands can read and modify files available
to the user and access the network. The setting is ignored in project policy
files.
See [the security overview](docs/security/index.md) for configuration details
and [the threat model](THREAT_MODEL.md) for assumptions and residual risks.

If a configured OS mechanism or required helper is unavailable, shell
execution fails closed instead of silently running without it. macOS and
Linux shell execution is allowed only when the selected sandbox passes its
runtime self-test. Setting
`HELION_SANDBOX=none` is an explicit operator opt-out and runs commands without
OS-level containment. Permission checks still apply, but they do not replace
OS containment.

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
isolation. In particular, Windows shell commands can still read and modify
files accessible to the current user and can access the network. A Git worktree
is a change-management boundary, not a security sandbox. Cloud providers
receive the request content sent to them; use a local provider when repository
content must remain local, and verify the selected endpoint before use.
