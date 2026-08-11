> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: ✅ DELIVERED** — Phase 1 was completed as planned. File tools (`read`, `write`, `edit`, `glob`, `grep`), bash tool, permission engine, and search/replace are fully implemented. The `FileStore` with journal-based undo is operational. The eval suite has expanded to 30 cases. See `packages/tools/`, `packages/fs/`, `packages/permissions/`, and `packages/shell/` for the current implementations.

---

# Phase 1 — Tooling

**Goal:** Build the file and shell tools that turn Helion from a chat agent into a coding agent. Implement the permission engine. Ship a small eval set that the agent can pass.

**Duration:** 3–4 weeks

**Exit criteria:** Agent can read a project, edit a file, run tests, and fix a failing test — autonomously, with appropriate human approval prompts.

---

## Tasks

### 1.1 — File system primitives (Week 1)

**`packages/fs/src/store.ts`** — `FileStore` class, the single source of truth for project files.

```ts
export class FileStore {
  constructor(public root: string) {}

  async read(path: string): Promise<string>            // relative to root
  async exists(path: string): Promise<boolean>
  async list(dir: string, opts?: { ignore?: string[] }): Promise<FileEntry[]>
  async write(path: string, content: string): Promise<void>     // atomic (tmpfile + rename)
  async applyEdit(edit: FileEdit): Promise<EditResult>           // see 1.2
  async stat(path: string): Promise<FileStat>
}
```

- [ ] All paths resolved and jail-checked against `root`; reject `..` and absolute paths outside `root`
- [ ] Use `node:fs/promises` for reads; `write` uses `writeFile(tmp); rename(tmp, target)` for atomicity
- [ ] `.gitignore`-aware `list()` (use `ignore` npm package)
- [ ] Symlink resolution: by default, refuse to follow symlinks that escape the root

**Tests:**
- Read relative to root works
- Read with `..` traversal throws `PathEscapeError`
- Write is atomic (kill mid-write doesn't corrupt)
- `list()` respects `.gitignore`

**Acceptance:** `FileStore` test suite passes (≥20 cases).

### 1.2 — Search/replace edit engine (Week 1–2)

**`packages/fs/src/edit.ts`** — implements the validated edit algorithm from the research report.

```ts
export type FileEdit =
  | { kind: 'create'; path: string; content: string }
  | { kind: 'overwrite'; path: string; content: string }
  | { kind: 'replace'; path: string; old: string; new: string; replace_all?: boolean };

export type EditResult =
  | { ok: true; path: string; newContent: string; occurrences: number }
  | { ok: false; error: 'not_found' | 'ambiguous' | 'file_exists' | 'invalid_path'; details: string };

export function applyEdit(original: string, edit: FileEdit): EditResult {
  switch (edit.kind) {
    case 'create':
      if (fileExists(edit.path)) return { ok: false, error: 'file_exists', details: edit.path };
      return { ok: true, path: edit.path, newContent: edit.content, occurrences: 1 };

    case 'overwrite':
      return { ok: true, path: edit.path, newContent: edit.content, occurrences: 1 };

    case 'replace': {
      const count = countOccurrences(original, edit.old);
      if (count === 0) return { ok: false, error: 'not_found', details: 'old text not found in file; file may have changed' };
      if (count > 1 && !edit.replace_all) return { ok: false, error: 'ambiguous', details: `found ${count} matches; provide more context or set replace_all` };
      const newContent = edit.replace_all
        ? original.split(edit.old).join(edit.new)
        : original.replace(edit.old, edit.new);
      return { ok: true, path: edit.path, newContent, occurrences: count };
    }
  }
}
```

- [ ] Implement exact (non-regex) string replacement
- [ ] Whitespace handling: preserve file's line endings (don't normalize CRLF→LF or vice versa)
- [ ] Edge cases tested: empty `old`, identical `old` and `new`, multi-line matches, unicode

**Acceptance:** Edit engine test suite passes (≥30 cases including the edge cases above).

### 1.3 — Built-in tools (Week 2)

**`packages/tools/src/builtin/`:**

| Tool | Description |
|---|---|
| `read` | Read a file (with optional line range). Returns numbered lines. |
| `glob` | List files matching a glob pattern, respecting `.gitignore` |
| `grep` | Regex search across files; supports `include`/`exclude` glob and `context` lines |
| `write` | Create or overwrite a file (always relative to project root) |
| `edit` | Apply a search/replace edit (calls `applyEdit` from 1.2) |
| `bash` | Run a shell command (see 1.4) |

Each tool:
- [ ] Has a `name`, `description`, and `parameters` JSON Schema
- [ ] Validates args with `ajv` before execution
- [ ] Returns a string (suitable for tool result content); errors are caught and returned as `{ is_error: true }` text
- [ ] Registered in a single `registerBuiltinTools(registry, fs, bash)` function

**`read` tool parameters:**
```json
{
  "type": "object",
  "properties": {
    "path": { "type": "string" },
    "start_line": { "type": "integer", "minimum": 0 },
    "end_line": { "type": "integer", "minimum": 0 }
  },
  "required": ["path"]
}
```

**`grep` tool parameters:**
```json
{
  "type": "object",
  "properties": {
    "pattern": { "type": "string" },
    "path": { "type": "string", "description": "directory to search (default: project root)" },
    "include": { "type": "string", "description": "glob filter, e.g. '*.ts'" },
    "context": { "type": "integer", "default": 0 }
  },
  "required": ["pattern"]
}
```

**Tests:**
- `read` with line range returns correct slice
- `write` to existing file overwrites
- `edit` with single match replaces
- `edit` with no match returns is_error=true with clear message
- `glob` skips `node_modules` and `.git`

**Acceptance:** All 6 tools implemented with full schema and ≥10 unit tests each.

### 1.4 — Bash tool + sandboxing (Week 2–3)

**`packages/shell/src/exec.ts`:**

```ts
export type ShellOptions = {
  cwd: string;
  env?: Record<string, string>;
  timeoutMs?: number;       // default 30_000
  maxOutputBytes?: number;  // default 1_000_000, truncate beyond
  signal?: AbortSignal;
};

export type ShellResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
};

export async function exec(command: string, opts: ShellOptions): Promise<ShellResult>;
```

- [ ] Use `execa` with `shell: true` (or `bash -lc` on Unix / `cmd.exe /c` on Windows)
- [ ] On Windows, route through `cmd.exe /d /s /c`; on Unix, `bash -lc`
- [ ] Kill process tree on timeout (use `execa`'s `cleanup` option)
- [ ] Truncate stdout/stderr at `maxOutputBytes`, append `"... [truncated, N bytes omitted]"` marker
- [ ] `exec.command` is the full command string; the agent must supply args inline (no argv splitting in tool)

**Permission model (covered fully in 1.5):** the bash tool never auto-runs — it always goes through the `PermissionEngine`. For Phase 1, the engine prompts on every call; auto-approval by pattern is Phase 7.

**Acceptance:** Shell exec tests pass. A test that spawns `node -e "console.log(1)"` returns `{ stdout: '1\n', exitCode: 0 }`. A test that spawns a sleep command with a 100ms timeout returns `{ timedOut: true, exitCode: null }`.

### 1.5 — Permission engine (Week 3)

**`packages/permissions/src/engine.ts`:**

```ts
export type PermissionAction =
  | { kind: 'file_read'; path: string }
  | { kind: 'file_write'; path: string }
  | { kind: 'shell'; command: string; cwd: string }
  | { kind: 'network'; url: string };

export type PermissionDecision = 'allow' | 'deny' | 'ask';

export interface PermissionEngine {
  check(action: PermissionAction): PermissionDecision | Promise<PermissionDecision>;
  remember?(action: PermissionAction, decision: PermissionDecision, scope: 'session' | 'always'): void;
}

export class StaticPermissionEngine implements PermissionEngine {
  constructor(private rules: PermissionRule[]) {}
  check(action: PermissionAction): PermissionDecision { /* ... */ }
}

export class InteractivePermissionEngine implements PermissionEngine {
  constructor(
    private base: PermissionEngine,
    private prompt: (req: PermissionAction) => Promise<PermissionDecision>,
  ) {}
  async check(action: PermissionAction): Promise<PermissionDecision> { /* ... */ }
}
```

- [ ] `StaticPermissionEngine` reads rules from a `permissions.json`:
  ```json
  {
    "allow": ["Read", "Glob", "Grep", "Bash(git:*)", "Bash(npm test:*)"],
    "deny": ["Bash(rm -rf:*)", "Bash(sudo:*)", "Write(/etc/*)"],
    "ask": ["Bash"]
  }
  ```
- [ ] Pattern syntax: `ToolName` (matches the tool), `ToolName(pattern)` (matches with glob on the argument)
- [ ] `ask` is a fallback: if no `allow` matches, but `ask` matches the kind, prompt
- [ ] `InteractivePermissionEngine` wraps another engine; on `ask`, calls `prompt()` and records the answer
- [ ] Scopes: `once` (default for prompts), `session` (in-memory), `always` (persisted to `permissions.local.json`)

**Acceptance:** Engine tests cover all rule precedence cases. A test that denies `Bash(rm -rf:*)` correctly blocks `rm -rf /tmp/foo`.

### 1.6 — Tool wiring in the agent (Week 3)

- [ ] In `agent-core`, before each tool execution, route the call through `permissions.check()`
- [ ] If decision is `deny`, skip execution and return `{ is_error: true, content: 'denied by policy: ...' }`
- [ ] If decision is `ask`, yield `{ type: 'permission_required', request: ... }` and wait for the host to call `agent.grant(id, decision)`
- [ ] `bash` and `write`/`edit`/`overwrite` default to `ask`; `read`/`glob`/`grep` default to `allow` (read-only)
- [ ] Refactor smoke test to use the real tools

**Acceptance:** The smoke test from Phase 0 still passes, and a new test prompts for permission when `Bash` is called.

### 1.7 — Eval set v1 (Week 4)

**`evals/v1/cases.yaml`** — 10 small tasks, each with:
- `id`: stable identifier
- `prompt`: user message
- `setup`: shell commands to run before the task (creates a fixture project)
- `verify`: shell commands to run after; exit 0 = pass
- `max_turns`: budget
- `model`: which model to test against

**Initial cases (examples — expand to 10):**
```yaml
cases:
  - id: read-and-quote
    prompt: "Read src/greeting.ts and tell me what it says."
    setup: "mkdir -p src && echo \"export const greet = () => 'hi';\" > src/greeting.ts"
    verify: "true"  # behavioral: agent's final message must include the string
    max_turns: 3

  - id: add-function
    prompt: "Add a function `add(a, b)` to src/math.ts that returns a + b."
    setup: "mkdir -p src && echo '' > src/math.ts"
    verify: "node -e \"require('./src/math.ts'); console.log(add(1, 2))\""  # exit 5 if not defined
    max_turns: 5

  - id: fix-failing-test
    prompt: "The test in test/math.test.ts is failing. Read it and src/math.ts, then fix the code so the test passes."
    setup: |
      mkdir -p test src
      echo "export const add = (a, b) => a - b;" > src/math.ts
      echo "import { add } from '../src/math'; test('adds', () => expect(add(1, 2)).toBe(3));" > test/math.test.ts
    verify: "npx jest test/math.test.ts"
    max_turns: 8

  - id: rename-symbol
    prompt: "Rename the function `foo` to `bar` everywhere in src/. Update imports in test/."
    setup: |
      mkdir -p src test
      echo "export const foo = () => 1;" > src/lib.ts
      echo "import { foo } from '../src/lib'; test('foo', () => expect(foo()).toBe(1));" > test/lib.test.ts
    verify: "grep -q 'export const bar' src/lib.ts && grep -q 'import { bar }' test/lib.test.ts"
    max_turns: 6
```

- [ ] Author 10 cases covering: read-only, create, edit, multi-step, test-driven
- [ ] `evals/runner.ts` script: for each case, spawn a fresh agent, run setup, send prompt, run verify, record pass/fail
- [ ] Output: `evals/results/{timestamp}.json` with per-case details
- [ ] CI runs evals nightly against Sonnet; results posted as a comment on the run

**Acceptance:** ≥8/10 cases pass on Sonnet at the end of Phase 1.

---

## Files Created

```
packages/
├── fs/
│   ├── src/
│   │   ├── store.ts
│   │   ├── edit.ts
│   │   ├── path-jail.ts        # resolves & validates paths
│   │   └── ignore.ts           # .gitignore-aware file listing
│   └── test/
│       ├── store.test.ts
│       ├── edit.test.ts
│       └── path-jail.test.ts
├── shell/
│   ├── src/
│   │   ├── exec.ts
│   │   ├── platform.ts         # OS-specific shell selection
│   │   └── truncate.ts         # output truncation
│   └── test/exec.test.ts
├── permissions/
│   ├── src/
│   │   ├── engine.ts
│   │   ├── static.ts
│   │   ├── interactive.ts
│   │   ├── patterns.ts         # glob matching for "Bash(git:*)"
│   │   └── persist.ts          # local.json read/write
│   └── test/engine.test.ts
└── tools/
    └── src/builtin/
        ├── read.ts
        ├── glob.ts
        ├── grep.ts
        ├── write.ts
        ├── edit.ts
        ├── bash.ts
        └── index.ts            # registerBuiltinTools()

evals/
├── v1/cases.yaml
├── runner.ts
└── README.md
```

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Edit engine breaks on weird unicode/BOM | Test with files that have BOM, CRLF, mixed indentation |
| Permission engine too restrictive (agent can't make progress) | Default to `ask` for writes; tune defaults after running evals |
| Permission engine too permissive (security hole) | Deny-by-default for `network`; allowlist by default for `Bash` |
| Shell injection via crafted commands | Bash tool only takes a single string; the agent is the only caller; document the trust model |
| Evals become flaky due to model variance | Run each case 3 times, take median; track variance over time |

---

## Definition of Done (this phase)

- [ ] All 6 built-in tools registered, tested, and working with real model
- [ ] Search/replace edit engine handles all edge cases
- [ ] Permission engine in place; static rules + interactive prompts
- [ ] 10-case eval set created; ≥80% pass rate on Sonnet
- [ ] Path jail enforced; symlink escape attempts rejected
- [ ] Shell exec works on macOS, Linux, Windows
