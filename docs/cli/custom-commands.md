# Custom Commands

Drop a Markdown file into `.helion/commands/`, `~/.helion/commands/`, or include one inline
in `models.yaml`. Frontmatter controls the agent, model, and template; the body supports
`$ARGUMENTS`, positional args, `!\`shell\`` injection, and `@file` inlining.

```markdown
---
description: Run tests with coverage and suggest fixes
agent: build
model: anthropic/claude-sonnet-4-5
subtask: true
---

Run the full test suite with coverage. Focus on failing tests.
Here is the current state of the repo:

!`bun test 2>&1 | tail -50`
!`git log --oneline -5`

For each failing test, suggest a concrete fix.
```

Invocation: `/coverage` (or `/coverage some-arg` with `$ARGUMENTS`).

Substitution rules:

1. `$ARGUMENTS` → everything after the command name.
2. `$1..$N` → individual positional args (whitespace-split).
3. `!\`cmd\`` → execute `cmd` via `shell/exec` in cwd, replace with stdout.
4. `@relative/path` → read file relative to cwd, inline content.
5. The remaining text becomes the user message.

A user command with the same name as a built-in (`/help`, `/init`, etc.) overrides the
built-in. The override is logged to the session and the user is warned on first override.
