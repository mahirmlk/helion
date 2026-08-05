// Minimal type declarations for `bun:sqlite`, used only by the Bun driver.
// Full bun-types are not installed in this workspace; this covers the API the
// session store touches.

declare module 'bun:sqlite' {
  export class Database {
    constructor(path: string, options?: { create?: boolean; readonly?: boolean });
    exec(sql: string): void;
    prepare(sql: string): Statement;
    close(): void;
  }

  export class Statement {
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  }
}

declare const Bun:
  | {
      readonly versions: Readonly<Record<string, string>>;
    }
  | undefined;
