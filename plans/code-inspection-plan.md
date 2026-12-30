# Code Inspection Implementation Plan

Helion 0.1.0 · TypeScript, Bun, Tauri, Rust, Next.js · 2026-12-28

Inventory of 1,116 tracked files. Review focused on CLI and desktop distribution, tests, dependencies, permission boundaries and deployment.

## Deployment verdict

BLOCKED

The release workflow builds three platforms and assembles a draft. The production environment lacks the signing credentials that the tag builds require. The most consequential risk is distributing an unverified executable that has access to developer workspaces. A stale release claim and an unverified download would compound that risk. Deployment owns the principal findings.

## Findings

| ID | Severity | Location | Evidence and action | Effort |
|---|---|---|---|---|
| 1 | P0 | .github/workflows/ci.yml:343, docs/releases/0.1.0/acceptance.md:19 | The production and repository secret lists were empty. Configure signing, verify downloaded signatures and provenance, and record clean-machine checks before publication. | L |
| 2 | P1 | scripts/build-cli.mjs:48, scripts/validate-release-assets.mjs:49 | Each native CLI needs a matching broker. The existing archive list has no package-manager artifact. Pack both binaries together and test installed edits on each target. | M |
| 3 | P1 | README.md:27, .github/workflows/ci.yml:286 | The tag workflow stops at a draft. Verify published assets before offering downloads and retain a source path until then. | M |
| 4 | P2 | README.md:232, docs/releases/0.1.0/acceptance.md:28 | Earlier measurements predate the UI changes. Refresh tests and timings and label model-assisted checks separately. | S |

## Delivery checklist

1. Verify the working tree, locked dependencies, permission checks and isolated edit journey.
2. Build and install native packages on matching runners. Check package contents, checksums, provenance and website fallbacks.
3. Record clean-machine results and human approval, then publish the verified draft. Follow the [shipment plan](../docs/plans/shipment.md).

BLOCKED
