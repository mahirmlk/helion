---
description: Set up or update CI/CD pipelines (GitHub Actions, GitLab CI, etc.)
---

## CI/CD Setup

Set up or update continuous integration and deployment for the project.

### Detection

1. Check if CI already exists (`.github/workflows/`, `.gitlab-ci.yml`, `Jenkinsfile`, etc.)
2. Detect the project's language, framework, and test runner
3. Check for existing deployment configuration

### GitHub Actions (default)

Create or update `.github/workflows/ci.yml`:

```yaml
name: CI
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        node-version: [18, 20, 22]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: ${{ matrix.node-version }}
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test
```

### What to Include

- **Lint**: Run linter on every push/PR
- **Typecheck**: Run type checker
- **Tests**: Run full test suite
- **Build**: Verify the project builds
- **Security**: Run audit for vulnerabilities
- **Cache**: Cache dependencies for faster runs
- **Matrix**: Test across supported language/OS versions

### Deployment (if requested)

- Docker build and push
- Cloud deployment (AWS, GCP, Azure, Vercel, Netlify)
- Environment-specific configs
- Secret management
- Rollback strategy

### Rules

- Never hardcode secrets in workflow files
- Use GitHub secrets for sensitive values
- Pin action versions for reproducibility
- Include status badges in README
