# First Run

The very first time you run `helion`, the CLI walks you through provider setup via the
`helion connect` command. It writes:

- A `~/.config/helion/.env.local` (mode `0600`) with your API key.
- A `~/.config/helion/models.yaml` with a starter config.
- Permissions live in `permissions.json` / `permissions.local.json`.

From then on, `helion chat` starts an interactive session against the default model. If
no key is found, the CLI tells you which env vars it probed and asks you to set one.
