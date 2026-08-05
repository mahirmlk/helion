# Desktop

`apps/desktop` is the Tauri 2 wrapper. It spawns the CLI as a sidecar (`helion run
--headless`) and pipes `AgentEvent`s to the React frontend over the Tauri event bus.

## Layout

```
apps/desktop/
├── src/                    # React + Vite
├── src-tauri/              # Rust backend (Tauri 2)
│   ├── bridge.rs           # spawns the sidecar, pumps events
│   ├── sandbox.rs          # per-OS sandbox backend + policy loader
│   ├── watcher.rs          # notify-based file watcher → fs://change events
│   └── sidecar.rs          # helion sidecar spawn helper
└── test/                   # vitest + @testing-library/react
```

The shared UI library lives in `packages/ui` (`MessageStream`, `DiffView`, format helpers).
