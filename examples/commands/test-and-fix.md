---
description: Run the test suite and summarize failures
agent: build
subtask: false
---

Run the project's test suite. For each failing test, propose a concrete fix.

!`bun test 2>&1 | tail -100`

Recent commits:
!`git log --oneline -10 2>/dev/null || true`

For each failure, suggest a specific change. Focus on the smallest viable fix per failure.
