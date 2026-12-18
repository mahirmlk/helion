# First Run

The very first time you run `helion`, the CLI walks you through provider setup via the
`helion connect` command. It writes:

- A `~/.config/helion/.env.local` (mode `0600`) with your API key.
- A `~/.config/helion/models.yaml` with a starter config.
- Permission rules live in `permissions.json`. `Allow for session` is kept in memory for the active chat. `Always for this exact action in this project` stores a project-scoped decision in `.helion/permissions.local.json` after explicit approval. Run `helion permissions revoke-project --cwd .` to clear persistent approvals for the current workspace; session approvals remain active until the chat ends.

From then on, `helion chat` starts an interactive session against the default model. If
no key is found, the CLI tells you which env vars it probed and asks you to set one.
