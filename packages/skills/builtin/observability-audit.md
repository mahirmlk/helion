---
description: Review and improve logging, monitoring, and observability
---

## Observability Audit

Review and improve logging, monitoring, and observability in the project.

### Logging

**Coverage:**
- Entry/exit points of important functions
- Error paths with context
- State changes and business logic decisions
- External API calls (request/response)
- Performance-sensitive operations (timing)

**Quality:**
- Structured logging (JSON) vs unstructured (console.log)
- Appropriate log levels (debug, info, warn, error)
- Consistent log format across the codebase
- No sensitive data in logs (passwords, tokens, PII)
- Correlation IDs for request tracing

**Configuration:**
- Log level configurable per environment
- Log output configurable (file, stdout, external service)
- Log rotation and retention policies
- Performance impact of logging

### Monitoring

**Metrics:**
- Request rate, latency, error rate (RED metrics)
- Resource usage (CPU, memory, disk)
- Business metrics (user actions, conversions)
- Custom metrics for domain-specific monitoring

**Alerting:**
- Error rate thresholds
- Latency thresholds
- Resource usage thresholds
- Business metric anomalies

### Tracing

- Distributed tracing for microservices
- Request correlation across services
- Performance bottleneck identification
- Dependency mapping

### Output

- Logging gaps (file:line where logs are missing)
- Log quality issues (unstructured, missing context, sensitive data)
- Monitoring recommendations
- Tracing setup suggestions

### Rules

- Never log sensitive data (passwords, tokens, PII, API keys)
- Use structured logging for machine-parseable output
- Include correlation IDs for request tracing
- Balance logging verbosity with performance impact
