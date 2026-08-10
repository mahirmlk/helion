# Project Rules & Episodic Memory

Helion persists project conventions across sessions so the agent doesn't have to
re-learn your codebase every time. The canonical location is **`.helion/rules.md`**
— a plain Markdown file of `- rule` bullets (with an optional `# Heading`
structure). Its contents are reloaded at the top of the system prompt on **every
session**, so persistent standards always lead.

## Loading order

Rules are resolved by **first found wins**, in this order (`lib/built-in-tools.ts`):

1. `.helion/rules.md` — the project's own episodic memory file.
2. `AGENTS.md` — a repo-level fallback for teams that keep agent conventions there.

The first non-empty file wins. `loadProjectRules(cwd)` returns its trimmed contents
or `undefined`, and the CLI injects that text into the agent as `AgentOptions.rules`.

## `Agent.rules`

The headless agent accepts a `rules` string. When set, it is composed at the **very
top** of the system message — above the base `systemPrompt` — so persistent project
conventions always lead the conversation:

```ts
const agent = new Agent({
  provider,
  tools,
  systemPrompt: 'You are a careful coding assistant.',
  rules: await loadProjectRules(cwd), // or any project-convention text
});
```

## The `update_project_rules` tool

The agent doesn't just *read* rules — it can extend them. The built-in
`update_project_rules` tool (`packages/tools/src/builtin/rules.ts`) writes a new
rule to `.helion/rules.md`:

- `rule` (required) — the convention to persist.
- `action` (`append` [default] | `replace`) — append adds a `- …` bullet to the
  existing file; `replace` overwrites the file with just the new rule.

It's tagged as a write tool (gated by permissions/sandbox like any mutation) and
appears in the default CLI tool set. Use it when the user corrects the agent or the
agent discovers a firm project standard (import style, test conventions, invariants).

```ts
import { createUpdateRulesTool } from '@helion/tools';

const tools = [
  ...createBuiltinTools({ fs, grounding, editDiagnostics }),
  createUpdateRulesTool(fs), // persists rules to .helion/rules.md
];
```
</content>