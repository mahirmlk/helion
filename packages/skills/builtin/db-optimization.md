---
description: Analyze and optimize database queries, schemas, and migrations
---

## Database Optimization

Analyze and optimize database usage in the project.

### Query Optimization

- Identify N+1 queries (loading related data in loops)
- Find missing indexes for frequently queried columns
- Detect inefficient queries (SELECT *, unbounded queries, missing pagination)
- Suggest query rewrites for better performance
- Identify opportunities for caching

### Schema Review

- Normalize/denormalize as appropriate
- Identify missing constraints (foreign keys, unique, not null)
- Review data types for efficiency
- Check for missing indexes on join columns
- Review naming conventions

### Migration Safety

- Check for destructive migrations (dropping columns, tables)
- Ensure migrations are reversible
- Review for data loss risks
- Suggest zero-downtime migration strategies
- Check for lock-heavy operations on large tables

### Connection Management

- Check for connection pool configuration
- Identify connection leaks
- Review connection timeout settings
- Check for proper connection cleanup

### Output

- Query optimization suggestions with expected improvement
- Schema improvement recommendations
- Migration safety checklist
- Connection management recommendations

### Rules

- Measure before optimizing (use EXPLAIN, profiling)
- Consider the trade-offs of each optimization
- Prioritize correctness over performance
- Document any non-obvious optimizations
