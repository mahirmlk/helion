// SQLite driver abstraction for @helion/sessions.
//
// Helion runs in two runtimes:
//   - Node (vitest, dev CLI via `node --import tsx`, evals)
//   - Bun  (the compiled desktop sidecar)
//
// Both ship a built-in SQLite, so we avoid a native npm dependency entirely:
//   - `node:sqlite` (Node >= 22.5, experimental)
//   - `bun:sqlite`   (Bun >= 1.0, stable)
//
// The two expose near-identical APIs (exec / prepare / run / get / all / close),
// so a thin adapter keeps callers agnostic. `better-sqlite3` was evaluated but
// crashes the Bun runtime on Windows, so it is not used.

export type SqliteRow = Record<string, unknown>;

export interface SqliteStatement {
  run(...params: unknown[]): number;
  get(...params: unknown[]): SqliteRow | null;
  all(...params: unknown[]): SqliteRow[];
  finalize?(): void;
}

export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

/**
 * Opens a SQLite database file, selecting the runtime's native driver.
 * The `bun:sqlite` import must stay behind a dynamic import so that Node can
 * resolve the module graph (static import would fail on Node).
 */
export async function openDatabase(path: string): Promise<SqliteDatabase> {
  if (typeof Bun !== 'undefined') {
    const { openBunDatabase } = await import('./driver-bun.js');
    return openBunDatabase(path);
  }
  const { openNodeDatabase } = await import('./driver-node.js');
  return openNodeDatabase(path);
}
