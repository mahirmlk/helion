---
description: Audit code for performance bottlenecks and suggest optimizations
---

## Performance Audit

Audit $ARGUMENTS (or the current project) for performance issues.

### What to Check

**Algorithmic:**
- O(n²) or worse algorithms where O(n) or O(n log n) is possible
- Unnecessary nested loops over the same collection
- Repeated lookups that could use a Set or Map
- Sorting when not needed

**Memory:**
- Large objects held in memory unnecessarily
- Missing cleanup of event listeners, timers, subscriptions
- Unbounded caches or collections
- Creating objects in hot loops that could be reused

**I/O:**
- N+1 database/API queries
- Missing batching for bulk operations
- Synchronous file operations in async contexts
- Missing pagination for large result sets
- Missing connection pooling

**Network:**
- Redundant API calls
- Missing caching headers
- Uncompressed payloads
- Missing debouncing/throttling for user-triggered requests

**Rendering (if applicable):**
- Unnecessary re-renders (React: missing memo, unstable references)
- Large lists without virtualization
- Expensive computations in render paths
- Missing lazy loading for images/components

### Output

For each finding:
- **Location**: file:line
- **Impact**: high | medium | low
- **Category**: algorithm | memory | io | network | rendering
- **Description**: what's slow and why
- **Fix**: concrete code change with expected improvement
- **Benchmark**: how to measure the improvement

### Rules

- Measure before optimizing (don't guess)
- Focus on hot paths first
- Prefer algorithmic improvements over micro-optimizations
- Don't sacrifice readability for minor perf gains
