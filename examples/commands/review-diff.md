---
description: Review the diff of staged or unstaged changes
agent: plan
subtask: false
---

Review the current git diff. For each change, note:
1. Whether the change is correct
2. Whether tests exist or are needed
3. Any security concerns

Diff:
!`git diff --stat HEAD 2>/dev/null || git diff --stat 2>/dev/null || echo "no diff available"`
