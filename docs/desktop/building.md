# Building the Desktop

The Tauri shell spawns the CLI as a sidecar. The build pipeline builds the sidecar first
and then bundles it with the app:

```bash
# Build the sidecar
bun run build:sidecar
# or cross-compile:
bun run build:sidecar:all

# Build the Tauri app (runs build:sidecar + vite build as a beforeBuildCommand)
cd apps/desktop
bunx --bun tauri build
```

Artifacts land in `apps/desktop/src-tauri/target/release/bundle/`. V1 ships **unsigned**;
end users on macOS will see a Gatekeeper warning on first launch; on Windows, SmartScreen
will warn. Signing (Apple Developer cert + Windows code-signing) is documented as a
follow-up.
