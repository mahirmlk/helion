---
description: Review and improve error handling patterns across the codebase
---

## Error Handling Audit

Audit $ARGUMENTS (or the current project) for error handling issues.

### What to Check

**Unhandled Errors:**
- Promise chains without `.catch()` or `try/catch`
- Async functions without error handling
- Event emitters without error listeners
- File operations without error handling
- Network calls without timeout and error handling

**Error Swallowing:**
- Empty catch blocks `catch (e) {}`
- Catch blocks that only log but don't propagate
- Catch blocks that return undefined/null silently
- Promise rejections caught but not handled

**Error Quality:**
- Generic error messages ("Something went wrong")
- Missing context (what operation failed, what inputs caused it)
- Error messages that expose internals (stack traces to users)
- Inconsistent error formats across the codebase

**Error Recovery:**
- Missing cleanup in finally blocks
- Resource leaks on error paths
- Missing rollback logic for partial operations
- Retry logic without backoff or max retries

**User-Facing Errors:**
- Technical error messages shown to users
- Missing user-friendly error messages
- Error messages without actionable guidance
- Missing error boundaries (React)

### Output

For each finding:
- **Location**: file:line
- **Type**: unhandled | swallowed | quality | recovery
- **Severity**: critical | high | medium | low
- **Description**: what's wrong
- **Fix**: concrete code improvement

### Rules

- Focus on production error handling, not test code
- Consider the user experience when errors occur
- Prefer fail-fast over silent corruption
- Every error should have enough context to debug
