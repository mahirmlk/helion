import { inspectReplayLines, parseReplayLine, replayEvents, replayLine } from '@helion/agent-core';
import { SessionStore } from '@helion/sessions';
import { formatEvent } from '../lib/event-format.js';
import { projectSessionsDir } from '../lib/paths.js';

export type ReplayFlags = {
  cwd: string;
  sessionId: string;
  speed?: number;
  pauseOn?: string;
  json?: boolean;
  dataDir?: string;
};

export async function runReplay(flags: ReplayFlags): Promise<void> {
  const store = new SessionStore(projectSessionsDir(flags.cwd, flags.dataDir));
  try {
    await store.init();
    const lines = await store.loadReplayLines(flags.sessionId);
    if (lines === null || lines.length === 0) {
      process.stderr.write(`no replay recorded for session ${flags.sessionId}\n`);
      process.exitCode = 1;
      return;
    }
    const integrity = inspectReplayLines(lines);
    if (integrity.corrupt_lines > 0) {
      process.stderr.write(
        `warning: replay for ${flags.sessionId} has ${integrity.corrupt_lines} corrupt line(s)\n`,
      );
    }
    for (const gap of integrity.gaps) {
      process.stderr.write(
        `warning: replay run ${gap.run_id} skips sequence ${gap.expected} → ${gap.actual}\n`,
      );
    }
    for (const runId of integrity.missing_terminal) {
      process.stderr.write(
        `warning: replay run ${runId} has no terminal session_end (incomplete or interrupted run)\n`,
      );
    }
    const records = lines
      .map((l) => parseReplayLine(l))
      .filter((r): r is NonNullable<typeof r> => r !== null);
    if (records.length === 0) {
      process.stderr.write(`replay for ${flags.sessionId} is empty or corrupt\n`);
      process.exitCode = 1;
      return;
    }

    if (flags.json) {
      for (const r of records) process.stdout.write(`${replayLine(r)}\n`);
      return;
    }

    const pauseOn = flags.pauseOn
      ? flags.pauseOn
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
    const { isTTY } = process.stdout;
    const speed = isTTY ? (flags.speed ?? 1) : (flags.speed ?? 0);

    for await (const ev of replayEvents(records, {
      speed,
      ...(pauseOn ? { pauseOn, onPause: renderPause } : {}),
      sleep,
    })) {
      if (flags.json) continue;
      const line = formatEvent(ev);
      process.stdout.write(`${line}\n`);
    }
  } finally {
    await store.close();
  }
}

async function renderPause(): Promise<void> {
  await new Promise<void>((resolve) => {
    process.stdin.setEncoding('utf8');
    process.stdin.resume();
    const onData = (chunk: Buffer | string) => {
      process.stdin.removeListener('data', onData);
      if (chunk.toString().trim().toLowerCase() === 'q') process.exit(0);
      process.stdin.pause();
      resolve();
    };
    process.stdin.on('data', onData);
  });
}
