# Helion 0.1.0 shipment

Use the [release acceptance record](../releases/0.1.0/acceptance.md) for
sign-off and the [website plan](helion-website.md) for setup and navigation.

1. Test the current desktop and CLI designs together. Run type checks,
   lint, unit tests, the frontend build, CLI and sidecar smoke tests, and
   the extracted CLI edit journey. Check permission denial, approved edits,
   journal persistence and refusal when the sandbox helper is missing.
2. Run deterministic and security evaluations. Report model-driven tasks
   separately with model identity, fixture scope, method and outcomes.
   Measure startup, input, filesystem and sidecar performance. Document
   reproduction commands, host, sample counts, percentiles and gaps in the
   README. Keep packaged application timings separate from development runs.
3. Package the CLI with its matching native helper in platform-specific npm
   tarballs. Test installation from packed files with npm, pnpm and other
   supported managers. Verify version, argument forwarding and failure exits.
4. Stage Windows EXE/MSI, macOS DMG, Linux DEB and CLI archives on native
   runners. Confirm production signing credentials before tagging. Verify
   signatures, notarization, checksums, SBOMs and attestations on downloaded
   artifacts. Record clean-machine install, launch, upgrade, rollback,
   uninstall and timing results before approving public release.
5. Replace source commands with a tabbed pnpm, Yarn Classic, npm and Bun
   installer and a matching Windows, macOS and Linux desktop panel. Until
   publication, identify the unsigned Actions builds and use local package
   paths. Keep public downloads and registry publication separate from staging.
   Test unavailable releases, links, copy controls and the production build.
   Publish only approved assets with checksums.
