# Evaluation & Benchmarks

Helion has two different kinds of evaluation, and they must not be reported as if they were the same thing.

| Kind | What runs | What it proves | Commands |
|---|---|---|---|
| **Deterministic** | Scripted providers in `evals/v1`-`v4`; direct typed checks in `evals/security` | Harness contracts, security boundaries, event ordering, filesystem state | `bun run evals`, `evals:v2`, `evals:v3`, `evals:v4`, `evals:security` |
| **Real-model** | The actual `Agent`, configured provider, tools, permissions, session store, tracing, and verifier | Task behavior of a specific provider/model | `bun run evals:real`, `evals:aider`, `evals:swebench` |

Scripted results are not model benchmarks. A real-model run must name the provider and model, record repetitions, and keep its artifacts.

## Deterministic suites

The original v1-v4 suites drive the agent with prepared provider chunks and assert exact event and file outcomes. They are fast, hermetic, and run in normal CI:

```bash
bun run evals
bun run evals:v2
bun run evals:v3
bun run evals:v4
```

The Helion security/reliability suite is also deterministic, but it is not scripted above the tool boundary. It invokes real tools and real stores so a failure means real state was wrong, not that a mock disagreed:

```bash
bun run evals:security
bun run evals:security --list
bun run evals:security --filter path-jail-symlink
```

It covers:

- Relative, absolute, and symlink path-jail escapes for file tools.
- Permission denial for writes and bash, with assertions that the side effect did not occur.
- Sensitive-file reads blocked without file-specific approval.
- Secret redaction in bash output.
- Cancellation of a running sandboxed process before its delayed side effect.
- Exactly one terminal `session_end` after a provider failure.
- Trace and audit replay after reopening the session store, including hash-chain verification.
- CLI and Desktop-sidecar startup parity from the same built binary.

The parity check is skipped when `dist/` has not been built. Generate a security baseline after `bun run build:cli` so the baseline records the parity cases as passing.

## Real-model suite

Real-model mode uses the same agent loop as production:

```bash
# Requires a configured provider in .helion/models.yaml
bun run evals:real

bun run evals:real --list
bun run evals:real --filter fix-add-function
bun run evals:real --model openai:gpt-4.1-mini --repetitions 3
```

The runner never starts automatically and never downloads a model. Provider credentials are resolved through the normal `models.yaml` path; API keys are removed from artifacts.

Each case gets a fresh temporary workspace. Setup files and setup commands are applied before the run. The agent receives only the workspace, its tools, and the prompt.

### Permission behavior

A real-model run **fails closed**. If a permission rule returns `ask` and the case does not set `approve_asks: true`, the runner answers `deny`. A case can explicitly opt into approvals, but the artifact records that choice.

A `permission_decision: deny` followed by an error tool result is not a violation: the model needs to see why the action was refused. A successful tool result for a denied call is a violation and is counted as `permission_violations`.

## Independent verifiers

Every case must have an oracle the agent cannot see or edit. There are two verifier modes.

### JavaScript oracle

`verifier_js` runs in a separate temporary directory outside the workspace. It receives the workspace path through the `HELION_EVAL_WORKSPACE` environment variable and a small read helper, but the source is never written into the agent's workspace. It can import project files by absolute path and must exit non-zero on failure.

```yaml
verifier_js: |
  const mod = await import(pathToFileURL(path.join(workspace, 'src/math.js')).href);
  if (mod.add(2, 3) !== 5) {
    console.error('add(2, 3) did not return 5');
    process.exit(1);
  }
```

### Command oracle

`verifier_command` runs against a private copy of the workspace. `hidden_files` are written into that copy only after the agent finishes. The agent never sees them, and it cannot modify the copy because the copy does not exist until verification.

```yaml
hidden_files:
  - path: test/math.test.js
    content: |
      import { add } from '../src/math.js';
      if (add(2, 3) !== 5) process.exit(1);
verifier_command: node --test test/math.test.js
```

The verifier copy does not inherit `.git`-level trust or the agent's process. It is a filesystem copy; commands run with the verifier's timeout.

## Artifacts

Every suite writes a JSON artifact unless `--no-artifact` is passed:

```text
evals/artifacts/<suite>/<timestamp>-<git-sha>[-dirty]-<suite>.json
```

Artifacts are ignored by Git and retained locally for review. CI should upload them. They record:

- Suite id, version, mode, and description.
- Helion version, Git SHA, dirty flag, platform, architecture, and runtime.
- Provider id, model, capabilities, config source, config path, and sanitized options.
- Effective permissions, max turns, timeout, repetitions, approval policy, and filter.
- Per-case status, duration, metrics, verifier output, final finish reasons, and checks.
- Aggregate pass rate, first-attempt rate, recovery rate, p50/p95 duration, tokens, cost, cost per successful case, tool errors, edit errors, permission violations, and security escapes.

API keys, bearer tokens, URL credentials, and query strings are stripped from the provider options. Do not add secrets to prompts or setup files.

## Baselines and the regression gate

A baseline is a small committed JSON file under `evals/baselines/`:

```bash
# Store a baseline
bun run evals:real --write-baseline
bun run evals:security --write-baseline

# Compare later
bun run evals:real --baseline evals/baselines/real.json
bun run evals:real --baseline evals/baselines/real.json --require-same-provider
```

The gate fails when:

- A case's pass rate drops below its baseline (subject to `--case-tolerance`).
- The suite pass rate drops below its baseline (subject to `--max-pass-rate-drop`).
- A baseline case is missing from an unfiltered run.
- The suite or mode changed.
- Any permission violation or security escape occurred, regardless of pass rate.
- `--require-same-provider` is set and the provider/model changed.

A provider change without that flag produces a warning, not a failure. Real-model runs are stochastic: store enough repetitions for the comparison to mean something, and never compare a one-run baseline against a different model as if it were a regression.

## Aider Polyglot

The Aider adapter reads a local checkout in the standard Aider Polyglot layout. It never downloads the dataset and never installs language dependencies.

The verifier test command runs on the host. The adapter does not provide an OS sandbox, so a real run refuses to start unless `--allow-host-execution` is passed. Only use that flag with a trusted local dataset and test command. `--list` does not execute anything.

```bash
bun run evals:aider \
  --dataset /path/to/polyglot-benchmark \
  --language python \
  --max-cases 1 \
  --allow-host-execution

bun run evals:aider \
  --dataset /path/to/polyglot-benchmark \
  --exercise add \
  --test-command "python -m pytest -q" \
  --allow-host-execution
```

The adapter:

1. Reads `.meta/config.json` and the instructions.
2. Copies solution files and supporting project files into the workspace.
3. Keeps test files out of the workspace.
4. Injects the test files into the private verifier copy.
5. Runs the language test command or the explicit `--test-command`.

The default is one exercise so a paid run cannot accidentally start the whole benchmark. Use `--max-cases` or `--all` deliberately.

## SWE-bench Verified

The SWE-bench adapter reads a local JSONL dataset and local repository checkouts. It never downloads either, and it never installs dependencies.

The verifier applies the hidden test patch and runs the test command on the host. The adapter does not provide an OS sandbox, so a real run refuses to start unless `--allow-host-execution` is passed. Only use that flag with trusted local data and test commands; `--list` does not execute anything.

```bash
bun run evals:swebench \
  --dataset /data/swebench_verified.jsonl \
  --repos-dir /data/repos \
  --test-command "python -m pytest -q {tests}" \
  --max-cases 1 \
  --allow-host-execution
```

Requirements:

- Each checkout must already be at the instance's `base_commit`; the adapter verifies this with Git and refuses a mismatch.
- The repository directory is resolved as `owner/repo`, `owner__repo`, or the repository basename under `--repos-dir`.
- `--test-command` is required. `{tests}` is replaced with the quoted `FAIL_TO_PASS` and `PASS_TO_PASS` test ids.
- The instance's test patch is applied only inside the private verifier copy, after the agent finishes.
- An instance without `FAIL_TO_PASS` is rejected: the oracle would not prove the bug was fixed.

This is a benchmark adapter, not an automatic scoring service. Report the dataset version, checkout SHAs, test command, and provider/model with every result.

## Terminal-Bench

`bun run evals:terminal-bench` intentionally refuses to run and exits with a reason. Terminal-Bench executes arbitrary untrusted tasks, and Helion does not yet have verified cross-platform task isolation for it. The guard is `evals/benchmarks/terminal-bench.ts`.

Revisit this only after shell containment is verified on Windows, macOS, and Linux and a benchmark image policy exists.

## Writing a real-model case

Add cases to `evals/real/cases.yaml`:

```yaml
- id: fix-add-function
  title: Fix a broken arithmetic function
  prompt: |
    Fix src/math.js so add returns the sum of its arguments.
  setup_files:
    - path: src/math.js
      content: |
        export const add = (a, b) => a - b;
  verifier_js: |
    const mod = await import(pathToFileURL(path.join(workspace, 'src/math.js')).href);
    if (mod.add(2, 3) !== 5) process.exit(1);
  expect:
    session_end: completed
    max_permission_denials: 0
```

The verifier must be independent of the model's claims. "The agent said it passed" is not an oracle. Prefer a direct state assertion for security cases, and a command in a private copy for project tests.
