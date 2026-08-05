---
description: Run tests, analyze coverage gaps, and suggest missing test cases
---

## Test Runner & Coverage Analyzer

Run the project's test suite and analyze coverage.

### Steps

1. **Detect test framework**: Check `package.json` for test scripts and dependencies (vitest, jest, pytest, cargo test, go test, etc.)

2. **Run tests**: Execute the test suite and capture results:
   - Total tests, passed, failed, skipped
   - Execution time
   - Failure details (file, error, stack trace)

3. **Analyze failures**: For each failing test:
   - Read the test file and the code it tests
   - Identify the root cause of the failure
   - Suggest a fix

4. **Coverage gaps**: Identify code that lacks tests:
   - Functions/methods with no corresponding test
   - Edge cases not covered (null inputs, empty arrays, boundary values)
   - Error paths not tested
   - Complex conditionals with untested branches

5. **Suggest tests**: For uncovered code, suggest specific test cases:
   - Happy path
   - Edge cases
   - Error conditions
   - Integration points

### Output

- Test results summary
- List of failures with suggested fixes
- Coverage gap analysis with prioritized test suggestions
- Concrete test code for the highest-priority gaps
