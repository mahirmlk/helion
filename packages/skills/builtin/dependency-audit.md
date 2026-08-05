---
description: Audit dependencies for vulnerabilities, outdated packages, and license issues
---

## Dependency Audit

Analyze the project's dependencies for health, security, and compliance.

### Checks

**Security:**
- Run the project's audit command (`npm audit`, `pip audit`, `cargo audit`, `bun audit`)
- Check for known CVEs in direct and transitive dependencies
- Identify dependencies with critical/high vulnerabilities
- Suggest upgrade paths

**Health:**
- Identify deprecated packages
- Find unmaintained packages (no updates in 12+ months)
- Check for packages with known quality issues
- Identify overly large dependencies that could be replaced

**License:**
- List all dependency licenses
- Flag copyleft licenses (GPL, AGPL) that may conflict with project license
- Flag packages with no license (legal risk)
- Flag license changes between versions

**Duplication:**
- Multiple packages solving the same problem
- Transitive dependency conflicts
- Bundled dependencies that could be externalized

**Bundle Impact (if applicable):**
- Largest dependencies by size
- Tree-shaking opportunities
- Dependencies imported but only partially used
- Dynamic import candidates

### Output

- Summary: total deps, vulnerabilities found, outdated count
- Critical issues (must fix): CVEs, deprecated critical deps
- High priority: outdated major versions, license conflicts
- Medium priority: outdated minor versions, consolidation opportunities
- Actionable upgrade commands
