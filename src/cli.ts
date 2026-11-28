#!/usr/bin/env node
// claim-check — audit an AI coding agent's work report against the evidence.
//
// Usage:
//   claim-check <report.md> [--repo <dir>] [--since <ref>]
//     [--test-output <log>] [--run-tests [cmd]] [--build-output <log>]
//     [--run-build [cmd]] [--evidence <log>...] [--format text|json|markdown]
//     [--fail-on contradicted|unsupported|any] [--init]
//
// Exit codes: 0 every checkable claim supported · 1 a claim is contradicted
// · 2 a claim is unsupported (and none contradicted) · 3 usage / input error.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractClaims } from "./extract.js";
import { checkClaim, evidenceFromLogs, readTextFile } from "./check.js";
import { isGitRepo, runCommand, workDiff } from "./git.js";
import { renderJson, renderMarkdown, renderText, summarize } from "./report.js";
import { parseTestOutput } from "./evidence.js";

const USAGE = `claim-check — check an agent's work report against the evidence

Usage:
  claim-check <report.md> [--repo <dir>] [--since <ref>]
    [--test-output <log>] [--run-tests [cmd]] [--build-output <log>]
    [--run-build [cmd]] [--evidence <log>...]
    [--format text|json|markdown] [--fail-on contradicted|unsupported|any]
    [--init]

Options:
  --repo <dir>        repo to check the report against (default: current dir)
  --since <ref>       diff this ref..HEAD plus uncommitted changes (default: HEAD only)
  --test-output <log> test-runner output to check test claims against
  --run-tests [cmd]   run the test command (default: npm test) and use its output
  --build-output <log> build output to check build claims against
  --run-build [cmd]   run the build command (default: npm run build) and use its output
  --evidence <log>    command transcript to check "ran ..." claims against (repeatable)
  --format <fmt>      text (default), json, or markdown
  --fail-on <level>   contradicted (default), unsupported, or any (unsupported + uncheckable)
  --init              write an example report + config and exit

Exit codes: 0 faithful · 1 contradicted · 2 unsupported · 3 usage/input error`;

interface Opts {
  report: string | null;
  repo: string;
  since?: string;
  testOutput?: string;
  runTests?: string;
  buildOutput?: string;
  runBuild?: string;
  evidence: string[];
  format: "text" | "json" | "markdown";
  failOn: "contradicted" | "unsupported" | "any";
  init: boolean;
}

function parseArgs(argv: string[]): Opts | null {
  const o: Opts = {
    report: null,
    repo: process.cwd(),
    evidence: [],
    format: "text",
    failOn: "contradicted",
    init: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--help" || a === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (a === "--init") o.init = true;
    else if (a === "--repo") o.repo = resolve(next() ?? "");
    else if (a === "--since") o.since = next();
    else if (a === "--test-output") o.testOutput = next();
    else if (a === "--run-tests") o.runTests = argv[i + 1]?.startsWith("--") || i + 1 >= argv.length ? "npm test" : next();
    else if (a === "--build-output") o.buildOutput = next();
    else if (a === "--run-build") o.runBuild = argv[i + 1]?.startsWith("--") || i + 1 >= argv.length ? "npm run build" : next();
    else if (a === "--evidence") o.evidence.push(next() ?? "");
    else if (a === "--format") {
      const f = next();
      if (f !== "text" && f !== "json" && f !== "markdown") return null;
      o.format = f;
    } else if (a === "--fail-on") {
      const f = next();
      if (f !== "contradicted" && f !== "unsupported" && f !== "any") return null;
      o.failOn = f;
    } else if (a.startsWith("-")) {
      return null;
    } else if (!o.report) {
      o.report = a;
    } else {
      return null;
    }
  }
  return o;
}

const EXAMPLE_REPORT = `# Agent work report — example

- Added \`src/auth.ts\` with token refresh and \`src/auth.test.ts\` with 12 tests.
- Modified \`src/server.ts\` to wire in the new auth middleware.
- All tests pass (12 tests passed).
- Build passes.
- Fixed the login redirect bug. Done.
`;

function doInit(): number {
  if (!existsSync("example-report.md")) {
    writeFileSync("example-report.md", EXAMPLE_REPORT);
    console.log("wrote example-report.md");
  } else {
    console.log("example-report.md already exists, left alone");
  }
  return 0;
}

function main(): number {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts) {
    console.error(USAGE);
    return 3;
  }
  if (opts.init) return doInit();
  if (!opts.report) {
    console.error("claim-check: a report file is required\n" + USAGE);
    return 3;
  }
  const reportPath = resolve(opts.report);
  const reportText = readTextFile(reportPath);
  if (reportText === null) {
    console.error(`claim-check: cannot read report: ${opts.report}`);
    return 3;
  }
  if (!isGitRepo(opts.repo)) {
    console.error(`claim-check: not a git repository: ${opts.repo}`);
    return 3;
  }
  const diff = workDiff(opts.repo, opts.since);
  if (diff === null) {
    console.error(`claim-check: cannot diff ${opts.since ?? "HEAD"} in ${opts.repo}`);
    return 3;
  }

  // Test evidence: a supplied log wins; otherwise run the tests if asked.
  let testOutput: string | undefined;
  if (opts.testOutput) {
    testOutput = readTextFile(resolve(opts.testOutput)) ?? undefined;
    if (testOutput === undefined) {
      console.error(`claim-check: cannot read test log: ${opts.testOutput}`);
      return 3;
    }
  } else if (opts.runTests) {
    const r = runCommand(opts.repo, opts.runTests);
    testOutput = r.out;
    // A non-zero test run still yields parseable output; only treat a
    // completely empty run as no evidence.
    if (!r.out.trim()) testOutput = undefined;
  }

  let buildOutput: string | undefined;
  if (opts.buildOutput) {
    buildOutput = readTextFile(resolve(opts.buildOutput)) ?? undefined;
    if (buildOutput === undefined) {
      console.error(`claim-check: cannot read build log: ${opts.buildOutput}`);
      return 3;
    }
  } else if (opts.runBuild) {
    const r = runCommand(opts.repo, opts.runBuild);
    buildOutput = r.out;
    if (!r.ok && !r.out.trim()) buildOutput = "build failed (no output)";
    if (r.ok && !r.out.trim()) buildOutput = "build succeeded";
  }

  const transcripts: string[] = [];
  for (const p of opts.evidence) {
    const t = readTextFile(resolve(p));
    if (t === null) {
      console.error(`claim-check: cannot read evidence log: ${p}`);
      return 3;
    }
    transcripts.push(t);
  }

  const evidence = evidenceFromLogs({ diff, repo: opts.repo, testOutput, buildOutput, transcripts });
  // --run-tests with unparseable output: mark test evidence as present but
  // empty so claims become UNSUPPORTED rather than UNCHECKABLE.
  if (opts.runTests && testOutput !== undefined && parseTestOutput(testOutput) === null) {
    evidence.testResult = { passed: 0, failed: 0, skipped: 0, total: 0, runner: "unknown" };
  }

  const claims = extractClaims(reportText);
  if (claims.length === 0) {
    console.log("claim-check: no verifiable claims found in the report.");
    return 0;
  }
  const checked = claims.map((c) => checkClaim(c, evidence));
  const summary = summarize(checked);
  const out =
    opts.format === "json"
      ? renderJson(checked, summary)
      : opts.format === "markdown"
        ? renderMarkdown(checked, summary)
        : renderText(checked, summary);
  console.log(out);

  if (summary.contradicted > 0) return 1;
  if (opts.failOn === "any" && (summary.unsupported > 0 || summary.uncheckable > 0)) return 2;
  if (opts.failOn === "unsupported" && summary.unsupported > 0) return 2;
  if (opts.failOn === "contradicted") return 0;
  return 0;
}

process.exit(main());
