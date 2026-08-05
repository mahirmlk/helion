---
description: "Quick-reference card for all caveman modes, skills, and commands. One-shot display. Use when user says 'caveman help', 'what caveman commands', or /caveman-help."
---

Show caveman quick reference. One shot, change nothing.

## Modes

| Mode | Trigger | What change |
|------|---------|-------------|
| **Lite** | `/caveman lite` | Drop filler. Keep sentence structure. |
| **Full** | `/caveman` | Drop articles, filler, pleasantries. Fragments OK. Default. |
| **Ultra** | `/caveman ultra` | Extreme compression. Bare fragments. |
| **Wenyan** | `/caveman wenyan` | 文言文. Maximum classical terseness. |

Mode stick until changed or session end.

## Skills

| Skill | Trigger | What it do |
|-------|---------|-----------|
| **caveman-commit** | `/caveman-commit` | Terse commit messages. ≤50 char subject. |
| **caveman-review** | `/caveman-review` | One-line PR comments. |
| **caveman-compress** | `/caveman-compress <file>` | Compress .md files. ~46% input token savings. |
| **caveman-help** | `/caveman-help` | This card. |

## Deactivate

Say "stop caveman" or "normal mode". Resume with `/caveman`.

## Configure Default

Env var: `CAVEMAN_DEFAULT_MODE=ultra`. Config file: `~/.config/caveman/config.json` with `{"defaultMode": "lite"}`. Resolution: env var → config → full.
