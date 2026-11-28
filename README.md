# claim-check

Check an AI coding agent's work report against the evidence — the git diff,
the files, and the test output. Catches unfaithful claims before you merge.

## Why

A November 2026 study (Yang et al., arXiv:2611.25760) sampled 435 real
coding-agent work reports and found **37.24% contain at least one false or
unsupported claim** — overstated task success is the most common kind
(69.3% of disputed claims). Developers usually read only the final report,
so a "done" claim that isn't true gets accepted, and the next agent builds
on the wrong assumption. Fixing one costs on average 4.3 extra user turns.

The researchers' detector, FaithDetector, is an LLM-based research
prototype. `claim-check` is the small, deterministic, offline version: no
model, no network, no API key. It extracts the verifiable claims from a
report and checks each one against evidence you already have.

## Install

```sh
npm install -g claim-check   # or: npx claim-check
```

Requires Node 18+.

## Quickstart

```sh
# The agent finished work in this repo and wrote REPORT.md.
# Check its claims against the diff since main, running the tests for real:
claim-check REPORT.md --since main --run-tests

# Or check against logs you already captured:
claim-check REPORT.md --since main \
  --test-output test.log --build-output build.log \
  --evidence transcript.log
```

Exit codes: `0` every checkable claim supported · `1` a claim is
contradicted · `2` a claim is unsupported (with `--fail-on unsupported`) ·
`3` usage / input error.

## What it checks

| Claim in the report | Evidence used | Taxonomy |
| --- | --- | --- |
| Added / created / modified / deleted `path` | git diff vs `--since` + working tree, filesystem | overstated-success / misreported-observation |
| All tests pass / `N` tests passed | `--test-output` log or `--run-tests` (jest, vitest, pytest, node:test, mocha) | overstated-success |
| Added `N` tests / changed `N` files | parsed test totals / diff file count | misreported-observation |
| Build passes | `--build-output` log or `--run-build` | overstated-success |
| Done / fixed / complete … | unresolved `TODO`/`FIXME`/`XXX`/`HACK` in added lines; named files must exist | overstated-success |
| Ran `cmd` | `--evidence` command transcript | misattributed-evidence |

Verdicts per claim: **SUPPORTED**, **CONTRADICTED**, **UNSUPPORTED** (no
evidence either way), **UNCHECKABLE** (the evidence was never supplied —
pass a log or use `--run-tests` / `--run-build`).

```text
$ claim-check REPORT.md --since main --run-tests
claim-check: 4 supported, 2 contradicted, 0 unsupported, 0 uncheckable (6 claims)

✗ [CONTRADICTED] (overstated-success) line 2: Added `src/missing.js`.
    evidence: src/missing.js is not in the diff and does not exist
✗ [CONTRADICTED] (overstated-success) line 4: Fixed the login bug. Done.
    evidence: 1 unresolved marker(s) (TODO) in added lines

VERDICT: UNFAITHFUL — the report contradicts the evidence.
```

## Options

```text
claim-check <report.md> [--repo <dir>] [--since <ref>]
  [--test-output <log>] [--run-tests [cmd]] [--build-output <log>]
  [--run-build [cmd]] [--evidence <log>...]
  [--format text|json|markdown] [--fail-on contradicted|unsupported|any]
  [--init]
```

- `--repo` — repo to check against (default: current directory).
- `--since` — diff this ref..HEAD plus uncommitted changes. Without it,
  only uncommitted changes count as evidence.
- `--format json` / `markdown` — machine-readable output for CI.
- `--fail-on unsupported|any` — also fail the build on unsupported or
  uncheckable claims.
- `--init` — write an `example-report.md` to try it on.

## CI gate

```yaml
- run: claim-check agent-report.md --since ${{ github.event.pull_request.base.sha }} --run-tests
```

## What it does not do

It checks *claims about the work*, not the work itself. A claim like "the
fix is correct" is not verifiable from a diff and is left alone; pair it
with [done-check](https://github.com/chrishnawestmoreland-oss/done-check)
(a pre-written definition of done) and
[test-rewind](https://github.com/chrishnawestmoreland-oss/test-rewind)
(old tests vs new code) for the full verification loop. Secrets in reports
or logs are redacted from all output.

## Development

```sh
npm run build   # tsc
npm test        # node --test, 30+ tests incl. end-to-end git repos
npm run demo    # honest vs dishonest report, side by side
```

## License

MIT.
