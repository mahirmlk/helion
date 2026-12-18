import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildIndexFromDir } from '../src/store.js';

// IMP-059: retrieval quality measured against fixtures that map queries to
// the files they should surface. recall@k is the fraction of expected files
// present in the top k — the metric the audit asked for instead of "the
// index returns something".

let tmpRoot: string;

beforeEach(async () => {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-rag-quality-'));
});

afterEach(async () => {
  await fsp.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

type Fixture = {
  file: string;
  content: string;
};

type QueryCase = {
  query: string;
  /** Files a useful retrieval must surface in the top k. */
  expect: string[];
  k: number;
};

const FILES: Fixture[] = [
  {
    file: 'src/auth/session.ts',
    content:
      'export class SessionStore { save(session: Session): void {} load(id: string): Session | null { return null; } verify(token: string): boolean { return false; } }\n' +
      '// Sessions expire after 24 hours. Tokens are signed with HMAC-SHA256.',
  },
  {
    file: 'src/auth/password.ts',
    content:
      'export async function hashPassword(plain: string): Promise<string> { return argon2.hash(plain); }\n' +
      'export async function verifyPassword(hash: string, plain: string): Promise<boolean> { return argon2.verify(hash, plain); }',
  },
  {
    file: 'src/http/server.ts',
    content:
      'export function startServer(port: number): void { const app = express(); app.listen(port); }\n' +
      '// The HTTP server binds 127.0.0.1 by default and adds request logging.',
  },
  {
    file: 'src/http/router.ts',
    content:
      'export class Router { get(path: string, handler: Handler): void {} post(path: string, handler: Handler): void {} }\n' +
      '// Routes are matched in registration order; use exact paths.',
  },
  {
    file: 'src/db/migrate.ts',
    content:
      'export async function migrate(db: Database): Promise<void> { await db.exec(SCHEMA); }\n' +
      '// Migrations run inside one transaction; a failed migration rolls back.',
  },
  {
    file: 'src/db/pool.ts',
    content:
      'export class ConnectionPool { acquire(): Connection { throw new Error(); } release(c: Connection): void {} }\n' +
      '// Pool size is 10 by default; acquire waits up to 5 seconds.',
  },
  {
    file: 'src/cli/args.ts',
    content:
      'export function parseArgs(argv: string[]): Flags { return {}; }\n' +
      '--help prints usage; unknown flags are an error, not a warning.',
  },
  {
    file: 'src/worker/queue.ts',
    content:
      'export class TaskQueue { push(task: Task): void {} drain(): Promise<void> { return Promise.resolve(); } }\n' +
      '// Workers retry a failed task three times with exponential backoff.',
  },
];

const CASES: QueryCase[] = [
  { query: 'password hashing argon2 verify', expect: ['src/auth/password.ts'], k: 3 },
  { query: 'session token expiry HMAC', expect: ['src/auth/session.ts'], k: 3 },
  { query: 'database migration transaction rollback', expect: ['src/db/migrate.ts'], k: 3 },
  { query: 'connection pool acquire release timeout', expect: ['src/db/pool.ts'], k: 3 },
  { query: 'router route registration handler', expect: ['src/http/router.ts'], k: 3 },
  { query: 'worker task retry backoff queue', expect: ['src/worker/queue.ts'], k: 3 },
];

async function writeFixture(): Promise<void> {
  for (const f of FILES) {
    const abs = path.join(tmpRoot, f.file);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, f.content, 'utf8');
  }
}

/** Chunk paths are absolute; fixtures name project-relative paths. */
const rel = (p: string): string => path.relative(tmpRoot, p).split(path.sep).join('/');

describe('retrieval quality — recall@k fixtures (IMP-059)', () => {
  it('surfaces the expected file for every fixture query', async () => {
    await writeFixture();
    const index = await buildIndexFromDir(tmpRoot, { maxFiles: 100 });
    let hitsTotal = 0;
    let casesTotal = 0;
    for (const c of CASES) {
      const hits = index.retrieve(c.query, c.k);
      const got = new Set(hits.map((h) => rel(h.path)));
      const recall = c.expect.filter((e) => got.has(e)).length / c.expect.length;
      hitsTotal += recall;
      casesTotal += 1;
      // Per-case diagnostics in the failure message.
      expect(recall, `query "${c.query}" → [${[...got].join(', ')}]`).toBe(1);
    }
    expect(hitsTotal / casesTotal).toBe(1);
  });

  it('recall@1 stays above the gate when the answer is unambiguous', async () => {
    await writeFixture();
    const index = await buildIndexFromDir(tmpRoot, { maxFiles: 100 });
    let top1 = 0;
    for (const c of CASES) {
      const [first] = index.retrieve(c.query, 1);
      if (first && c.expect.includes(rel(first.path))) top1 += 1;
    }
    // A recall@1 gate of 0.8 over six unambiguous queries: one miss is
    // tolerated, two means the ranking regressed.
    expect(top1 / CASES.length).toBeGreaterThanOrEqual(0.8);
  });

  it('excludes ignored and sensitive files from the searchable index', async () => {
    await writeFixture();
    await fsp.writeFile(path.join(tmpRoot, '.env'), 'API_KEY=supersecret\n', 'utf8');
    await fsp.mkdir(path.join(tmpRoot, 'vendor'), { recursive: true });
    await fsp.writeFile(
      path.join(tmpRoot, 'vendor', 'lib.js'),
      'password hashing argon2 verify vendored copy',
      'utf8',
    );
    await fsp.writeFile(path.join(tmpRoot, '.gitignore'), 'vendor/\n', 'utf8');
    const index = await buildIndexFromDir(tmpRoot, { maxFiles: 100 });
    const paths = index.allChunks.map((c) => rel(c.path));
    expect(paths.some((p) => p === '.env')).toBe(false);
    expect(paths.some((p) => p.startsWith('vendor/'))).toBe(false);
    expect(paths.some((p) => p === 'src/auth/password.ts')).toBe(true);
  });
});
