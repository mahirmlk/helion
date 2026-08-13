> **ARCHIVED** — This document is a historical plan from the Helion project. It is retained for reference only and may contain outdated information.

---

> **DELIVERY STATUS: ✅ DELIVERED** — Phase 3 was completed as planned. Sliding-window context with summarization (`ContextManager`), tree-sitter-based repo map (`@helion/repo-map`), SQLite-backed session persistence (`@helion/sessions`), and context compaction are fully implemented. The `RelatedFileResolver` auto-discovers related files. See `packages/context/`, `packages/repo-map/`, and `packages/sessions/` for the current implementations.

---

# Phase 3 — Context & Memory

**Goal:** Make Helion coherent across long sessions. Implement sliding-window context with summarization, a tree-sitter-based repo map for codebase awareness, and SQLite-backed session persistence.

**Duration:** 2–3 weeks

**Exit criteria:** The agent successfully completes a task that requires it to remember decisions from turn 30+ in a 60-turn session. Sessions can be saved, closed, and resumed days later with full continuity.

---

## Tasks

### 3.1 — Token counting (Week 1)

- [ ] Add a `Tokenizer` abstraction in `agent-core`:
  ```ts
  export interface Tokenizer {
    encode(text: string): number[];        // exact or approximate
    count(text: string): number;
  }
  ```
- [ ] Implementations:
  - `AnthropicTokenizer` — uses `@anthropic-ai/tokenizer` if available, else approximates
  - `OpenAITokenizer` — uses `gpt-tokenizer` (cl100k_base) for OpenAI-compatible
  - `ApproxTokenizer` — character-based fallback (`text.length / 4`)
- [ ] `ModelProvider` exposes `tokenizer: Tokenizer`
- [ ] Cache: `LRU<string, number>` of recent token counts (bounded to 10k entries)

**Acceptance:** Token counts within ±5% of provider-reported for Sonnet; within ±15% for local models.

### 3.2 — Context manager (Week 1–2)

**`packages/agent-core/src/context.ts`:**

```ts
export type ContextWindow = {
  system: string;                  // pinned
  repoMap?: string;                // pinned
  workingFiles: Map<string, string>;  // pinned if referenced
  history: Message[];              // sliding
  summary?: string;                // replaces old history
  toolDefs: Tool[];                // pinned
};

export type ContextBudget = {
  system: number;          // reserved
  repoMap: number;         // reserved
  tools: number;           // reserved
  workingFiles: number;    // reserved
  historyMax: number;      // rest
  total: number;           // = model context window
};

export class ContextManager {
  constructor(private budget: ContextBudget) {}

  build(messages: Message[], opts: { repoMap?: string; workingFiles?: string[]; fs: FileStore }): ContextWindow;
  needsCompaction(window: ContextWindow): boolean;
  compact(window: ContextWindow, summarizer: ModelProvider): Promise<ContextWindow>;
}
```

**Strategy:**
1. Build the window in priority order: `system → repoMap → tools → workingFiles → history`
2. Sum token counts; if `history` doesn't fit, mark for compaction
3. `compact()` calls a cheap model (`small` config) to summarize the older history into a structured digest:
   ```
   <summary>
   Goal: implement user authentication
   Decisions:
   - Use JWT in httpOnly cookies
   - Hash passwords with argon2
   Files modified: src/auth.ts, src/middleware.ts
   Current state: middleware.ts compiles; auth.ts has failing test
   Next steps: fix password length validation in auth.ts
   </summary>
   ```
4. Replace the old history with `[system, summary_message, ...recent_N_turns]`

**Acceptance:**
- A 60-turn session stays under the context limit at all times
- After compaction, the agent can answer "what did we do at the start?" using the summary
- Compaction itself is recorded as a `compaction` event in the event stream so the UI can show it

### 3.3 — Tree-sitter repo map (Week 2)

**`packages/repo-map/src/index.ts`:**

An existing `repomap.py` implementation is the reference. We'll reimplement it in TypeScript with a Rust-accelerated core for the heavy lifting.

- [ ] **Step 1: Parse.** Use `web-tree-sitter` to parse every source file in the project. Extract:
  - Top-level definitions: `function`, `class`, `const`, `type`, `interface`, `enum`
  - Per definition: name, signature (first line), file:line
- [ ] **Step 2: Build graph.** Nodes = definitions; edges = references (find identifier usages in other files' parsed trees)
- [ ] **Step 3: PageRank.** Run personalized PageRank from "currently relevant" seed nodes (the files currently in working set, plus any files mentioned in the conversation)
- [ ] **Step 4: Render.** Output a tag-style summary:
  ```
  src/auth/login.ts:
    function login (email, password): Promise<Session>
    function validateToken (token): User
    class AuthService
  src/auth/middleware.ts:
    function authMiddleware (req, res, next)
  src/types.ts:
    interface User
    type Session
  ```
  Truncate to ~1k tokens by score, preserving the highest-ranked entries.
- [ ] **Step 5: Re-rank.** Recompute on every turn (cheap; ~50ms for a medium project)
- [ ] **Step 6: Inject.** Prepend to the system prompt as a "Codebase overview" block

**Performance budget:**
- Initial parse: ≤ 5s for a 10k-file project (use a Rust sidecar via `napi-rs`)
- Re-rank: ≤ 200ms
- Cached: skip files unchanged since last parse (mtime hash)

**Supported languages (initial):** TypeScript, JavaScript, Python, Go, Rust. Add more via tree-sitter grammars as needed.

**Acceptance:** Repo map generated for a 100-file TypeScript project in <2s. The map includes the most-edited file's symbols in the top 10.

### 3.4 — Session persistence (Week 2–3)

**`packages/sessions/src/store.ts`:**

```ts
export type Session = {
  id: string;                   // ULID
  title: string;
  cwd: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
  events: AgentEvent[];         // append-only
  files: Record<string, string>;  // file content snapshots at session points
  metadata: Record<string, unknown>;
};

export class SessionStore {
  constructor(private db: Database) {}

  create(opts: { cwd: string; title?: string }): Session;
  load(id: string): Session;
  list(): Session[];
  save(session: Session): void;
  delete(id: string): void;
}
```

- [ ] SQLite schema:
  ```sql
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    cwd TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    metadata TEXT  -- JSON
  );

  CREATE TABLE messages (
    session_id TEXT NOT NULL REFERENCES sessions(id),
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,  -- JSON
    PRIMARY KEY (session_id, seq)
  );

  CREATE TABLE file_journal (
    session_id TEXT NOT NULL REFERENCES sessions(id),
    path TEXT NOT NULL,
    content TEXT NOT NULL,
    seq INTEGER NOT NULL,  -- which message/edit this was after
    PRIMARY KEY (session_id, path, seq)
  );

  CREATE TABLE compaction_events (
    session_id TEXT NOT NULL REFERENCES sessions(id),
    seq INTEGER NOT NULL,
    summary TEXT NOT NULL,
    replaced_tokens INTEGER NOT NULL,
    PRIMARY KEY (session_id, seq)
  );
  ```
- [ ] `bun:sqlite` is the default; `better-sqlite3` for Node compatibility
- [ ] **File journal**: every successful file write/edit appends to `file_journal`. UI can show "what did the agent do at turn 23?" and render the diff.
- [ ] **Undo** (first-class): the agent can roll back a file to any prior journal entry. Exposed as a `restore_file` tool and as a UI button.

**Acceptance:**
- A session can be created, run for 50 turns, closed, reopened by ID, and resumed seamlessly
- `helion sessions list` shows all sessions
- `helion sessions show <id>` prints a transcript

### 3.5 — Integration into the loop (Week 3)

- [ ] Agent constructor takes `ContextManager` and `SessionStore`
- [ ] Before each model call: `window = contextManager.build(history, ...)`; pass `window.history` (with summary + recent) as `messages`
- [ ] After each model call: persist the new messages and tool results to `SessionStore`
- [ ] On session load: read messages from DB, build context, continue
- [ ] `helion resume <id>` CLI command
- [ ] `helion sessions list/show/delete` commands (basic text output for now; rich output in Phase 4)

**Acceptance:** All of the above works in a Bun script. The full eval set still passes.

### 3.6 — Eval set v3 (Week 3)

- [ ] Add a "long session" case: a 30-step task that requires the agent to remember an early decision
- [ ] Add a "resume" case: kill the agent at turn 15, resume from disk, complete the task
- [ ] Add a "repo map" case: a project with 50+ files; agent's first-turn response must reference symbols from non-edited files (proves repo map is being used)

**Acceptance:** All new cases pass. Overall pass rate on Sonnet still ≥80%.

---

## Files Created

```
packages/
├── context/
│   ├── src/
│   │   ├── manager.ts
│   │   ├── compact.ts
│   │   ├── tokenizer.ts
│   │   └── budget.ts
│   └── test/manager.test.ts
├── repo-map/
│   ├── src/
│   │   ├── index.ts
│   │   ├── parse.ts             # tree-sitter integration
│   │   ├── graph.ts             # definition graph
│   │   ├── pagerank.ts          # weighted graph ranking
│   │   ├── render.ts            # tag-style output
│   │   └── cache.ts             # mtime-based invalidation
│   ├── native/                  # Rust sidecar for performance
│   │   ├── Cargo.toml
│   │   └── src/lib.rs
│   └── test/repo-map.test.ts
└── sessions/
    ├── src/
    │   ├── store.ts
    │   ├── schema.sql
    │   ├── journal.ts           # file content snapshots
    │   └── ulid.ts
    └── test/store.test.ts
```

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Tree-sitter grammars are large | Lazy-load per language; only parse files matching the file extension |
| PageRank on a large graph is slow | Cap the graph at 50k nodes; truncate long identifier lists in the output |
| SQLite write contention with concurrent agent | Use WAL mode; serialize writes via a queue |
| Context compaction loses critical information | Always preserve file paths and tool call history; test with adversarial cases |
| Session files grow large | Compress old events with `gzip`; archive sessions older than 90 days |

---

## Definition of Done (this phase)

- [ ] Sessions persist to SQLite; can be listed, shown, resumed
- [ ] Context manager compacts automatically when nearing the limit
- [ ] Repo map generated for any project with the supported languages
- [ ] File journal enables undo for any prior edit
- [ ] Eval set v3 passes; total eval set still ≥80% on Sonnet
- [ ] No regression in token accuracy vs. provider-reported
