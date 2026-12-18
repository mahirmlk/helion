import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { aiderExerciseToCase, loadAiderExercises } from '../benchmarks/aider-polyglot.js';
import { benchmarkHostExecutionError } from '../benchmarks/common.js';
import { loadSweBenchInstances } from '../benchmarks/swebench.js';
import { TERMINAL_BENCH_REASON, TERMINAL_BENCH_STATUS } from '../benchmarks/terminal-bench.js';
import { parseArgs } from '../framework/args.js';
import { loadSuiteFile } from '../framework/suite.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const aiderFixture = path.join(root, 'fixtures', 'aider-polyglot');
const sweFixture = path.join(root, 'fixtures', 'swebench', 'sample.jsonl');

describe('Aider Polyglot adapter', () => {
  it('loads an exercise and keeps hidden tests out of the workspace', async () => {
    const exercises = await loadAiderExercises(aiderFixture, { language: 'python' });
    expect(exercises).toHaveLength(1);
    const exercise = exercises[0];
    expect(exercise?.id).toBe('aider/python/add');
    expect(exercise?.setupFiles.map((file) => file.path)).toEqual(['add.py']);
    expect(exercise?.hiddenTests.map((file) => file.path)).toEqual(['add_test.py']);
    const testCase = aiderExerciseToCase(exercise as NonNullable<typeof exercise>);
    expect(testCase.verifier_command).toBe('python -m pytest -q');
    expect(testCase.hidden_files?.[0]?.content).toContain('test_add_positive');
    expect(testCase.setup_files?.[0]?.content).toContain('return a - b');
  });

  it('rejects an exercise whose test file is missing', async () => {
    const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-aider-bad-'));
    const exercise = path.join(temp, 'python', 'exercises', 'practice', 'bad');
    await fsp.mkdir(path.join(exercise, '.meta'), { recursive: true });
    await fsp.writeFile(
      path.join(exercise, '.meta', 'config.json'),
      JSON.stringify({ files: { solution: ['solution.py'], test: [] } }),
    );
    await fsp.writeFile(path.join(exercise, 'solution.py'), 'def f(): pass\n');
    await expect(loadAiderExercises(temp)).rejects.toThrow('files.test');
    await fsp.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
});

describe('SWE-bench adapter', () => {
  it('parses instance metadata and test lists', async () => {
    const instances = await loadSweBenchInstances(sweFixture);
    expect(instances).toHaveLength(1);
    expect(instances[0]?.instance_id).toBe('owner__repo-1');
    expect(instances[0]?.fail_to_pass).toEqual(['tests/test_parser.py::test_empty_input']);
    expect(instances[0]?.pass_to_pass).toEqual(['tests/test_parser.py::test_existing']);
    expect(instances[0]?.test_patch).toContain('test_empty_input');
  });

  it('rejects an instance without FAIL_TO_PASS', async () => {
    const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-swe-bad-'));
    const file = path.join(temp, 'bad.jsonl');
    await fsp.writeFile(
      file,
      JSON.stringify({
        instance_id: 'x',
        repo: 'a/b',
        base_commit: 'abc',
        problem_statement: 'p',
        test_patch: 'p',
        PASS_TO_PASS: [],
      }),
    );
    await expect(loadSweBenchInstances(file)).rejects.toThrow('FAIL_TO_PASS');
    await fsp.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
});

describe('benchmark host execution gate', () => {
  it('requires an explicit acknowledgement before a verifier runs', () => {
    expect(benchmarkHostExecutionError(parseArgs([]), 'aider')).toContain('--allow-host-execution');
    expect(benchmarkHostExecutionError(parseArgs(['--allow-host-execution']), 'aider')).toBeNull();
  });
});

describe('Terminal-Bench deferral', () => {
  it('is explicitly deferred with a reason', () => {
    expect(TERMINAL_BENCH_STATUS).toBe('deferred');
    expect(TERMINAL_BENCH_REASON).toContain('isolation');
  });
});

describe('real suite definition', () => {
  it('parses every case and gives each one an independent verifier', async () => {
    const suite = await loadSuiteFile(path.join(root, 'real', 'cases.yaml'));
    expect(suite.cases.length).toBeGreaterThanOrEqual(6);
    for (const testCase of suite.cases) {
      expect(testCase.verifier_js ?? testCase.verifier_command).toBeTruthy();
    }
    expect(process.platform.length).toBeGreaterThan(0);
  });
});
