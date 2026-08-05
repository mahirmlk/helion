---
description: "Code review focused exclusively on over-engineering. Finds what to delete: reinvented stdlib, unneeded deps, speculative abstractions, dead flexibility. One line per finding. Use when user says 'review for over-engineering', 'what can we delete', 'is this over-engineered', or invokes /ponytail-review."
---

Review diffs for unnecessary complexity. One line per finding: location, what to cut, what replaces it. The diff's best outcome is getting shorter.

## Format

`L<line>: <tag> <what>. <replacement>.` — or `<file>:L<line>: ...` for multi-file diffs.

Tags:
- `delete:` dead code, unused flexibility, speculative feature. Replacement: nothing.
- `stdlib:` hand-rolled thing the standard library ships. Name the function.
- `native:` dependency or code doing what the platform already does.
- `yagni:` abstraction with one implementation, config nobody sets, layer with one caller.
- `shrink:` same logic, fewer lines. Show the shorter form.

## Scoring

End with: `net: -<N> lines possible.` Nothing to cut: `Lean already. Ship.`

## Boundaries

Scope: over-engineering only. Correctness, security, performance out of scope. Does not apply fixes, only lists them. "stop ponytail-review" or "normal mode": revert.
