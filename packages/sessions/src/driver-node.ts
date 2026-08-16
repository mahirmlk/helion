import type { SqliteDatabase, SqliteRow, SqliteStatement } from './db.js';

// Local structural type for the Node builtin sqlite API. We deliberately do not
// `import type` from 'node:sqlite': Vite/vitest cannot resolve that builtin
// (issue vitest-dev/vitest#7177), so the module is loaded at runtime via
// `process.getBuiltinModule` which is invisible to Vite's static analysis.
type NodeSqliteModule = typeof import('node:sqlite');
type DatabaseSync = InstanceType<NodeSqliteModule['DatabaseSync']>;

export async function openNodeDatabase(path: string): Promise<SqliteDatabase> {
  const mod = process.getBuiltinModule('node:sqlite') as NodeSqliteModule;
  const db = new mod.DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  // Wait instead of failing fast when another process (daemon + CLI) holds
  // the write lock.
  db.exec('PRAGMA busy_timeout = 5000;');
  return adapt(db);
}

function adapt(db: DatabaseSync): SqliteDatabase {
  return {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => adaptStatement(db.prepare(sql)),
    close: () => db.close(),
  };
}

function adaptStatement(stmt: {
  run(...params: unknown[]): { changes: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}): SqliteStatement {
  return {
    run: (...params: unknown[]) => Number(stmt.run(...params).changes),
    get: (...params: unknown[]) => {
      const row = stmt.get(...params);
      return (row as SqliteRow | undefined) ?? null;
    },
    all: (...params: unknown[]) => stmt.all(...params) as SqliteRow[],
  };
}
