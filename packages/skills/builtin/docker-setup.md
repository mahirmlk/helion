---
description: Set up or review Docker configuration for development and production
---

## Docker Setup

Set up or optimize Docker configuration for the project.

### Development Setup

Create or optimize `Dockerfile.dev` for local development:
- Use appropriate base image for the project's language/framework
- Install dependencies
- Mount source code as volume for live reload
- Expose necessary ports
- Set up environment variables

### Production Setup

Create or optimize `Dockerfile` for production:
- Multi-stage build to minimize image size
- Use slim/alpine base images
- Copy only production dependencies
- Set up non-root user
- Configure health checks
- Optimize layer caching

### Docker Compose

Create or optimize `docker-compose.yml`:
- Define all services (app, database, cache, etc.)
- Set up networking between services
- Configure volumes for persistence
- Set up environment variables
- Define health checks
- Configure restart policies

### Best Practices

- Use `.dockerignore` to exclude unnecessary files
- Pin base image versions for reproducibility
- Use multi-stage builds for smaller images
- Don't run as root
- Use health checks
- Minimize the number of layers
- Clean up in the same layer that installs

### Security

- Scan images for vulnerabilities
- Don't store secrets in images
- Use secrets management for sensitive values
- Keep base images updated
- Use read-only file systems where possible

### Output

- Dockerfile(s) with comments explaining each step
- docker-compose.yml for local development
- .dockerignore file
- README section on Docker usage
