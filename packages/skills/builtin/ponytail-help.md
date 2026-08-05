---
description: "Quick reference for ponytail levels, skills, and commands. One-shot display. Use when user says 'ponytail help', 'what ponytail commands', or /ponytail-help."
---

Show the ponytail quick reference. One shot, change nothing.

Levels:
- `/ponytail lite` — build what's asked, name lazier alternative
- `/ponytail` (full) — default ladder: YAGNI → stdlib → native → one line → minimum
- `/ponytail ultra` — deletion before addition, challenges requirement

Commands:
- `/ponytail-review` — over-engineering review of current changes
- `/ponytail-audit` — whole-repo over-engineering audit
- `/ponytail-debt` — harvest ponytail: comments into tracked ledger
- `/ponytail-help` — this card

Deactivate: "stop ponytail", "normal mode", or `/ponytail off`. Resume with `/ponytail`.

Default mode is `full`. Change via `PONYTAIL_DEFAULT_MODE` env var (off|lite|full|ultra) or config file at `~/.config/ponytail/config.json` with `{"defaultMode": "lite"}`. Resolution: env var → config file → full.
