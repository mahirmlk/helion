---
description: Find and report duplicate or very similar code across the codebase
---

## Duplicate Code Finder

Scan the codebase for duplicate or near-duplicate code patterns.

### Approach

1. **Exact duplicates**: Find identical code blocks (3+ lines) that appear in multiple files
2. **Structural duplicates**: Find functions/methods with the same structure but different variable names
3. **Pattern duplicates**: Find repeated patterns that could be abstracted into a shared utility

### What to Report

For each duplicate found:
- **Location**: All file:line references where the duplication occurs
- **Type**: exact | structural | pattern
- **Lines**: How many lines are duplicated
- **Severity**: high (10+ lines, likely to diverge) | medium (5-9 lines) | low (3-4 lines)
- **Suggestion**: How to refactor (extract function, create shared module, use a config, etc.)

### Focus Areas

- Copy-pasted error handling blocks
- Repeated validation logic
- Similar API endpoint handlers
- Duplicated test setup/teardown
- Repeated configuration parsing
- Similar UI components that could be generalized

### Rules

- Do not modify any files
- Report only actionable findings
- Prioritize by impact (high-severity duplicates first)
