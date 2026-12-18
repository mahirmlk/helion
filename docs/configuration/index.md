# Configuration

- [models.yaml](./models-yaml) — providers, models, by-task routing.
- [permissions.json](./permissions) — allow / deny / ask rules.
- [Sandbox Policy](./sandbox) — the default `policy.toml` shipped with `@helion/security`.
- `.helion/rules.md` — project-local conventions reloaded on every session and updatable from within it. Both this file and a repository's `AGENTS.md` are untrusted prompt context; neither is promoted to trusted rules by its location or by being written with `update_project_rules` (see [Rules & Episodic Memory](../concepts/rules)).
