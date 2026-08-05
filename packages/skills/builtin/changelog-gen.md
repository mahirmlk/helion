---
description: Generate a changelog from git history following Keep a Changelog format
---

## Changelog Generator

Generate or update a CHANGELOG.md from git history.

### Steps

1. **Find the last tag**: Run `git describe --tags --abbrev=0` to find the last release tag.

2. **Get commits since tag**: Run `git log <tag>..HEAD --oneline --no-merges` to get all commits since the last release.

3. **Categorize commits**: Group by conventional commit type:
   - `feat:` → **Added** (new features)
   - `fix:` → **Fixed** (bug fixes)
   - `perf:` → **Changed** (performance improvements)
   - `refactor:` → **Changed** (code improvements)
   - `docs:` → **Documentation**
   - `test:` → **Testing**
   - `chore:` → **Maintenance**
   - `breaking:` or `BREAKING CHANGE` → **Breaking Changes** (top of changelog)
   - `security:` → **Security**

4. **Format**: Use [Keep a Changelog](https://keepachangelog.com/) format:
   ```markdown
   ## [version] - YYYY-MM-DD

   ### Added
   - Feature description (commit hash)

   ### Fixed
   - Bug fix description (commit hash)

   ### Changed
   - Change description (commit hash)
   ```

5. **Suggest version**: Based on the changes:
   - Breaking changes → major bump
   - New features → minor bump
   - Bug fixes only → patch bump

### Rules

- Never include internal/chore commits in the changelog
- Group related commits into single entries
- Write from the user's perspective (what changed for them, not implementation details)
- Include the commit hash for traceability
