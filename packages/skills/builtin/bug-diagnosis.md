---
description: Analyze a GitHub issue, reproduce the bug, and diagnose the root cause
---

## Bug Diagnosis

Diagnose the bug described in $ARGUMENTS. Follow this systematic approach:

### Step 1: Understand the Report

- Extract: expected behavior, actual behavior, reproduction steps
- Note the environment (OS, language version, dependencies)
- Identify if this is a regression (check git log for recent changes)

### Step 2: Reproduce

- Set up the environment if needed
- Follow the reproduction steps exactly
- If no repro steps provided, attempt to reproduce from the description
- Confirm you see the same behavior

### Step 3: Investigate

- Read the relevant source files
- Trace the execution path from input to the failure point
- Check for recent changes that could have introduced the bug (`git log --oneline -20 -- <files>`)
- Look for similar patterns elsewhere in the codebase that work correctly
- Check if tests exist and whether they pass

### Step 4: Root Cause

- Identify the exact file and line where the bug originates
- Explain why the current code is wrong
- Explain why the bug manifests in the reported behavior

### Step 5: Fix

- Implement the minimal fix that addresses the root cause
- Add or update tests to prevent regression
- Verify the fix resolves the reported behavior

### Output

Provide:
1. **Root cause**: exact file:line and explanation
2. **Fix**: the code change needed
3. **Test**: a test that would have caught this
4. **Prevention**: how to avoid similar bugs in the future
