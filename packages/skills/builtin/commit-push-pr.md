---
description: Stage changes, commit with a conventional message, push, and create a PR
---

## Commit, Push, and Create PR

Automate the git workflow for shipping changes.

### Steps

1. **Check status**: Run `git status` and `git diff HEAD` to understand all changes.

2. **Create branch**: If on `main`, create a feature branch:
   ```
   git checkout -b <descriptive-branch-name>
   ```

3. **Stage and commit**: Stage all relevant files and create a commit with a conventional commit message:
   - Format: `<type>(<scope>): <description>`
   - Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `perf`
   - Keep the subject line under 72 characters
   - Add a body if the change is complex (explain WHY, not WHAT)

4. **Push**: Push the branch to origin.

5. **Create PR**: Use `gh pr create` with:
   - Title matching the commit message
   - Body explaining:
     - **Why** this change is needed
     - **What** changed (summary of the diff)
     - **How** it was tested
     - Related issues (e.g., `Closes #123`)

### Rules

- Never commit secrets, API keys, or credentials
- Never force push unless explicitly requested
- If there are uncommitted changes that seem unrelated, ask before staging
- Run lint/tests before committing if the project has them configured
