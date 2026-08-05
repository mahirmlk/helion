---
description: Detect breaking changes in public APIs, CLI interfaces, and configuration formats
---

## Breaking Changes Detector

Analyze the current changes for breaking changes in public surfaces.

### What to Check

**Public APIs:**
- Function/method signature changes (added/removed params, type changes)
- Removed or renamed exports
- Changed return types
- New required parameters
- Changed default values that alter behavior
- Removed or renamed types/interfaces

**CLI Interfaces:**
- Removed or renamed commands
- Changed command arguments or flags
- Changed output format (JSON structure, column names)
- Changed exit codes
- Changed default behavior

**Configuration:**
- Removed or renamed config keys
- Changed config value types
- Changed default config values
- New required config fields
- Changed config file location

**Data Formats:**
- Database schema changes (removed columns, changed types)
- File format changes (new required fields)
- API response format changes
- Event/message format changes

### Analysis

For each breaking change found:
1. **What broke**: exact description of the change
2. **Who is affected**: which consumers/users are impacted
3. **Severity**: critical (blocks upgrade) | high (requires code changes) | low (workaround exists)
4. **Migration**: how consumers should update their code
5. **Alternative**: is there a non-breaking way to achieve the same goal?

### Rules

- Compare against the last tagged release, not just the last commit
- Check both the source code and the documentation for declared public surfaces
- Consider both direct consumers and indirect consumers (via plugins, extensions)
- Flag even "additive" changes that could break exhaustive switch statements or type checks
