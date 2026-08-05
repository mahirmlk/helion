---
description: "Compress natural language files (CLAUDE.md, todos, preferences) into caveman format to save input tokens. Preserves all technical substance, code, URLs, structure. Backup saved as FILE.original.md. Use when user says 'compress memory file', 'shrink docs', or /caveman-compress FILEPATH."
---

Compress natural language files into caveman-speak to reduce input tokens. Compressed version overwrites original. Backup saved as `<filename>.original.md`.

## Process

1. Read the target file
2. Compress prose following rules below
3. Write compressed version, backup original as `.original.md`

## Compression Rules

**Remove:** articles, filler, pleasantries, hedging, redundant phrasing ("in order to" → "to"), connective fluff.

**Preserve EXACTLY:** code blocks (fenced and indented), inline code, URLs, file paths, commands, technical terms, proper nouns, dates, versions, env vars.

**Compress:** short synonyms, fragments OK, drop "you should"/"make sure to", merge redundant bullets, keep one example where multiple show same pattern.

CRITICAL: Anything inside backticks or code blocks must be copied EXACTLY. Never modify code.

## Boundaries

ONLY compress natural language files (.md, .txt). NEVER modify: .py, .js, .ts, .json, .yaml, .env, .lock, .css, .html. If mixed content, compress ONLY prose sections. Never compress `.original.md` files.
