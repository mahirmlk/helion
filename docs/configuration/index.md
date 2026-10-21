# Configuration

- [models.yaml](./models-yaml) — providers, models, by-task routing.
- [permissions.json](./permissions) — allow / deny / ask rules.
- [Sandbox Policy](./sandbox) — the default `policy.toml` shipped with `@helion/security`.
- `.helion/rules.md` — the operator's own project conventions; reloaded on every session and updatable from within it. A repository's `AGENTS.md` is loaded too, as untrusted content that cannot change the operator's instructions (see [Rules & Episodic Memory](../concepts/rules)).
