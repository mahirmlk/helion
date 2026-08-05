# Troubleshooting

## "Helion sidecar not found"

The desktop banner at the top of the window appears. Build the sidecar:

```bash
bun run build:sidecar
```

or set `HELION_SIDECAR_PATH` to an existing binary.

## Permission prompts never get a decision

The `permission_required` event has a `requestId` that must round-trip back through
`resolvePermission`. Make sure your session isn't hitting a `deny` rule in
`permissions.json` first.

## File watcher never fires

The watcher is bound on `start_session`. Restart the session to pick up changes to
`HELION_SANDBOX` or `HELION_POLICY_FILE`.
