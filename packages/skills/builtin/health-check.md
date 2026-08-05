---
description: Analyze codebase health: complexity, duplication, test coverage, and tech debt
---

## Codebase Health Check

Perform a comprehensive health analysis of the codebase.

### Metrics

**Complexity:**
- Files with high cyclomatic complexity (>15)
- Functions with too many branches
- Deeply nested code (>4 levels)
- Long functions (>50 lines)
- Long files (>500 lines)

**Duplication:**
- Exact code duplicates (3+ lines)
- Similar patterns that could be abstracted
- Copy-pasted error handling
- Duplicated configuration

**Test Coverage:**
- Files without any tests
- Critical paths without test coverage
- Test quality (are tests meaningful or just boilerplate?)
- Test-to-code ratio per module

**Dependencies:**
- Outdated packages
- Unused dependencies
- Missing peer dependencies
- License conflicts
- Security vulnerabilities

**Code Quality:**
- Lint warnings and errors
- Type safety issues (any usage, type assertions)
- Error handling patterns (unhandled promises, missing catch blocks)
- Console.log/debug statements left in production code

**Architecture:**
- Circular dependencies
- God modules (doing too much)
- Missing abstractions at boundaries
- Inconsistent patterns across modules

### Output

- Overall health score (A-F)
- Summary of findings by category
- Top 5 issues to address (by impact)
- Recommended actions with priority
- Trend analysis if previous reports exist

### Rules

- Be specific: file:line references for every finding
- Prioritize by impact, not by count
- Distinguish critical issues from style preferences
- Provide actionable recommendations
