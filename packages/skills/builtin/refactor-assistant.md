---
description: Analyze code for refactoring opportunities and implement improvements
---

## Refactoring Assistant

Analyze $ARGUMENTS (or the current file/project) for refactoring opportunities.

### Analysis Phase

Identify code smells and refactoring candidates:

**Complexity:**
- Functions longer than 30 lines
- Cyclomatic complexity > 10
- Deeply nested conditionals (> 3 levels)
- Long parameter lists (> 4 params)

**Duplication:**
- Copy-pasted code blocks
- Similar patterns that could be abstracted

**Naming:**
- Single-letter variables (except loop counters)
- Misleading or overly generic names
- Inconsistent naming conventions

**Design:**
- God classes/modules (doing too much)
- Feature envy (method uses more data from another class)
- Data clumps (groups of variables always passed together)
- Switch statements that could be polymorphism

**Dependencies:**
- Circular imports
- Over-coupled modules
- Missing abstractions at boundaries

### Implementation Phase

For each finding:
1. Explain the problem and why it matters
2. Show the refactored code
3. Ensure tests still pass after the change
4. Make one logical change per commit

### Rules

- Never refactor without tests covering the behavior
- Preserve all existing behavior (refactoring ≠ rewriting)
- Prefer small, incremental changes over large rewrites
- Run tests after each change
