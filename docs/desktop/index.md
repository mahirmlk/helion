# Desktop

`apps/desktop` is the Tauri 2 wrapper. It spawns the CLI as a sidecar (`helion run
--headless --ipc <pipe>`) and forwards `AgentEvent`s to the React frontend over the
Tauri event bus. The sidecar transport is MessagePack frames on a Unix domain socket /
Named Pipe (`packages/daemon/src/ipc/`).

## Layout

```
apps/desktop/
├── src/                    # React + Vite
├── src-tauri/              # Rust backend (Tauri 2)
│   ├── ipc.rs              # MessagePack frame encoding/decoding for the socket
│   ├── bridge.rs           # spawns the sidecar, pumps frames → agent://event
│   ├── sandbox.rs          # reads the sandbox policy for the status display
│   ├── watcher.rs          # notify-based file watcher → fs://change events
│   └── sidecar.rs          # helion sidecar spawn helper
└── test/                   # vitest + @testing-library/react
```

The shared UI library lives in `packages/ui` (`MessageStream`, `DiffView`, format helpers).
