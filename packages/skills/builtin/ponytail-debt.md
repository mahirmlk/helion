---
description: "Harvest ponytail: comments into a tracked debt ledger. Greps whole tree for ponytail: markers and builds a ledger so deferrals don't rot. Use when user says 'ponytail debt', 'track deferred work', or /ponytail-debt."
---

Harvest every `ponytail:` comment in this repository into a debt ledger. Grep the whole tree for comment markers (`grep -rnE '(#|//) ?ponytail:' .`, skipping node_modules/.git/build output).

One row per marker, grouped by file: `<file>:<line>, <what was simplified>. ceiling: <the limit>. upgrade: <the trigger>.`

Tag any marker that names no upgrade path as `no-trigger` — those rot silently.

End with count of markers and how many lack a trigger. If none: `No ponytail: debt. Clean ledger.`

Report only, change nothing.
