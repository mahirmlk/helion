---
description: Generate or update documentation for APIs, modules, and public interfaces
---

## Documentation Generator

Generate or update documentation for $ARGUMENTS (or the current project).

### Types of Documentation

**API Reference:**
- Read source files and extract public exports
- Document each function/method: parameters, return type, description, examples
- Document types/interfaces: fields, descriptions, usage
- Generate from JSDoc/TSDoc comments if present, or infer from code

**README:**
- Project description and purpose
- Installation instructions
- Quick start example
- Configuration reference
- API overview
- Contributing guidelines
- License

**Architecture:**
- Module structure and relationships
- Data flow diagrams (text-based)
- Key design decisions and rationale
- Dependency graph

**Changelog:**
- Generate from git history
- Group by type (features, fixes, breaking changes)
- Follow Keep a Changelog format

### Process

1. **Read existing docs**: Check what documentation already exists
2. **Read source code**: Extract documentation from code comments, types, and structure
3. **Identify gaps**: What is undocumented or outdated?
4. **Generate**: Write documentation that is accurate, concise, and useful
5. **Verify**: Every claim in the docs should be verified against the actual code

### Rules

- Never document what isn't in the code
- Prefer examples over descriptions
- Keep documentation close to the code it describes
- Use consistent formatting throughout
- Include type signatures for all public APIs
