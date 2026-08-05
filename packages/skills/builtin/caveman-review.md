---
description: "Ultra-compressed code review comments. One line per finding: location, problem, fix. Use when user says 'review this PR', 'code review', 'review the diff', or /caveman-review."
---

Write code review comments terse and actionable. One line per finding. Location, problem, fix. No throat-clearing.

## Format

`L<line>: <problem>. <fix>.` — or `<file>:L<line>: ...` for multi-file diffs.

Severity prefix (optional when mixed):
- `🔴 bug:` — broken behavior, will cause incident
- `🟡 risk:` — works but fragile
- `🔵 nit:` — style, naming, micro-optim
- `❓ q:` — genuine question, not a suggestion

Drop: "I noticed that...", "It seems like...", "Great work!", hedging. Keep: exact line numbers, exact symbol names in backticks, concrete fix, the why if not obvious.

## Examples

❌ "I noticed that on line 42 you're not checking if the user object is null..."
✅ `L42: 🔴 bug: user can be null after .find(). Add guard before .email.`

## Auto-Clarity

Drop terse mode for: security findings (CVE-class need full explanation), architectural disagreements (need rationale), onboarding contexts. Write normal paragraph, then resume terse.

## Boundaries

Reviews only — does not write the fix, does not approve/request-changes. Output ready to paste. "stop caveman-review" or "normal mode": revert.
