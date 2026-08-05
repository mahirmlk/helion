---
description: Help migrate code between frameworks, libraries, or language versions
---

## Migration Helper

Assist with migrating $ARGUMENTS (e.g., "React 17 to 18", "Express to Fastify", "Python 2 to 3").

### Phase 1: Assessment

1. **Scope**: Identify all files affected by the migration
2. **Breaking changes**: List the breaking changes between old and new versions
3. **Dependencies**: Check if related packages need updating too
4. **Risk**: Identify the highest-risk areas (custom integrations, third-party APIs)

### Phase 2: Planning

Create a migration plan with:
1. **Order**: Which files/modules to migrate first (dependencies before dependents)
2. **Strategy**: Big-bang vs incremental migration
3. **Compatibility**: Can old and new coexist during migration?
4. **Rollback**: How to revert if something breaks

### Phase 3: Execution

For each file/module:
1. Read the current code
2. Apply the migration pattern
3. Update imports and API calls
4. Run tests after each change
5. Fix any test failures

### Phase 4: Verification

1. Run the full test suite
2. Run lint/typecheck
3. Check for deprecation warnings
4. Verify the app starts/runs correctly
5. Update documentation if APIs changed

### Rules

- Migrate one module at a time
- Run tests after every change
- Keep the old code working during incremental migration
- Document any manual steps or gotchas
- Never skip tests during migration
