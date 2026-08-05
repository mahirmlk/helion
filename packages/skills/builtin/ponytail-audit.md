---
description: "Whole-repo audit for over-engineering. Like ponytail-review but scans entire codebase instead of a diff. Ranked list of what to delete, simplify, or replace with stdlib/native. Use when user says 'audit for over-engineering', 'what can I delete', 'find bloat', or /ponytail-audit."
---

ponytail-review, repo-wide. Scan the whole tree instead of a diff. Rank findings biggest cut first.

## Tags

Same as ponytail-review:
- `delete:` dead code, unused flexibility, speculative feature.
- `stdlib:` hand-rolled thing the standard library ships.
- `native:` dependency or code doing what the platform already does.
- `yagni:` abstraction with one implementation.
- `shrink:` same logic, fewer lines.

## Hunt

Deps the stdlib or platform already ships, single-implementation interfaces, factories with one product, wrappers that only delegate, dead flags and config, hand-rolled stdlib.

## Output

One line per finding, ranked: `<tag> <what to cut>. <replacement>. [path]`. End with `net: -<N> lines, -<M> deps possible.` Nothing to cut: `Lean already. Ship.`

## Boundaries

Scope: over-engineering only. Lists findings, applies nothing. One-shot. "stop ponytail-audit" or "normal mode" to revert.
