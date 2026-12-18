import { Database } from 'bun:sqlite';
import type { SqliteDatabase, SqliteRow, SqliteStatement } from './db.js';

export function openBunDatabase(path: string): SqliteDatabase {
  const db = new Database(path, { create: true });
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  // Wait instead of failing fast when another process (daemon + CLI) holds
  // the write lock.
  db.exec('PRAGMA busy_timeout = 5000;');
  return adapt(db);
}

function adapt(db: Database): SqliteDatabase {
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
    finalize: () => {
      if ('finalize' in stmt && typeof stmt.finalize === 'function') stmt.finalize();
    },
  };
}
