---
description: Review and improve TypeScript type safety across the codebase
---

## Type Safety Audit

Audit the TypeScript codebase for type safety issues.

### What to Check

**Unsafe Types:**
- `any` usage (explicit and implicit)
- `as` type assertions (especially `as unknown as X`)
- `@ts-ignore` and `@ts-expect-error` comments
- `!` non-null assertions
- Loose typing that bypasses the compiler

**Missing Types:**
- Functions without return type annotations
- Untyped callback parameters
- Missing generic constraints
- Implicit `any` from untyped imports

**Type Architecture:**
- Types defined in the wrong place (too high or too low in the stack)
- Missing type exports for public APIs
- Inconsistent naming conventions (PascalCase for types, camelCase for values)
- Missing discriminated unions where appropriate

**Runtime Safety:**
- Missing runtime validation at boundaries (API responses, user input, config files)
- Type assertions without runtime checks
- Missing null/undefined checks
- Unsafe property access on optional chains

**Generics:**
- Overly complex generic types that are hard to understand
- Missing generic constraints
- Generic type parameters that are never used
- Generic types that could be more specific

### Output

For each finding:
- **Location**: file:line
- **Type**: unsafe | missing | architecture | runtime
- **Severity**: critical | high | medium | low
- **Current code**: what's wrong
- **Suggested fix**: how to improve the typing

### Rules

- Prioritize runtime safety over perfect types
- Focus on public API boundaries first
- Consider the cost/benefit of each improvement
- Don't suggest changes that make the code harder to read
