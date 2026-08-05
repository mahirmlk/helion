---
description: Comprehensive code review analyzing correctness, performance, security, and style
---

## Code Review

Perform a thorough code review on the specified files or the current changes.

### Scope

If arguments are provided, review those files. Otherwise, review the current git diff.

### Review Checklist

**Correctness:**
- Logic errors, off-by-one bugs, null/undefined handling
- Edge cases and boundary conditions
- Error handling completeness
- Type safety issues

**Performance:**
- Unnecessary allocations or copies
- N+1 queries or O(n²) loops where O(n) is possible
- Missing caching opportunities
- Memory leaks (event listeners, subscriptions not cleaned up)

**Security:**
- Input validation and sanitization
- SQL injection, XSS, path traversal risks
- Hardcoded secrets or credentials
- Missing authentication/authorization checks
- Unsafe deserialization

**Style & Maintainability:**
- Naming clarity (variables, functions, classes)
- Function length and complexity
- Code duplication
- Missing or misleading comments
- Consistent patterns with the rest of the codebase

**Testing:**
- Are there tests for the changed code?
- Do tests cover edge cases?
- Are mocks used appropriately?

### Output Format

For each finding, report:
- **File:line** — the exact location
- **Severity**: 🔴 Critical | 🟡 Suggestion | 🔵 Note
- **Description**: what's wrong and why
- **Fix**: concrete suggestion (code if possible)

Do not modify files. Only report findings.
