---
description: Monitor a PR for CI failures, review comments, and auto-fix branch-related issues
---

## PR Monitor

Monitor the current or specified PR for CI status, review feedback, and mergeability.

### Usage

Provide a PR number or URL as $ARGUMENTS. If none, infer from the current branch.

### Workflow

1. **Snapshot PR state**: Check CI status, review comments, mergeability
2. **Classify CI failures**:
   - **Branch-related**: failures in code changed by this PR → fix and push
   - **Flaky**: transient infra issues → retry failed jobs
   - **Unrelated**: failures in code not touched by this PR → report to user
3. **Process review comments**:
   - Actionable and correct → fix code, commit, push
   - Non-actionable → surface to user with suggested response
   - Already addressed → mark as resolved
4. **Report status**: Provide concise updates on PR health

### Commands

- Check CI: `gh run list --branch <branch> --limit 5`
- View failed logs: `gh run view <run-id> --log-failed`
- Retry failed: `gh run rerun <run-id> --failed`
- View PR: `gh pr view <number> --json reviews,statusCheckRollup,mergeable`
- View comments: `gh pr view <number> --comments`

### Rules

- Only fix branch-related CI failures (not flaky or infrastructure)
- Never post comments on review threads without user approval
- Commit messages: `fix: address CI failure on PR #<n>` or `fix: address review feedback`
- Continue monitoring until PR is merged/closed or user says stop
